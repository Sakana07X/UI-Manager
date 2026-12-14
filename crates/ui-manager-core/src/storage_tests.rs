use super::*;
use crate::{overrides, storage_retention::Event};
use serde_json::{Value, json};
use std::time::SystemTime;

fn sandbox() -> tempfile::TempDir {
    let target = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../target");
    fs::create_dir_all(&target).unwrap();
    tempfile::Builder::new()
        .prefix("storage-fixture-")
        .tempdir_in(target)
        .unwrap()
}
fn init(dir: &Path) -> Store {
    let root = dir.join("project");
    fs::create_dir_all(&root).unwrap();
    Store::at(&root, &dir.join("data")).unwrap()
}
fn input(n: u32) -> Value {
    json!({"title":format!("第{n}页"),"number":n})
}
fn lock(n: u32) -> Value {
    json!({"assets":[{"version":n.to_string(),"sha256":"zzz"}]})
}
fn read(path: PathBuf) -> Value {
    serde_json::from_slice(&fs::read(path).unwrap()).unwrap()
}
fn assert_pair(s: &Store, n: u32) {
    assert_eq!(read(s.root.join(".ui-manager.json")), input(n));
    assert_eq!(read(s.root.join(".ui-manager/lock.json")), lock(n));
}
fn age(p: &Path, days: u64) {
    File::options()
        .write(true)
        .open(p)
        .unwrap()
        .set_modified(SystemTime::now() - Duration::from_secs(days * 86400))
        .unwrap();
}

#[test]
fn root_resolution_requires_an_unambiguous_workspace() {
    let d = sandbox();
    let root = d.path().join("repo");
    let app = root.join("apps/child");
    fs::create_dir_all(app.join("src")).unwrap();
    fs::write(root.join(".git"), "gitdir: common/worktrees/demo").unwrap();
    fs::write(app.join("package.json"), "{}").unwrap();
    let cwd = app.join("src");
    assert_eq!(
        projects::resolve(None, &[], &cwd).unwrap(),
        fs::canonicalize(&app).unwrap()
    );
    fs::write(root.join(".ui-manager.json"), "{}").unwrap();
    assert_eq!(
        projects::resolve(None, &[], &cwd).unwrap(),
        fs::canonicalize(&root).unwrap()
    );
    let choices = [root.clone(), app.clone()];
    assert!(projects::resolve(None, &choices, &cwd).is_err());
    assert_eq!(
        projects::resolve(Some(&app), &choices, &cwd).unwrap(),
        fs::canonicalize(app).unwrap()
    );
}

#[test]
fn concurrent_same_names_and_worktrees_are_independent() {
    let d = sandbox();
    let home = d.path().join("state");
    let roots = ["a/demo", "b/demo", "one/worktree", "two/worktree"].map(|p| d.path().join(p));
    for (i, root) in roots.iter().enumerate() {
        fs::create_dir_all(root).unwrap();
        if i >= 2 {
            fs::write(
                root.join(".git"),
                format!("gitdir: ../../common/worktrees/{i}"),
            )
            .unwrap();
        }
    }
    std::thread::scope(|scope| {
        for (i, path) in roots.iter().enumerate() {
            let home = &home;
            scope.spawn(move || {
                let s = Store::at(path, home).unwrap();
                s.save(&input(i as u32), &lock(i as u32)).unwrap();
                s.put_baseline("same-key", &json!(i)).unwrap();
                let second = File::options()
                    .read(true)
                    .write(true)
                    .open(s.state.join("project.lock"))
                    .unwrap();
                assert!(matches!(
                    second.try_lock(),
                    Err(fs::TryLockError::WouldBlock)
                ));
            });
        }
    });
    assert_eq!(
        read(home.join("projects.json")).as_object().unwrap().len(),
        4
    );
    for (i, path) in roots.iter().enumerate() {
        let s = Store::at(path, &home).unwrap();
        assert_eq!(s.baseline("same-key").unwrap(), Some(json!(i)));
        assert_pair(&s, i as u32);
        assert_eq!(s.id.split('_').next_back().unwrap().len(), 12);
    }
}

#[test]
fn refuses_a_bucket_with_an_inconsistent_full_path() {
    let d = sandbox();
    let s = init(d.path());
    fs::write(s.state.join("meta.json"), r#"{"root":"other"}"#).unwrap();
    let (root, home) = (s.root.clone(), s.home.clone());
    drop(s);
    assert!(Store::at(&root, &home).is_err());
}

#[test]
fn wal_readers_keep_last_committed_snapshot() {
    let d = sandbox();
    let s = init(d.path());
    let path = s.home.join("cache/index.db");
    let writer = wal(&path).unwrap();
    writer
        .execute_batch("CREATE TABLE t(n INTEGER);INSERT INTO t VALUES (1);")
        .unwrap();
    let reader = wal(&path).unwrap();
    let value = |q: &str| reader.query_row(q, [], |r| r.get::<_, i64>(0)).unwrap();
    assert_eq!(value("PRAGMA busy_timeout"), 3000);
    assert_eq!(
        reader
            .query_row("PRAGMA journal_mode", [], |r| r.get::<_, String>(0))
            .unwrap(),
        "wal"
    );
    writer
        .execute_batch("BEGIN IMMEDIATE;UPDATE t SET n=2;")
        .unwrap();
    assert_eq!(value("SELECT n FROM t"), 1);
    writer.execute_batch("ROLLBACK").unwrap();
    assert_eq!(value("SELECT n FROM t"), 1);
}

#[test]
fn undo_ten_pairs_across_reopen_preserves_business_code() {
    let d = sandbox();
    let s = init(d.path());
    let view = s.root.join("view.vue");
    fs::write(&view, "initial").unwrap();
    for i in 0..=12 {
        s.save(&input(i), &lock(i)).unwrap();
    }
    fs::write(&view, "modified after save").unwrap();
    drop(s);
    let s = init(d.path());
    for i in (2..12).rev() {
        assert!(s.undo().unwrap());
        assert_pair(&s, i)
    }
    assert!(!s.undo().unwrap());
    assert_eq!(fs::read_to_string(view).unwrap(), "modified after save");
    s.save(&input(99), &lock(99)).unwrap();
    fs::write(s.root.join(".ui-manager.json"), "{}").unwrap();
    assert!(s.undo().is_err());
    assert_eq!(read(s.root.join(".ui-manager.json")), json!({}));
}

#[test]
fn every_staging_disk_full_failure_preserves_pair_and_history() {
    let d = sandbox();
    let s = init(d.path());
    s.save(&input(0), &lock(0)).unwrap();
    s.save(&input(1), &lock(1)).unwrap();
    for i in 1..=7 {
        FAIL_STAGE.with(|f| f.set(i));
        assert_eq!(
            s.save(&input(2), &lock(2)).unwrap_err().kind(),
            io::ErrorKind::StorageFull
        );
        assert_pair(&s, 1);
    }
    assert!(s.undo().unwrap());
    assert_pair(&s, 0);
}

#[cfg(windows)]
#[test]
fn occupied_second_destination_rolls_back_first_file() {
    use std::os::windows::fs::OpenOptionsExt;
    let d = sandbox();
    let s = init(d.path());
    s.save(&input(0), &lock(0)).unwrap();
    let handle = File::options()
        .read(true)
        .share_mode(1)
        .open(s.root.join(".ui-manager/lock.json"))
        .unwrap();
    assert!(s.save(&input(1), &lock(1)).is_err());
    drop(handle);
    assert_pair(&s, 0);
    assert!(!s.undo().unwrap());
    assert!(!s.state.join("pending.json").exists());
}

#[test]
fn recovery_after_interruption_is_idempotent() {
    let d = sandbox();
    let s = init(d.path());
    s.save(&input(1), &lock(1)).unwrap();
    let paths = [
        s.root.join(".ui-manager.json"),
        s.root.join(".ui-manager/lock.json"),
        s.state.join("history/changes.json.gz"),
    ];
    let mut journal = vec![];
    for (i, path) in paths.iter().enumerate() {
        let old = fs::read(path).unwrap();
        let name = format!(".uim-recovery{i}.tmp");
        fs::write(path.with_file_name(&name), &old).unwrap();
        journal.push(json!({"name":name,"before":hash(&old),"after":hash(b"{}")}));
    }
    fs::write(
        s.state.join("pending.json"),
        serde_json::to_vec(&journal).unwrap(),
    )
    .unwrap();
    fs::write(&paths[0], "{}").unwrap();
    drop(s);
    let reopened = init(d.path());
    assert_pair(&reopened, 1);
    reopened.recover().unwrap();
    assert_pair(&reopened, 1);
}

#[cfg(windows)]
#[test]
fn activity_retries_only_transient_replacement_and_preserves_old_log() {
    use crate::storage_retention::publish_activity;
    use std::os::windows::fs::OpenOptionsExt;
    let dir = sandbox();
    let store = init(dir.path());
    let path = store.state.join("activity.jsonl");
    let hold = || {
        File::options()
            .read(true)
            .share_mode(3)
            .open(&path)
            .unwrap()
    };
    store.activity(&json!({"n":0})).unwrap();
    let original = fs::read(&path).unwrap();
    let next = b"{\"n\":0}\n{\"n\":1}\n";
    let mut guard = Some(hold());
    publish_activity(&path, Some(&original), next, |delay| {
        assert_eq!(fs::read(&path).unwrap(), original);
        drop(guard.take());
        std::thread::sleep(delay);
    })
    .unwrap();
    assert!(
        guard.is_none(),
        "the open handle must block the first replacement"
    );
    assert_eq!(fs::read(&path).unwrap(), next);

    let guard = hold();
    let error = store.activity(&json!({"n":2})).unwrap_err();
    assert!(matches!(error.raw_os_error(), Some(5 | 32 | 33)));
    assert_eq!(fs::read(&path).unwrap(), next);
    drop(guard);

    let guard = hold();
    let changed = b"{\"n\":7}\n";
    let result = publish_activity(&path, Some(next), &original, |_| {
        fs::write(&path, changed).unwrap();
    });
    assert!(result.is_err());
    drop(guard);
    assert_eq!(fs::read(&path).unwrap(), changed);
    FAIL_STAGE.with(|fault| fault.set(1));
    assert_eq!(
        store.activity(&json!({"n":8})).unwrap_err().kind(),
        io::ErrorKind::StorageFull
    );
    assert_eq!(fs::read(&path).unwrap(), changed);
    assert!(!fs::read_dir(&store.state).unwrap().any(|entry| {
        entry
            .unwrap()
            .file_name()
            .to_string_lossy()
            .starts_with(".uim-")
    }));
}

#[cfg(windows)]
#[test]
fn parallel_activity_in_nested_workspaces_keeps_exact_last_hundred() {
    let dir = sandbox();
    std::thread::scope(|scope| {
        for worker in 0..6 {
            let path = dir.path().join(format!(
                "quality/clean-{worker}/target/storage-fixture-{worker}"
            ));
            scope.spawn(move || {
                let store = init(&path);
                for n in 0..400 {
                    store.activity(&json!({"worker":worker,"n":n})).unwrap();
                }
                let log = fs::read_to_string(store.state.join("activity.jsonl")).unwrap();
                let actual = log
                    .lines()
                    .map(|line| serde_json::from_str::<Value>(line).unwrap())
                    .collect::<Vec<_>>();
                let expected = (300..400)
                    .map(|n| json!({"worker":worker,"n":n}))
                    .collect::<Vec<_>>();
                assert_eq!(actual, expected);
            });
        }
    });
}

#[test]
fn baseline_eviction_activity_and_oversize_preserve_user_data() {
    let d = sandbox();
    let s = init(d.path());
    for n in 0..=101 {
        s.activity(&json!({"n":n})).unwrap();
    }
    let lines = fs::read_to_string(s.state.join("activity.jsonl")).unwrap();
    assert_eq!(lines.lines().count(), 100);
    assert!(lines.starts_with("{\"n\":2}"));
    for n in 0..22 {
        s.put_baseline(&format!("../{n}"), &json!(n)).unwrap()
    }
    let list = fs::read_dir(s.state.join("baselines"))
        .unwrap()
        .collect::<Vec<_>>();
    assert_eq!(list.len(), 20);
    for p in list {
        age(&p.unwrap().path(), 2);
    }
    s.maintain().unwrap();
    assert_eq!(fs::read_dir(s.state.join("baselines")).unwrap().count(), 0);
    s.put_baseline("keep", &json!(42)).unwrap();
    let notes = s.state.join("review-notes.json");
    fs::write(&notes, vec![b' '; STATE_LIMIT as usize]).unwrap();
    let large = json!({"text":"x".repeat(BRIEF_TARGET as usize)});
    s.save(&large, &lock(1)).unwrap();
    let usage = s.maintain().unwrap();
    assert!(usage.large_brief && usage.optional_downloads_paused);
    assert_eq!(read(s.root.join(".ui-manager.json")), large);
    assert!(s.baseline("keep").unwrap().is_none());
    assert_eq!(fs::metadata(notes).unwrap().len(), STATE_LIMIT);
}

#[test]
fn logs_rotate_before_cache_and_private_library_is_never_pruned() {
    let d = sandbox();
    let s = init(d.path());
    let logs = s.home.join("logs");
    s.activity(
        &json!({"command":"build","page":"private-page","task":"private-task","durationMs":7}),
    )
    .unwrap();
    let row = read(logs.join("runtime.jsonl"));
    assert_eq!(row["event"], "Build");
    assert_eq!(row["count"], 7);
    assert!(!row.to_string().contains("private"));
    for _ in 0..4 {
        File::create(logs.join("runtime.jsonl"))
            .unwrap()
            .set_len(5 * 1024 * 1024)
            .unwrap();
        s.log(Event::Check, 42).unwrap();
    }
    assert_eq!(fs::read_dir(&logs).unwrap().count(), 3);
    let library = s.home.join("user-registry/large.bin");
    File::create(&library).unwrap().set_len(HOME_LIMIT).unwrap();
    let cache = s.home.join("cache/test.rebuildable");
    fs::write(&cache, "cache").unwrap();
    let usage = s.maintain().unwrap();
    assert!(!usage.allows_update(1, 1, 1));
    assert_eq!(library.metadata().unwrap().len(), HOME_LIMIT);
    assert_eq!(fs::read_dir(&logs).unwrap().count(), 0);
    assert!(!cache.exists());
}

#[test]
fn keep_active_previous_and_locked_releases_only_collect_unused_old_installs() {
    let d = sandbox();
    let s = init(d.path());
    s.save(&input(1), &lock(3)).unwrap();
    fs::write(
        s.home.join("current.json"),
        r#"{"current":"1","previous":"2"}"#,
    )
    .unwrap();
    for n in 1..=6 {
        let release = s.home.join(format!("releases/{n}"));
        fs::create_dir(&release).unwrap();
        let p = release.join(".uim-installed.json");
        fs::write(release.join("asset.json"), "{}").unwrap();
        fs::write(
            &p,
            json!({"version":n.to_string(),"assetHashes":[hash(b"{}")]}).to_string(),
        )
        .unwrap();
        if n == 6 {
            fs::write(release.join("personal.txt"), "Private edits").unwrap();
        }
        if n != 5 {
            age(&p, 31);
        }
    }
    s.maintain().unwrap();
    for n in 1..=6 {
        assert_eq!(s.home.join(format!("releases/{n}")).exists(), n != 4)
    }
}

#[test]
fn overrides_are_deterministic_scoped_and_resolve_explicit_ties() {
    let d = sandbox();
    let s = init(d.path());
    let asset = |n| json!({"schemaVersion":1,"kind":"recipe","id":"dashboard","pack":"core","version":"0.1.0","n":n});
    let mut brief = json!({"enabledPacks":["core","optional"]});
    let winner = |v: &Value| {
        overrides::merge(&s, v, vec![asset(100)]).map(|rows| rows[0]["n"].as_i64().unwrap())
    };
    assert_eq!(winner(&brief).unwrap(), 100);
    fs::write(s.home.join("current.json"), r#"{"current":"1.2.3"}"#).unwrap();
    for (n, path) in [
        (200, s.home.join("releases/1.2.3/packs/optional")),
        (300, s.home.join("user-registry")),
        (400, s.root.join(".ui-manager/overrides")),
    ] {
        fs::create_dir_all(&path).unwrap();
        fs::write(path.join("a.json"), asset(n).to_string()).unwrap();
        assert_eq!(winner(&brief).unwrap(), n);
        if n == 200 {
            assert_eq!(winner(&json!({})).unwrap(), 100);
        }
    }
    fs::write(
        s.root.join(".ui-manager/overrides/b.json"),
        asset(401).to_string(),
    )
    .unwrap();
    let e = winner(&brief).unwrap_err().to_string();
    assert!(e.contains("overrides/a.json") && e.contains("overrides/b.json"));
    brief["assetSelections"] = json!({"recipe:dashboard":"overrides/b.json"});
    assert_eq!(winner(&brief).unwrap(), 401);
    brief["assetSelections"] = json!({});
    brief["assetOverrides"] = json!([asset(500)]);
    assert_eq!(winner(&brief).unwrap(), 500);
    let other = d.path().join("other");
    fs::create_dir(&other).unwrap();
    let other = Store::at(&other, &s.home).unwrap();
    assert_eq!(
        overrides::merge(&other, &json!({}), vec![asset(100)]).unwrap()[0]["n"],
        300
    );
}

#[test]
fn concurrent_edit_and_vue_build_cannot_be_overwritten() {
    let d = sandbox();
    let s = init(d.path());
    s.save(&input(0), &lock(0)).unwrap();
    let build = s.root.join(".ui-manager/build.lock");
    fs::write(&build, "123").unwrap();
    assert!(s.save(&input(1), &lock(1)).is_err());
    assert_pair(&s, 0);
    assert_eq!(fs::read_to_string(&build).unwrap(), "123");
    fs::remove_file(build).unwrap();
    let peer = Store::at(&s.root, &d.path().join("alternate-data")).unwrap();
    peer.save(&input(2), &lock(2)).unwrap();
    assert!(s.save(&input(3), &lock(3)).is_err());
    assert_pair(&s, 2);
}

#[test]
fn compiled_lock_finishes_one_save_and_manual_edits_use_the_last_verified_pair() {
    let d = sandbox();
    let s = init(d.path());
    fs::create_dir(s.root.join(".ui-manager")).unwrap();
    let brief = s.root.join(".ui-manager.json");
    let pinned = s.root.join(".ui-manager/lock.json");
    fs::write(&brief, input(1).to_string()).unwrap();
    fs::write(&pinned, lock(1).to_string()).unwrap();
    s.checkpoint().unwrap();
    s.save(&input(2), &lock(1)).unwrap();
    fs::write(&pinned, lock(2).to_string()).unwrap();
    s.checkpoint().unwrap();
    fs::write(&brief, input(3).to_string()).unwrap();
    fs::write(&pinned, lock(3).to_string()).unwrap();
    s.checkpoint().unwrap();
    s.checkpoint().unwrap();
    assert!(s.undo().unwrap());
    assert_pair(&s, 2);
    assert!(s.undo().unwrap());
    assert_pair(&s, 1);
    assert_eq!(fs::read_to_string(&brief).unwrap(), input(1).to_string());
    assert!(!s.undo().unwrap());
}

#[test]
fn undo_preview_is_read_only_and_rejects_stale_inputs() {
    let d = sandbox();
    let s = init(d.path());
    assert!(s.preview_undo().unwrap().is_none());
    s.save(&input(1), &lock(1)).unwrap();
    s.save(&input(2), &lock(2)).unwrap();
    let history = s.state.join("history/changes.json.gz");
    let original = fs::read(&history).unwrap();
    let before = fs::metadata(&history).unwrap().modified().unwrap();
    assert_eq!(s.preview_undo().unwrap(), Some((input(1), lock(1), 1)));
    assert_eq!(s.preview_undo().unwrap(), Some((input(1), lock(1), 1)));
    assert_eq!(fs::read(&history).unwrap(), original);
    assert_eq!(fs::metadata(&history).unwrap().modified().unwrap(), before);
    assert_pair(&s, 2);
    fs::write(s.root.join(".ui-manager.json"), b"{}").unwrap();
    assert!(s.preview_undo().is_err());
    drop(s);
    assert!(init(d.path()).preview_undo().is_err());
}

#[test]
fn failed_compile_rolls_back_a_save_or_undo_even_when_history_is_full() {
    let d = sandbox();
    let s = init(d.path());
    for i in 0..=10 {
        s.save(&input(i), &lock(i)).unwrap();
    }
    let history = s.state.join("history/changes.json.gz");
    let original = fs::read(&history).unwrap();
    for undo in [false, true] {
        let result: io::Result<()> = s.with_input_rollback(|| {
            if undo {
                assert!(s.undo()?);
            } else {
                s.save(&input(11), &lock(11))?;
            }
            s.checkpoint()?;
            Err(invalid("compile failed"))
        });
        assert_eq!(result.unwrap_err().to_string(), "compile failed");
        assert_pair(&s, 10);
        assert_eq!(fs::read(&history).unwrap(), original);
        assert_eq!(s.preview_undo().unwrap(), Some((input(9), lock(9), 10)));
    }
    s.with_input_rollback(|| s.undo()).unwrap();
    assert_pair(&s, 9);
    assert_eq!(s.preview_undo().unwrap(), Some((input(8), lock(8), 9)));
}

#[test]
fn rollback_never_overwrites_an_edit_made_while_building() {
    let d = sandbox();
    let s = init(d.path());
    s.save(&input(1), &lock(1)).unwrap();
    let path = s.root.join(".ui-manager.json");
    let result: io::Result<()> = s.with_input_rollback(|| {
        s.save(&input(2), &lock(2))?;
        fs::write(&path, b"{}")?;
        Err(invalid("compile failed"))
    });
    assert!(result.unwrap_err().to_string().contains("changed"));
    assert_eq!(fs::read(&path).unwrap(), b"{}");
}

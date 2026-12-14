//! Isolated single-page transaction acceptance.
use super::*;
use serde_json::json;
use std::cell::Cell;

const ID: &str = "home";

struct Sample {
    s: Store,
    brief: Value,
    after: Value,
    layout: Vec<u8>,
    manifest: Vec<u8>,
    _tmp: tempfile::TempDir,
}
fn stamp(body: &str) -> Vec<u8> {
    format!(
        "<!-- ui-manager sha256:{} -->\n{}",
        hash(body.as_bytes()),
        body
    )
    .into_bytes()
}
fn bytes(v: &Value) -> Vec<u8> {
    pretty(v).unwrap().unwrap()
}
fn fixture(with_history: bool) -> Sample {
    let target = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../target");
    fs::create_dir_all(&target).unwrap();
    let temp = tempfile::Builder::new()
        .prefix("page-tx-")
        .tempdir_in(target)
        .unwrap();
    let root = temp.path().join("project");
    let output = root.join("src/ui-gen");
    fs::create_dir_all(&output).unwrap();
    fs::create_dir_all(root.join(".ui-manager")).unwrap();
    let brief = json!({"schemaVersion":1,"target":"vue3","palette":{"preset":"runtime-neutral"},"pages":[
        {"id":"home","bindingPending":true,"title":"First","regions":{"main":[1,2]},"overlays":[],"view":"app/pages/index.vue"},
        {"id":"extra","regions":{"main":[3]},"bindingPending":true,"overlays":[],"view":"app/pages/extra.vue"}]});
    fs::create_dir_all(root.join("app/pages")).unwrap();
    fs::write(root.join("app/pages/index.vue"), "not touched").unwrap();
    fs::write(root.join("app/pages/extra.vue"), "not bound").unwrap();
    fs::write(
        root.join(".ui-manager.json"),
        serde_json::to_vec_pretty(&brief).unwrap(),
    )
    .unwrap();
    fs::write(
        root.join(".ui-manager/lock.json"),
        b"{ \"test\" : true }\r\n",
    )
    .unwrap();
    let mut manifest = json!({});
    for name in [
        "app-shell.layout.vue",
        "layout.css",
        "tokens.css",
        "motion.d.ts",
        "icons-sprite.svg",
        "icons.d.ts",
        "transitions.css",
        "home.layout.vue",
        "extra.layout.vue",
    ] {
        let data = stamp(&format!("{name}\n"));
        fs::write(output.join(name), &data).unwrap();
        manifest[name] = hash(&data).into();
    }
    fs::write(root.join(".ui-manager/generated.json"), bytes(&manifest)).unwrap();
    let s = Store::at(&root, &temp.path().join("home")).unwrap();
    if with_history {
        s.checkpoint().unwrap();
    }
    let mut after = brief.clone();
    after["pages"][0]["regions"]["main"] = json!([2, 1]);
    let layout = stamp("new layout\n");
    manifest["home.layout.vue"] = hash(&layout).into();
    Sample {
        s,
        brief,
        after,
        layout,
        manifest: bytes(&manifest),
        _tmp: temp,
    }
}
impl Sample {
    fn apply(&self, f: impl FnOnce() -> io::Result<()>) -> io::Result<Vec<u8>> {
        self.s
            .save_page(ID, &self.after, &self.layout, &self.manifest, false, f)
    }
    fn images(&self) -> Images {
        images(&destinations(&self.s, ID).unwrap()).unwrap()
    }
    fn unchanged(&self) {
        for (path, data) in [
            ("app/pages/index.vue", "not touched"),
            ("app/pages/extra.vue", "not bound"),
            (".ui-manager/lock.json", "{ \"test\" : true }\r\n"),
        ] {
            assert_eq!(required(&self.s.root.join(path)).unwrap(), data.as_bytes());
        }
        assert_eq!(
            required(&self.s.root.join("src/ui-gen/extra.layout.vue")).unwrap(),
            stamp("extra.layout.vue\n")
        );
        assert!(!self.s.journal().exists());
        assert!(!self.s.root.join(".ui-manager/build.lock").exists());
        for dir in [
            self.s.root.clone(),
            self.s.root.join("src/ui-gen"),
            self.s.root.join(".ui-manager"),
            self.s.state.join("history"),
        ] {
            assert!(!fs::read_dir(dir).unwrap().any(|f| {
                f.unwrap()
                    .file_name()
                    .to_string_lossy()
                    .starts_with(".uim-")
            }));
        }
    }
}

#[test]
fn applies_exactly_one_page_and_undo_preserves_bytes() {
    for history in [true, false] {
        let case = fixture(history);
        let before = case.images();
        let actual = case
            .apply(|| {
                assert!(case.s.root.join(".ui-manager/build.lock").exists());
                assert!(case.s.preview_undo()?.is_none());
                assert_eq!(case.images(), before);
                Ok(())
            })
            .unwrap();
        assert_eq!(actual, serde_json::to_vec_pretty(&case.after).unwrap());
        assert_eq!(actual, required(&case.s.paths()[0]).unwrap());
        assert_eq!(case.s.preview_undo().unwrap().unwrap().0, case.brief);
        case.unchanged();
        let restored = case
            .s
            .save_page(
                ID,
                &case.brief,
                before[0].as_ref().unwrap(),
                before[1].as_ref().unwrap(),
                true,
                || Ok(()),
            )
            .unwrap();
        assert_eq!(&restored, before[3].as_ref().unwrap());
        for i in [0, 1, 3] {
            assert_eq!(case.images()[i], before[i]);
        }
        assert!(case.s.preview_undo().unwrap().is_none());
        case.unchanged();
    }
}

#[test]
fn declines_global_change_drift_bad_scope_and_revalidation() {
    let mut case = fixture(true);
    let before = case.images();
    let good = case.after.clone();
    case.after["palette"]["preset"] = "modified".into();
    assert!(case.apply(|| panic!()).is_err());
    case.after = good.clone();
    case.after["pages"][1]["regions"]["main"] = json!([4]);
    assert!(case.apply(|| panic!()).is_err());
    case.after = good.clone();
    case.after["pages"][0]["overlays"] = json!([{"id":"forbidden"}]);
    assert!(case.apply(|| panic!()).is_err());
    case.after = good;
    for id in [
        "extra",
        "app-shell",
        "con",
        "../user",
        "x/y",
        "Home",
        "home.",
        "aux",
    ] {
        assert!(
            case.s
                .save_page(
                    id,
                    &case.after,
                    &case.layout,
                    &case.manifest,
                    false,
                    || panic!()
                )
                .is_err()
        );
    }
    assert!(
        case.apply(|| Err(invalid("Confirmation no longer current")))
            .is_err()
    );
    let mut forged: Value = serde_json::from_slice(&case.manifest).unwrap();
    forged["tokens.css"] = hash(b"other").into();
    assert!(
        case.s
            .save_page(
                ID,
                &case.after,
                &case.layout,
                &bytes(&forged),
                false,
                || panic!()
            )
            .is_err()
    );
    let file = case.s.root.join("src/ui-gen/tokens.css");
    let tokens = required(&file).unwrap();
    assert!(
        case.apply(|| {
            fs::write(&file, "unrelated edit")?;
            Ok(())
        })
        .is_err()
    );
    assert_eq!(required(&file).unwrap(), b"unrelated edit");
    fs::remove_file(&file).unwrap();
    assert!(case.apply(|| panic!()).is_err());
    fs::write(&file, tokens).unwrap();
    assert_eq!(case.images(), before);
    case.unchanged();
}

#[test]
fn rejects_existing_build_writer_and_hardlinked_inputs() {
    let case = fixture(true);
    let before = case.images();
    let guard = BuildGuard::acquire(&case.s.root).unwrap();
    assert!(case.apply(|| panic!()).is_err());
    drop(guard);
    let alias = case.s.root.join("linked");
    for p in destinations(&case.s, ID)
        .unwrap()
        .into_iter()
        .chain([case.s.paths()[1].clone()])
    {
        fs::hard_link(&p, &alias).unwrap();
        assert!(case.apply(|| panic!()).is_err());
        fs::remove_file(&alias).unwrap();
    }
    assert_eq!(case.images(), before);
    case.unchanged();
}

thread_local! {static STOP:Cell<usize>=const{Cell::new(99)};}
fn crash(i: usize, _: &Store) {
    if STOP.get() == i {
        panic!("simulated crash")
    }
}
fn interrupted(case: &Sample, i: usize) {
    STOP.set(i);
    FAILURE.set(Some(crash));
    let failure = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| case.apply(|| Ok(()))));
    FAILURE.set(None);
    assert!(failure.is_err());
    assert!(case.s.journal().exists());
}
#[test]
fn journal_recovers_all_four_rename_boundaries_in_reverse_order() {
    for i in 0..=4 {
        let case = fixture(i % 2 == 0);
        let old = case.images();
        interrupted(&case, i);
        let Sample { s, _tmp, .. } = case;
        let root = s.root.clone();
        let home = s.home.clone();
        drop(s);
        assert!(Store::for_desktop(&root, &home).unwrap().is_none());
        let reopened = Store::at(&root, &home).unwrap();
        assert_eq!(images(&destinations(&reopened, ID).unwrap()).unwrap(), old);
        assert!(!reopened.journal().exists());
        assert!(!root.join(".ui-manager/build.lock").exists());
    }
}
#[test]
fn recovery_stops_before_touching_external_edits_or_untrusted_destinations() {
    let case = fixture(true);
    interrupted(&case, 4);
    let log = required(&case.s.journal()).unwrap();
    let old = case.images();
    let mut malformed: Value = serde_json::from_slice(&log).unwrap();
    malformed["page"] = "../other".into();
    fs::write(case.s.journal(), bytes(&malformed)).unwrap();
    assert!(case.s.recover().is_err());
    assert_eq!(case.images(), old);
    fs::write(case.s.journal(), log).unwrap();
    let path = destinations(&case.s, ID).unwrap()[0].clone();
    fs::write(&path, b"external edit").unwrap();
    let conflict = case.images();
    assert!(case.s.recover().is_err());
    assert_eq!(case.images(), conflict);
    assert!(case.s.journal().exists());
    fs::write(path, &case.layout).unwrap();
    case.s.recover().unwrap();
    case.unchanged();
}
#[test]
fn recovery_requires_the_approved_lock_before_any_rollback() {
    let case = fixture(true);
    let before = case.images();
    let lock = &case.s.paths()[1];
    let approved = required(lock).unwrap();
    interrupted(&case, 4);
    let log = required(&case.s.journal()).unwrap();
    let at_crash = case.images();
    assert!(before.iter().zip(&at_crash).all(|(a, b)| a != b));
    let blocked = || {
        assert!(case.s.recover().is_err());
        assert_eq!(case.images(), at_crash);
        assert_eq!(required(&case.s.journal()).unwrap(), log);
    };
    // Replace the original file in its entirety, not just its timestamp.
    let replacement = stage(lock, b"independent edit").unwrap();
    replacement.persist(lock).unwrap();
    blocked();
    assert_eq!(required(lock).unwrap(), b"independent edit");
    fs::remove_file(lock).unwrap();
    blocked();
    assert!(!lock.exists());
    fs::write(lock, &approved).unwrap();
    let alias = case.s.root.join("alias");
    fs::hard_link(lock, &alias).unwrap();
    blocked();
    assert_eq!(fs::read(lock).unwrap(), approved);
    assert_eq!(fs::read(&alias).unwrap(), approved);
    fs::remove_file(alias).unwrap();
    case.s.recover().unwrap();
    assert_eq!(case.images(), before);
    case.unchanged();
}

#[test]
fn same_page_id_limit_as_layout_inspection() {
    assert!(safe_id(&"a".repeat(120)).is_ok());
    assert!(safe_id(&"a".repeat(121)).is_err());
    for reserved in ["nul", "com1", "lpt9", "app-shell", "prn"] {
        assert!(safe_id(reserved).is_err());
    }
}

#[cfg(windows)]
#[test]
fn denied_windows_replace_rolls_back_preceding_writes() {
    use std::os::windows::fs::OpenOptionsExt;
    use windows_sys::Win32::Storage::FileSystem::FILE_SHARE_READ;
    let case = fixture(true);
    let old = case.images();
    for p in destinations(&case.s, ID).unwrap() {
        let _busy = fs::File::options()
            .read(true)
            .share_mode(FILE_SHARE_READ)
            .open(p)
            .unwrap();
        let err = case.apply(|| Ok(())).unwrap_err();
        assert!(
            matches!(
                err.kind(),
                io::ErrorKind::PermissionDenied | io::ErrorKind::ResourceBusy
            ) || matches!(err.raw_os_error(), Some(5 | 32))
        );
        assert_eq!(case.images(), old);
        case.unchanged();
    }
}
#[test]
fn declines_unexpected_files_and_unrelated_edits_at_commit() {
    let case = fixture(true);
    let before = case.images();
    let extra = case.s.root.join("src/ui-gen/unknown.vue");
    fs::write(&extra, b"user data").unwrap();
    assert!(
        !case
            .s
            .accepts_page(ID, &case.after, &case.layout, &case.manifest)
    );
    assert!(case.apply(|| panic!()).is_err());
    assert_eq!(required(&extra).unwrap(), b"user data");
    fs::remove_file(extra).unwrap();
    assert!(
        case.apply(|| Err(io::ErrorKind::StorageFull.into()))
            .is_err()
    );
    FAILURE.set(Some(|step, s| {
        if step == 4 {
            fs::write(s.root.join("src/ui-gen/tokens.css"), "later edit").unwrap();
        }
    }));
    let result = case.apply(|| {
        assert!(
            case.s
                .accepts_page(ID, &case.after, &case.layout, &case.manifest)
        );
        Ok(())
    });
    FAILURE.set(None);
    assert!(result.is_err());
    assert_eq!(case.images(), before);
    assert_eq!(
        required(&case.s.root.join("src/ui-gen/tokens.css")).unwrap(),
        b"later edit"
    );
    case.unchanged();
}

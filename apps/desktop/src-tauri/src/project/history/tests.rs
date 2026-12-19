use super::*;
use crate::project::tests::scratch;

fn managed(path: &Path) {
    let desktop = Path::new(env!("CARGO_MANIFEST_DIR")).join("..");
    fs::create_dir_all(path.join(".ui-manager")).unwrap();
    for name in [".ui-manager.json", ".ui-manager/lock.json"] {
        fs::copy(desktop.join(name), path.join(name)).unwrap();
    }
}
fn remember_at(root: &Path, home: &Path) -> String {
    managed(root);
    let project = Project::open(root, home).unwrap();
    remember(&project, &project.describe().unwrap());
    project.id
}
#[test]
fn locked_history_replacement_does_not_abort_a_valid_switch() {
    use std::os::windows::fs::OpenOptionsExt;
    use windows::Win32::Storage::FileSystem::FILE_SHARE_READ;

    let temp = scratch();
    let home = temp.path().join("history");
    let next = temp.path().join("next");
    remember_at(&next, &home);
    remember_at(&temp.path().join("previous"), &home);
    let (restored, recent) = startup(&home, true);
    let (previous, _) = restored.unwrap();
    let old_id = previous.id.clone();
    let mut selected = Some(previous);
    let path = home.join(FILE);
    let original = fs::read(&path).unwrap();
    let guard = fs::File::options()
        .read(true)
        .share_mode(FILE_SHARE_READ.0)
        .open(&path)
        .unwrap();
    let key = recent[1]["key"].as_str().unwrap();
    let summary = switch(&home, key, &mut selected).unwrap();
    let current = selected.unwrap();
    assert_eq!(current.root, next.canonicalize().unwrap());
    assert_ne!(current.id, old_id);
    assert_eq!(current.describe().unwrap(), summary);
    assert_eq!(fs::read(&path).unwrap(), original);
    drop(guard);
    remember(&current, &summary);
    assert_eq!(read(&path).unwrap().last.unwrap().key, key);
}

#[test]
fn restart_and_switch_keep_only_eight_safe_labels() {
    let temp = scratch();
    let home = temp.path().join("history");
    for i in 0..8 {
        remember_at(&temp.path().join(format!("app{i}")), &home);
    }
    let root = temp.path().join("last-app");
    let old = remember_at(&root, &home);
    let (restored, public) = startup(&home, true);
    let (last, summary) = restored.unwrap();
    assert!(startup(&home, false).0.is_none());
    assert_eq!(fs::read_dir(&root).unwrap().count(), 2);
    assert_ne!(last.id, old);
    assert_eq!(summary["ready"], true);

    assert_eq!(public.as_array().unwrap().len(), 8);
    assert_eq!(public[0].as_object().unwrap().len(), 2);
    assert!(!public.to_string().contains("last-app"));
    assert!(!public.to_string().contains("directory_key"));
    let mut selected = Some(last);
    let key = public[1]["key"].as_str().unwrap();
    switch(&home, key, &mut selected).unwrap();
    assert!(selected.as_ref().unwrap().root.ends_with("app7"));
    locked(&home, |data| {
        data.remove(key);
        Ok(())
    })
    .unwrap();
    assert!(read(&home.join(FILE)).unwrap().last.is_none());
    assert!(switch(&home, key, &mut selected).is_err());
}
#[test]
fn missing_replaced_or_linked_roots_do_not_restore() {
    let temp = scratch();
    let home = temp.path().join("history");
    let root = temp.path().join("app");
    remember_at(&root, &home);
    let away = temp.path().join("away");
    fs::rename(&root, &away).unwrap();
    let original = fs::read(home.join(FILE)).unwrap();
    let check = || {
        fs::write(home.join(FILE), &original).unwrap();
        assert!(startup(&home, true).0.is_none());
        assert!(read(&home.join(FILE)).unwrap().last.is_none());
    };
    check();
    managed(&root);
    check();
    fs::rename(&root, temp.path().join("other")).unwrap();
    let link = std::process::Command::new("cmd")
        .args(["/c", "mklink", "/J"])
        .arg(&root)
        .arg(&away)
        .output()
        .unwrap();
    assert!(link.status.success());
    check();
}

#[test]
fn invalid_or_busy_history_never_breaks_startup() {
    let temp = scratch();
    let home = temp.path();
    let path = home.join(FILE);
    for raw in [vec![0; MAX as usize + 1], b"{".to_vec()] {
        fs::write(&path, &raw).unwrap();
        let (project, rows) = startup(home, true);
        assert!(project.is_none());
        assert_eq!(rows, json!([]));
        assert_eq!(fs::read(&path).unwrap(), raw);
    }
    fs::write(&path, br#"{"last":null,"recent":[]}"#).unwrap();
    locked(home, |_| {
        assert!(locked(home, |_| Ok(())).is_err());
        Ok(())
    })
    .unwrap();
}

#[test]
fn wrong_identity_and_lost_marker_are_not_reopened() {
    let temp = scratch();
    let root = temp.path().join("portal");
    let home = temp.path().join("history");
    remember_at(&root, &home);
    let mut history = read(&home.join(FILE)).unwrap();
    let entry = history.last.as_mut().unwrap();
    entry.directory_key[2] ^= 1;
    assert!(entry.open(&home).is_err());
    fs::rename(root.join(".ui-manager.json"), root.join("missing")).unwrap();
    let (project, recent) = startup(&home, true);
    assert!(project.is_none());
    assert_eq!(recent.as_array().unwrap().len(), 1);
    let mut selected = None;
    assert!(switch(&home, recent[0]["key"].as_str().unwrap(), &mut selected).is_err());
    assert!(selected.is_none());
}

#[test]
fn restoration_requires_a_recent_project_and_a_bounded_manifest() {
    let temp = scratch();
    let home = temp.path().join("history");
    let root = temp.path().join("portal");
    remember_at(&root, &home);
    let mut history = read(&home.join(FILE)).unwrap();
    history.recent.clear();
    assert!(history.restore(&home).is_none());
    assert!(history.last.is_none());
    let marker = root.join(".ui-manager.json");
    let mut bytes = fs::read(&marker).unwrap();
    bytes.resize(1_048_577, b' ');
    fs::write(&marker, &bytes).unwrap();
    assert!(startup(&home, true).0.is_none());
    assert!(read(&home.join(FILE)).unwrap().last.is_none());
    assert_eq!(fs::read(marker).unwrap(), bytes);
}

#[test]
fn untrusted_labels_and_keys_never_reach_the_switcher() {
    let temp = scratch();
    let home = temp.path().join("history");
    remember_at(&temp.path().join("portal"), &home);
    let path = home.join(FILE);
    let original: Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
    for field in ["name", "key"] {
        let mut data = original.clone();
        data["recent"][0][field] = json!(home);
        fs::write(&path, data.to_string()).unwrap();
        let (selected, recent) = startup(&home, true);
        assert!(selected.is_none());
        assert_eq!(recent, json!([]));
    }
}

// A separate process owns the initial selection and data home.
#[test]
fn restart_ipc() {
    let temp = scratch();
    let home = temp.path().join("history");
    let old = remember_at(&temp.path().join("first"), &home);
    let last = remember_at(&temp.path().join("second"), &home);
    let reply = std::process::Command::new(std::env::current_exe().unwrap())
        .args([
            "--exact",
            "project::history::tests::restored_session",
            "--ignored",
        ])
        .env("UI_MANAGER_HOME", &home)
        .env("UI_TEST_SESSION_IDS", format!("{old} {last}"))
        .output()
        .unwrap();
    assert!(
        reply.status.success(),
        "{}",
        String::from_utf8_lossy(&reply.stdout)
    );
    let saved = read(&home.join(FILE)).unwrap();
    assert!(saved.last.is_none());
    assert_eq!(saved.recent.len(), 1);
}
#[test]
#[ignore = "invoked in an isolated process by restart_ipc"]
fn restored_session() {
    use crate::tests::{mock_app, request};
    let Ok(previous) = std::env::var("UI_TEST_SESSION_IDS") else {
        return;
    };
    let app = mock_app();
    let main = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
        .build()
        .unwrap();
    let call = |cmd, args| {
        tauri::test::get_ipc_response(&main, request(cmd, "http://tauri.localhost", args))
            .unwrap()
            .deserialize::<Value>()
            .unwrap()
    };
    let status = call("desktop_status", json!({}));
    let id = status["project"]["id"].as_str().unwrap();
    assert!(!previous.contains(id));
    assert_eq!(status["recentProjects"].as_array().unwrap().len(), 2);
    assert_eq!(call("desktop_status", json!({}))["project"]["id"], id);
    let key = json!({"key":status["recentProjects"][1]["key"]});
    let next = call("project_reopen", key.clone());
    assert_ne!(next["id"], id);
    assert!(!previous.contains(next["id"].as_str().unwrap()));
    call("project_forget", key);
    let current = call("desktop_status", json!({}));
    assert_eq!(current["recentProjects"].as_array().unwrap().len(), 1);
    assert_eq!(current["project"]["id"], next["id"]);
}

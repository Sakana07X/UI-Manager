use super::*;

#[test]
fn only_local_main_window_can_reach_batch_commands() {
    use tauri::{
        Manager,
        test::{get_ipc_response, mock_builder},
        webview::InvokeRequest,
    };
    let app = mock_builder()
        .invoke_handler(tauri::generate_handler![intake_cancel_batch])
        .build(tauri::generate_context!())
        .unwrap();
    app.add_capability(crate::batch_access()).unwrap();
    let call = |label: &str, url: &str| {
        let view = tauri::WebviewWindowBuilder::new(&app, label, Default::default())
            .build()
            .unwrap();
        get_ipc_response(
            &view,
            InvokeRequest {
                cmd: "intake_cancel_batch".into(),
                callback: tauri::ipc::CallbackFn(0),
                error: tauri::ipc::CallbackFn(1),
                url: url.parse().unwrap(),
                body: tauri::ipc::InvokeBody::Json(json!({"scope":"global","review":"missing"})),
                headers: Default::default(),
                invoke_key: tauri::test::INVOKE_KEY.into(),
            },
        )
        .err()
        .unwrap()
    };
    let local = "http://tauri.localhost";
    assert_eq!(call("main", local), "INVALID_STAGE");
    assert_ne!(call("preview", local), "INVALID_STAGE");
    assert_ne!(call("remote", "https://example.invalid"), "INVALID_STAGE");
}

fn scratch() -> tempfile::TempDir {
    tempfile::Builder::new()
        .prefix("intake-")
        .tempdir_in("target")
        .unwrap()
}

#[test]
fn licenses_require_bounded_attribution_and_no_paths() {
    for license in [
        "MIT",
        "Apache-2.0",
        "BSD-2-Clause",
        "BSD-3-Clause",
        "ISC",
        "CC-BY-4.0",
    ] {
        let mut choice: Choice = serde_json::from_value(
            json!({"scope":"global","name":"test","author":"Owner","license":license}),
        )
        .unwrap();
        assert_eq!(choice.args().unwrap_err(), "RIGHTS_REQUIRED");
        choice.notice = Some("Owner".into());
        assert_eq!(choice.args().unwrap()["license"], license);
        choice.notice = Some(format!("Owner{}", "界".repeat(22000)));
        assert!(choice.args().is_err());
        choice.notice = Some("Other".into());
        assert!(choice.args().is_err());
    }
    let choice = json!({"scope":"global","name":"","author":"Owner","license":"owned"});
    assert!(
        serde_json::from_value::<Selection>(json!({"choice":choice,"folder":true,"path":"no"}))
            .is_err()
    );
    assert!(serde_json::from_value::<Approval>(json!({"scope":"global","review":"no"})).is_err());
}

#[test]
fn folder_bounds_and_excluded_directories() {
    let temp = scratch();
    let root = temp.path().canonicalize().unwrap();
    for dir in ["a/b/c", "a/b/c/d", ".git", "node_modules"] {
        fs::create_dir_all(root.join(dir)).unwrap();
        fs::write(root.join(dir).join("sample.css"), "test").unwrap();
    }
    fs::write(root.join("logo.svg"), "test").unwrap();
    fs::write(root.join("item.css.license.txt"), "notice").unwrap();
    let mut scan = scan::Scan::default();
    scan.walk(&root, Scope::Global, 0).unwrap();
    assert_eq!(scan.paths, [root.join("a/b/c/sample.css")]);
    for index in 0..22 {
        fs::write(root.join(format!("ink-{index}.hex")), "#abcdef").unwrap()
    }
    let mut scan = scan::Scan::default();
    scan.walk(&root, Scope::Project, 0).unwrap();
    assert_eq!(scan.paths.len(), 20);
    assert!(scan.truncated);
    let file = root.join("large.json");
    fs::File::create(&file)
        .unwrap()
        .set_len((1 << 20) + 1)
        .unwrap();
    assert!(scan::input(&file, Scope::Global, &mut 0).is_err());
    assert!(scan::input(&root.join("ink-0.hex"), Scope::Global, &mut (10 << 20)).is_err());
    assert!(
        scan::input(
            &root.join("node_modules/sample.css"),
            Scope::Project,
            &mut 0
        )
        .is_err()
    );
}

#[test]
fn folder_links_are_never_followed() {
    let temp = scratch();
    let root = temp.path().canonicalize().unwrap();
    let source = root.join("source");
    let link = root.join("folder-link");
    fs::create_dir(&source).unwrap();
    fs::write(source.join("skip.txt"), "skip").unwrap();
    #[cfg(unix)]
    std::os::unix::fs::symlink(&source, &link).unwrap();
    #[cfg(windows)]
    if std::os::windows::fs::symlink_dir(&source, &link).is_err() {
        assert!(
            std::process::Command::new("cmd")
                .args(["/d", "/c", "mklink", "/J"])
                .arg(&link)
                .arg(&source)
                .status()
                .unwrap()
                .success()
        );
    }
    assert!(scan::input(&link.join("skip.txt"), Scope::Global, &mut 0).is_err());
    assert!(scan::Scan::default().walk(&link, Scope::Global, 0).is_err());
}

#[test]
fn unique_slugs() {
    let mut used = HashSet::new();
    let mut slug = |file: &str, prefix: &str| scan::slug(Path::new(file), prefix, &mut used);
    assert_eq!(slug("9 Blue!.hex", ""), "asset-9-blue");
    assert_eq!(slug("9 blue.css", ""), "asset-9-blue-2");
    assert_eq!(slug("鸟!.svg", ""), "asset");
    assert_eq!(slug("Sky.blue.css", "swatch"), "swatch-sky-blue");
    assert_eq!(slug("a.css", &"x".repeat(96)).len(), 96);
    assert_eq!(slug("a.css", &"x".repeat(96)).len(), 96);
}

fn fixture() -> Batch {
    let root = scratch().path().canonicalize().unwrap();
    let target = Target {
        scope: Scope::Global,
        session: None,
        root,
        home: PathBuf::new(),
        revision: Value::Null,
        directory: None,
    };
    let mut batch = Batch {
        target: target.clone(),
        created: Instant::now(),
        entries: vec![],
        review: "nonce".into(),
    };
    for id in ["ready", "conflict", "material-only"] {
        batch.entries.push(Pending {
            target: target.clone(),
            created: Instant::now(),
            id: id.into(),
            status: id.into(),
            staging: id.into(),
            review: "nonce".into(),
        });
    }
    batch
}

#[test]
fn cancelled_batch_discards_all_and_retains_only_failures_for_retry() {
    let mut batch = fixture();
    assert!(batch.check(&batch.target, "other").is_err());
    batch.created -= Duration::from_secs(1201);
    assert!(batch.approve(0).is_err());
    let mut calls = vec![];
    assert!(
        batch
            .cancel(|entry| {
                calls.push(entry.id.clone());
                if entry.id == "conflict" {
                    Err(FAILED)
                } else {
                    Ok(())
                }
            })
            .is_err()
    );
    assert_eq!(calls, ["ready", "conflict", "material-only"]);
    assert_eq!(batch.entries.len(), 1);
    batch.cancel(|_| Ok(())).unwrap();
    assert!(batch.entries.is_empty());
}

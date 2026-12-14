//! Real CLI + trusted static Vue compiler against isolated, preexisting apps.
use serde_json::{Value, json};
use std::{fs, io::Write, path::Path, process::Stdio};
use ui_manager_core::commands::{dispatch, dispatch_at, inspect_project};
const EXE: &str = env!("CARGO_BIN_EXE_ui-manager");
fn fixture() -> tempfile::TempDir {
    tempfile::Builder::new()
        .prefix("adoption-")
        .tempdir_in(Path::new(EXE).parent().unwrap())
        .unwrap()
}
fn seed(root: &Path) {
    fs::create_dir_all(root.join("src/views")).unwrap();
    fs::write(root.join("package.json"),r#"{"name":"inbox","dependencies":{"vue":"^3.5.0"},"scripts":{"build":"exit 97","prepare":"exit 98"}}"#).unwrap();
    fs::write(
        root.join("vite.config.ts"),
        "throw Error('project config must not run')",
    )
    .unwrap();
    fs::write(root.join("src/views/Inbox.vue"),"<script setup>throw Error('project code must not run')</script><template><main>Mailbox</main></template>").unwrap();
}
fn call(root: &Path, home: &Path, args: &[&str], payload: Option<Value>, pass: bool) -> Value {
    let mut cmd = ui_manager_core::captured_command(EXE);
    cmd.args(args)
        .arg("--workspace-dir")
        .arg(root)
        .arg("--json")
        .env("UI_MANAGER_HOME", home)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    if payload.is_some() {
        cmd.arg("--stdin").stdin(Stdio::piped());
    }
    let mut child = cmd.spawn().unwrap();
    if let Some(body) = payload {
        child
            .stdin
            .take()
            .unwrap()
            .write_all(body.to_string().as_bytes())
            .unwrap();
    }
    let out = child.wait_with_output().unwrap();
    assert_eq!(
        out.status.success(),
        pass,
        "{args:?}: {}",
        String::from_utf8_lossy(if pass { &out.stderr } else { &out.stdout })
    );
    serde_json::from_slice(if pass { &out.stdout } else { &out.stderr }).unwrap()
}

#[test]
fn scoped_review_rejects_cancel_wrong_workspace_stale_and_conflicting_inputs() {
    let d = fixture();
    let a = d.path().join("left/demo");
    let b = d.path().join("right/demo");
    let home = d.path().join("state");
    seed(&a);
    seed(&b);
    let preview = call(&a, &home, &["project", "preview"], None, true);
    let digest = preview["review"].as_str().unwrap();
    assert_eq!(
        preview["setup"]["files"],
        json!([".ui-manager.json", ".ui-manager/lock.json"])
    );
    assert_eq!(preview["ready"], false);
    assert_eq!(preview["pages"][0]["id"], "inbox");
    assert!(!preview.to_string().contains("demo"));
    assert!(!a.join(".ui-manager").exists() && !a.join(".ui-manager.json").exists());
    let adopt = ["project", "adopt", "--review", digest, "--approve"];
    call(&a, &home, &adopt[..4], None, false);
    assert_eq!(
        call(&b, &home, &adopt, None, false)["code"],
        "STALE_REVISION"
    );
    fs::write(
        a.join("src/views/Inbox.vue"),
        "<template><main>Manual edit</main></template>",
    )
    .unwrap();
    assert_eq!(
        call(&a, &home, &adopt, None, false)["code"],
        "STALE_REVISION"
    );
    assert!(!a.join(".ui-manager").exists() && !b.join(".ui-manager").exists());
    assert!(!home.exists());
    fs::create_dir(a.join(".ui-manager")).unwrap();
    fs::write(a.join(".ui-manager/lock.json"), b"prior metadata").unwrap();
    assert_eq!(call(&a, &home, &adopt, None, false)["code"], "CONFLICT");
    assert_eq!(
        fs::read(a.join(".ui-manager/lock.json")).unwrap(),
        b"prior metadata"
    );
    assert!(!a.join(".ui-manager.json").exists());
}

#[test]
fn picked_project_is_data_until_actual_slot_binding_then_preview_confirm_and_undo() {
    let d = fixture();
    let workspace = d.path().join("已有项目");
    let data = d.path().join("data");
    let root = workspace.as_path();
    seed(root);
    let view = root.join("src/views/Inbox.vue");
    let original = fs::read(&view).unwrap();
    let cli = |a: &[&str]| call(root, &data, a, None, true);
    let studio = |op: &str, p: Value, ok| call(root, &data, &["studio", op], Some(p), ok);
    let plan = cli(&["project", "preview"]);
    assert_eq!(plan["setup"]["bindings"][0]["view"], "src/views/Inbox.vue");
    let selected = cli(&[
        "project",
        "adopt",
        "--review",
        plan["review"].as_str().unwrap(),
        "--approve",
    ]);
    assert_eq!(selected["ready"], true);
    assert_eq!(
        selected["lock"]["sha256"],
        plan["setup"]["proposedLock"]["sha256"]
    );
    assert_eq!(selected, inspect_project(root).unwrap());
    assert_eq!(fs::read(&view).unwrap(), original);
    assert!(!root.join("src/ui-gen").exists());
    assert_eq!(fs::read_dir(root.join(".ui-manager")).unwrap().count(), 1);
    assert_eq!(fs::read_dir(root).unwrap().count(), 5);
    let context = dispatch_at(root, &data, "context", &json!({"pageId":"inbox"})).unwrap();
    assert_eq!(context["view"], "src/views/Inbox.vue");
    assert_eq!(context["binding"]["layout"], "src/ui-gen/inbox.layout.vue");
    let note = dispatch_at(
        root,
        &data,
        "review add",
        &json!({"pageId":"inbox","slot":"content","message":"Improve focus"}),
    )
    .unwrap();
    assert_eq!(
        cli(&["review", "pull", "--page", "inbox"])["items"][0]["reviewId"],
        note["reviewId"]
    );
    let edit = || {
        let read = studio("read", json!({}), true);
        let mut draft = read["draft"].clone();
        draft["density"] = "compact".into();
        let preview = studio(
            "preview",
            json!({"base":read["revision"],"draft":draft}),
            true,
        );
        let approval = json!({"base":read["revision"],"draft":draft,"approved":true,"review":preview["review"]});
        (preview, approval)
    };
    let (preview, approval) = edit();
    assert_eq!(preview["pending"], json!(["src/views/Inbox.vue"]));
    assert_eq!(studio("apply", approval, false)["code"], "PENDING_BINDINGS");
    assert_eq!(original, fs::read(&view).unwrap());
    assert_eq!(cli(&["build"])["pending"], json!(["src/views/Inbox.vue"]));
    let rejected = call(root, &data, &["check", "--page", "inbox"], None, false);
    assert!(rejected.to_string().contains("slot binding"));
    assert!(rejected["details"].get("receipt").is_none());
    // A similarly named component is not the managed layout.
    fs::write(
        &view,
        r#"<template><OtherLayout><template #content>Mailbox</template></OtherLayout></template>"#,
    )
    .unwrap();
    assert_eq!(cli(&["build"])["pending"], json!(["src/views/Inbox.vue"]));
    let actual = r#"<script setup lang="ts">import PageLayout from '../ui-gen/inbox.layout.vue'</script>
<template><PageLayout><template #content><main>Mailbox</main></template></PageLayout></template>"#;
    fs::write(&view, actual).unwrap();
    let status = || ui_manager_core::commands::inspect_project_at(root, &data).unwrap();
    assert_eq!(status()["bindingStatus"], "unverified");
    assert!(cli(&["build"]).get("pending").is_none());
    assert_eq!(status()["bindingStatus"], "confirmed");
    let confirmed = status();
    assert_eq!(confirmed["bindingPending"], json!([]));
    // A passing source check does not turn an inferred route into a verified
    // static preview target. Keep its origin separate from the build cache.
    assert_eq!(confirmed["pages"][0]["imported"], true);
    fs::write(&view, format!("{actual}\n<!-- local edit -->")).unwrap();
    assert_eq!(status()["bindingStatus"], "unverified");
    assert_eq!(status()["bindingPending"], json!(["src/views/Inbox.vue"]));
    assert_eq!(status()["pages"][0]["imported"], true);
    fs::write(&view, actual).unwrap();
    let (preview, approval) = edit();
    assert_eq!(preview["pending"], json!([]));
    let applied = studio("apply", approval.clone(), true);
    assert_eq!(applied["kind"], "apply");
    assert_eq!(status()["bindingStatus"], "confirmed");
    assert_eq!(studio("apply", approval, false)["code"], "STALE_REVISION");
    let undo = studio(
        "preview",
        json!({"base":applied["revision"],"undo":true}),
        true,
    );
    let restored = studio(
        "undo",
        json!({"base":undo["base"],"review":undo["review"],"approved":true}),
        true,
    );
    assert_eq!(restored["kind"], "undo");
    assert_eq!(fs::read_to_string(view).unwrap(), actual);
    assert_eq!(
        inspect_project(root).unwrap()["revision"],
        selected["revision"]
    );
}

#[test]
fn explicit_local_folders_only_and_no_mcp_or_generic_native_onboarding() {
    let d = fixture();
    let root = d.path().join("project");
    let home = d.path().join("state");
    seed(&root);
    assert!(inspect_project(Path::new("../project")).is_err());
    assert!(inspect_project(&root.join("../project")).is_err());
    #[cfg(windows)]
    assert!(inspect_project(Path::new(r"\\invalid.example\share\project")).is_err());
    assert!(dispatch_at(&root, &home, "project adopt", &json!({"approve":true})).is_err());
    assert!(dispatch(&root, "project preview", &json!({"entry":"mcp"})).is_err());
    assert!(!home.exists());
    fs::write(
        root.join("package.json"),
        r#"{"dependencies":{"vue":"^2.7.0"}}"#,
    )
    .unwrap();
    assert!(inspect_project(&root).is_err());
    seed(&root);
    fs::create_dir(root.join("src/ui-gen")).unwrap();
    assert!(inspect_project(&root).is_err());
    assert!(!root.join(".ui-manager.json").exists());
}

#[test]
fn rejects_linked_sources() {
    let d = fixture();
    let root = d.path().join("project");
    seed(&root);
    let outside = d.path().join("sibling");
    fs::create_dir(&outside).unwrap();
    #[cfg(unix)]
    std::os::unix::fs::symlink(&outside, root.join("src/redirect")).unwrap();
    #[cfg(windows)]
    {
        let result = std::os::windows::fs::symlink_dir(&outside, root.join("src/redirect"));
        if result.is_err_and(|e| e.raw_os_error() == Some(1314)) {
            // Junctions do not require the Windows symlink privilege.
            let output=ui_manager_core::captured_command("powershell.exe").args(["-NoProfile","-NonInteractive","-Command",
                "New-Item -ItemType Junction -Path $env:LINK -Target $env:DEST -ErrorAction Stop | Out-Null"])
                .env("LINK",root.join("src/redirect")).env("DEST",&outside).output().unwrap();
            assert!(output.status.success(), "{output:?}");
        }
    }
    assert!(inspect_project(&root).is_err());
    assert!(fs::read_dir(&outside).unwrap().next().is_none());
}

#[test]
fn native_read_never_replays_a_pending_project_write_but_explicit_cli_does() {
    use ui_manager_core::storage::Store;
    let d = fixture();
    let root = d.path().join("pending");
    let data = d.path().join("data");
    seed(&root);
    let cli = |args: &[&str]| call(&root, &data, args, None, true);
    let plan = cli(&["project", "preview"]);
    cli(&[
        "project",
        "adopt",
        "--review",
        plan["review"].as_str().unwrap(),
        "--approve",
    ]);
    let store = Store::at(&root, &data).unwrap();
    let paths = [
        root.join(".ui-manager.json"),
        root.join(".ui-manager/lock.json"),
        store.state.join("history/changes.json.gz"),
    ];
    let journal = store.state.join("pending.json");

    // Recreate a valid interrupted save using prior/current lock digests from
    // the same read-only API, rather than relying on a corrupt marker.
    let old_hash = inspect_project(&root).unwrap()["lock"]["sha256"].clone();
    let backup = paths[1].with_file_name(".uim-interrupted.tmp");
    let original = fs::read(&paths[1]).unwrap();
    fs::write(&backup, &original).unwrap();
    let modified = [original.clone(), vec![b'\n']].concat();
    fs::write(&paths[1], &modified).unwrap();
    let after_hash = inspect_project(&root).unwrap()["lock"]["sha256"].clone();
    let brief=br#"{"schemaVersion":1,"target":"vue3","pages":[{"id":"inbox","view":"src/views/Inbox.vue"}]}"#;
    fs::write(&paths[0], brief).unwrap();
    let brief_digest = "19c8fa9540b9179933cbd158d86a72a69927bba01c0d9ced1b3c5ff3c6905cb2";
    let marker = json!([
        {"name":null,"before":brief_digest,"after":brief_digest},
        {"name":".uim-interrupted.tmp","before":old_hash,"after":after_hash},
        {"name":null,"before":null,"after":null}
    ]);
    fs::write(&journal, marker.to_string()).unwrap();
    drop(store);
    for (op, args) in [
        ("context", json!({"pageId":"inbox"})),
        ("studio read", json!({"payload":{}})),
        ("review pull", json!({})),
    ] {
        let error = dispatch_at(&root, &data, op, &args).unwrap_err();
        assert_eq!(error.code, "PENDING_RECOVERY");
        assert_eq!(fs::read(&paths[1]).unwrap(), modified);
        assert_eq!(fs::read(&paths[0]).unwrap(), brief);
        assert!(backup.exists() && journal.exists());
    }
    cli(&["review", "pull"]);
    assert_eq!(fs::read(&paths[1]).unwrap(), original);
    assert!(!journal.exists() && !backup.exists());
}

#[test]
fn static_evidence_only_bounded_fallback_and_unknown_or_dynamic_views() {
    use ui_manager_core::commands::{inspect_project_entry, project_entries};
    let scratch = fixture();
    let root = scratch.path();
    let write = |name: &str, body: &str| {
        let path = root.join(name);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, body).unwrap();
    };
    let pkg = |raw: &str| write("package.json", raw);
    pkg(r#"{"dependencies":{"vue":"3"}}"#);
    fs::create_dir_all(root.join("src/views")).unwrap();
    assert_eq!(project_entries(root).unwrap_err().code, "NO_VIEWS");
    write(
        "src/components/DemoPage.vue",
        "<template>Component</template>",
    );
    for name in [
        "src/private/PrivatePage.vue",
        "src/node_modules/pages/Leak.vue",
        "src/.cache/ListPage.vue",
    ] {
        write(name, "")
    }
    assert_eq!(project_entries(root).unwrap_err().code, "COMPONENTS_ONLY");
    write("src/screens/Inbox.vue", "<template>Inbox</template>");
    assert_eq!(project_entries(root).unwrap()[0]["basis"], "manual");
    assert!(inspect_project(root).is_err());
    assert!(inspect_project_entry(root, Some("src/components/DemoPage.vue")).is_err());
    let chosen = inspect_project_entry(root, Some("src/screens/Inbox.vue")).unwrap();
    assert_eq!(chosen["setup"]["pending"], json!(["src/screens/Inbox.vue"]));
    write(
        "src/router/index.ts",
        "{ path:'/inbox', component: () => import('../screens/Inbox.vue') }",
    );
    assert_eq!(project_entries(root).unwrap()[0]["basis"], "router");
    assert!(inspect_project_entry(root, Some("src/screens/Inbox.vue")).is_err());
    write(
        "src/router/index.ts",
        "{ path:'/bad', component: () => import('../../Other.vue') }",
    );
    write(
        "index.html",
        r#"<script type="module" src="/src/main.ts"></script>"#,
    );
    write("src/Root.vue", "<template>Start</template>");
    write(
        "src/main.ts",
        "import Root from './Root.vue'\ncreateApp(Root).mount('#root')",
    );
    assert_eq!(project_entries(root).unwrap()[0]["basis"], "vite");
    write(
        "index.html",
        r#"<script type="module" src="https://example.invalid/src/main.ts"></script>"#,
    );
    assert_eq!(project_entries(root).unwrap()[0]["basis"], "manual");
    for manifest in [
        r#"{"peerDependencies":{"vue":"3"}}"#,
        r#"{"dependencies":{"nuxt":"4","vue":"2"}}"#,
        r#"{"dependencies":{"vue":"^3.5.0"},"devDependencies":{"vue":"*"}} "#,
    ] {
        pkg(manifest);
        assert_eq!(project_entries(root).unwrap_err().code, "VUE_VERSION");
    }
    pkg(r#"{"dependencies":{"nuxt":"^4.6.4"}}"#);
    write("app/app.vue", "<template><NuxtPage/></template>");
    write("app/pages/[id].vue", "");
    assert_eq!(project_entries(root).unwrap_err().code, "UNSUPPORTED_ENTRY");
    write("app/pages/index.vue", "<template>Index</template>");
    let result = inspect_project(root).unwrap();
    assert_eq!(result["setup"]["pending"], json!(["app/pages/index.vue"]));
    assert_eq!(result["setup"]["skippedPages"], 1);
    assert!(!root.join(".ui-manager.json").exists() && !root.join(".ui-manager").exists());
}

#[test]
fn non_src_adopt_build_context_check_and_invalidate() {
    for (file, dep, id) in [
        ("App.vue", r#""vue":"3.5""#, "app"),
        ("app.vue", r#""nuxt":"^3.5.0""#, "app"),
        ("app/pages/index.vue", r#""nuxt":"^4.6.4""#, "index"),
        ("pages/Inbox.vue", r#""vue":"^3.5.0""#, "inbox"),
    ] {
        let d = fixture();
        let root = d.path().join("repo");
        let home = d.path().join("data");
        let view = root.join(file);
        fs::create_dir_all(view.parent().unwrap()).unwrap();
        fs::write(
            root.join("package.json"),
            format!(r#"{{"name":"test","dependencies":{{{dep}}},"scripts":{{"dev":"exit 97"}}}}"#),
        )
        .unwrap();
        fs::write(root.join("nuxt.config.ts"), "throw Error('user config')").unwrap();
        let initial = "<template><main>Test</main></template>";
        fs::write(&view, initial).unwrap();
        let cli = |args: &[&str]| call(&root, &home, args, None, true);
        let preview = cli(&["project", "preview"]);
        assert_eq!(preview["setup"]["entry"], file);
        assert!(!root.join(".ui-manager.json").exists() && !root.join(".ui-manager").exists());
        let adopt = [
            "project",
            "adopt",
            "--review",
            preview["review"].as_str().unwrap(),
            "--approve",
        ];
        fs::write(&view, "<template>Revised</template>").unwrap();
        assert_eq!(
            call(&root, &home, &adopt, None, false)["code"],
            "STALE_REVISION"
        );
        fs::write(&view, initial).unwrap();
        let result = cli(&adopt);
        assert_eq!(result["ready"], true);
        assert_eq!(cli(&["build"])["pending"], json!([file]));
        assert_eq!(cli(&["context", "--page", id])["view"], file);
        let rejected = call(&root, &home, &["check", "--page", id], None, false);
        assert!(rejected.to_string().contains("slot binding"), "{rejected}");
        assert_eq!(fs::read_to_string(&view).unwrap(), initial);
        let prefix = if file.contains('/') {
            "../".repeat(file.matches('/').count())
        } else {
            "./".to_string()
        };
        let source = format!(
            r#"<script setup lang="ts">import PageLayout from '{prefix}src/ui-gen/{id}.layout.vue'</script>
<template><PageLayout><template #content><main>Test</main></template></PageLayout></template>"#
        );
        fs::write(&view, &source).unwrap();
        let status = || ui_manager_core::commands::inspect_project_at(&root, &home).unwrap();
        assert_eq!(status()["bindingStatus"], "unverified");
        assert!(cli(&["build"]).get("pending").is_none());
        assert_eq!(status()["bindingStatus"], "confirmed");
        cli(&["check", "--page", id]);
        let current = call(&root, &home, &["studio", "read"], Some(json!({})), true);
        let mut draft = current["draft"].clone();
        draft["density"] = "compact".into();
        let estimate = call(
            &root,
            &home,
            &["studio", "preview"],
            Some(json!({"base":current["revision"],"draft":draft})),
            true,
        );
        assert_eq!(estimate["pending"], json!([]));
        fs::create_dir_all(root.join("app/pages")).unwrap();
        fs::write(root.join("app/pages/Extra.vue"), initial).unwrap();
        assert_eq!(status()["bindingStatus"], "unverified");
        assert_eq!(fs::read_to_string(&view).unwrap(), source);
    }
}

#[test]
fn cli_preview_uses_live_script_evidence_not_comments_or_strings() {
    let tmp = fixture();
    let root = tmp.path().join("app");
    let home = tmp.path().join("state");
    let write = |file: &str, body: &str| {
        let path = root.join(file);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, body).unwrap();
    };
    let verify = |expected: Option<(&str, &str)>| {
        let result = call(
            &root,
            &home,
            &["project", "preview"],
            None,
            expected.is_some(),
        );
        if let Some((basis, view)) = expected {
            assert_eq!(result["setup"]["basis"], basis, "{result}");
            assert_eq!(result["setup"]["pending"], json!([view]));
        } else {
            assert_eq!(result["code"], "UNSUPPORTED_ENTRY", "{result}");
        }
        assert!(!root.join(".ui-manager.json").exists() && !root.join(".ui-manager").exists());
    };
    write(
        "package.json",
        r#"{"name":"demo","dependencies":{"vue":"^3.5.0"}}"#,
    );
    write("src/features/OldScreen.vue", "<template>Old</template>");
    write("src/features/Current.vue", "<template>Current</template>");
    let old_route = "{path:'/old',component:()=>import('../features/OldScreen.vue')}";
    let old_main = "import Old from './features/OldScreen.vue'\ncreateApp(Old).mount('#app')";
    let router = "src/router/index.ts";
    let main = "src/main.ts";
    let html = r#"<script type="module" src="/src/main.ts"></script>"#;
    write("index.html", html);
    for (file, code) in [(router, old_route), (main, old_main)] {
        for fake in [
            format!("/*\n{code}\n*/"),
            format!("// {}", code.replace('\n', "\n// ")),
            format!("const documentation = `\n{code}\n`"),
            format!("const documentation = `${{example}}\n{code}\n`"),
            format!("const documentation = \"{}\";", code.replace('\n', r"\n")),
            format!("/*\n{code}"),
        ] {
            write(file, &fake);
            verify(None);
        }
        write(file, "");
    }
    write(
        router,
        &format!(
            "/*\n{old_route}\n*/\n{{path:'/current',component: () => import(\"../features/Current.vue\")}}"
        ),
    );
    verify(Some(("router", "src/features/Current.vue")));
    write(router, "");
    for fake in [
        "// .mount('#app')",
        "/* .mount('#app') */",
        "const text=\".mount('#app')\"",
        "unrelated.mount('#app')",
    ] {
        write(
            main,
            &format!(
                "import Old from './features/OldScreen.vue'\nconst app = createApp(Old)\n{fake}"
            ),
        );
        verify(None);
    }
    write(
        main,
        &format!(
            "/*\n{old_main}\n*/\nimport Current from \"./features/Current.vue\"\nconst app = createApp(Current)\napp.mount('#app')"
        ),
    );
    verify(Some(("vite", "src/features/Current.vue")));
    write(main, old_main);
    write(
        "index.html",
        &format!("<script>const text='{html}'</script>"),
    );
    verify(None);
    write("index.html", html);
    verify(Some(("vite", "src/features/OldScreen.vue")));
}

#[test]
fn fresh_binding_status_is_page_only_and_does_not_open_store() {
    let d = fixture();
    let root = d.path().join("repo");
    let home = d.path().join("state");
    let unused = d.path().join("must-remain-absent");
    let pages = root.join("app/pages");
    fs::create_dir_all(&pages).unwrap();
    fs::write(
        root.join("package.json"),
        r#"{"name":"guide","dependencies":{"nuxt":"^4.6.4"}}"#,
    )
    .unwrap();
    fs::write(root.join("nuxt.config.ts"), "throw Error('do not execute')").unwrap();
    let page = pages.join("about.vue");
    let business = "<template><main>Intro</main></template>";
    fs::write(&page, business).unwrap();
    for i in 0..71 {
        fs::write(pages.join(format!("p{i:02}.vue")), business).unwrap();
    }
    let cli = |args: &[&str]| call(&root, &home, args, None, true);
    let plan = cli(&["project", "preview"]);
    cli(&[
        "project",
        "adopt",
        "--review",
        plan["review"].as_str().unwrap(),
        "--approve",
    ]);
    let query = ["binding", "status", "--page", "about"];
    let observe = || call(&root, &unused, &query, None, true);
    assert_eq!(observe()["reason"], "layout-missing");
    assert!(!root.join(".ui-manager/generated.json").exists());
    assert!(!root.join("src/ui-gen").exists());
    assert_eq!(cli(&["build"])["pending"].as_array().unwrap().len(), 72);
    let manifest = root.join(".ui-manager/generated.json");
    let layout = root.join("src/ui-gen/about.layout.vue");
    let before = (fs::read(&manifest).unwrap(), fs::read(&layout).unwrap());
    let source = r#"<script setup lang="ts">
import AboutLayout from '~~/src/ui-gen/about.layout.vue'
import '~~/src/ui-gen/layout.css'
</script>
<template><AboutLayout><template #content><main>Intro</main></template></AboutLayout></template>"#;
    fs::write(&page, source).unwrap();
    let proof = observe();
    assert_eq!(
        proof,
        json!({"pageId":"about","scope":"page","view":"app/pages/about.vue","layout":"src/ui-gen/about.layout.vue",
        "expectedImport":"../../src/ui-gen/about.layout.vue","expectedSlots":["content"],"reason":"ok","status":"bound",
        "importKind":"nuxt-root","runtimeVerified":false})
    );
    // Exercise the installed command boundary, not the Cargo test binary:
    // native dispatch runs in the staged desktop test with its own resources.
    assert_eq!(observe(), proof);
    assert!(!unused.exists());
    let pending = cli(&["build"])["pending"].clone();
    assert_eq!(pending.as_array().unwrap().len(), 71);
    assert!(
        !pending
            .as_array()
            .unwrap()
            .contains(&json!("app/pages/about.vue"))
    );
    let checked = call(&root, &home, &["check", "--page", "about"], None, false);
    assert_eq!(checked["code"], "BLOCKED");
    assert!(checked["details"].get("receipt").is_none());
    let other = pages.join("p00.vue");
    fs::write(&other, "<template><invalid></template>").unwrap();
    fs::write(&page, source.replace("~~/", "../../")).unwrap();
    assert_eq!(observe()["importKind"], "relative");
    assert_eq!(observe()["status"], "bound");
    for (text, reason) in [
        (source.replace("about.layout", "other.layout"), "import"),
        (source.replace("~~/", "~/"), "import"),
        (source.replace("#content", "#other"), "slots"),
        (
            source
                .replace("<AboutLayout>", "<OtherLayout>")
                .replace("</AboutLayout>", "</OtherLayout>"),
            "usage",
        ),
    ] {
        fs::write(&page, &text).unwrap();
        let result = observe();
        assert_eq!(result["status"], "pending");
        assert_eq!(result["reason"], reason);
        assert_eq!(fs::read_to_string(&page).unwrap(), text);
    }
    // A compiler diagnostic is not a successful binding, and it must never
    // echo the page source, local paths, or mutate the previous build record.
    for (text, reason, issue) in [
        (
            "<template>\r\n  <div>PRIVATE_MARKER\r\n</template>".to_owned(),
            "syntax",
            "missing-end-tag",
        ),
        (
            source.replace("#content", "#[name]"),
            "unsupported",
            "dynamic-slot",
        ),
        (
            source.replace("about.layout", "other.layout"),
            "import",
            "wrong-import",
        ),
        (
            source.replace("#content", "#wrong"),
            "slots",
            "slot-mismatch",
        ),
    ] {
        fs::write(&page, &text).unwrap();
        let report = observe();
        assert_eq!(report["status"], "pending");
        assert_eq!(report["reason"], reason);
        assert_eq!(report["issue"], issue);
        assert_eq!(report["runtimeVerified"], false);
        assert_eq!(report["expectedSlots"], json!(["content"]));
        assert_eq!(
            report["expectedImport"],
            "../../src/ui-gen/about.layout.vue"
        );
        assert!(!report.to_string().contains("PRIVATE_MARKER"));
        assert!(!report.to_string().contains("SyntaxError"));
        if issue == "missing-end-tag" {
            assert_eq!(report["line"], 2);
            assert_eq!(report["column"], 3);
        }
        assert_eq!(fs::read_to_string(&page).unwrap(), text);
        assert!(!unused.exists());
    }
    fs::write(&page, source).unwrap();
    assert_eq!(
        before,
        (fs::read(&manifest).unwrap(), fs::read(&layout).unwrap())
    );
    fs::write(&layout, "drift").unwrap();
    assert_eq!(observe()["reason"], "layout-mismatch");
    assert_eq!(fs::read_to_string(&layout).unwrap(), "drift");
    assert_eq!(fs::read_to_string(&page).unwrap(), source);
    assert_eq!(
        fs::read_to_string(&other).unwrap(),
        "<template><invalid></template>"
    );
    for args in [
        &["binding", "status"][..],
        &["binding", "status", "--page", "unknown"],
        &["binding", "status", "--page", "about", "--fix"],
    ] {
        assert_eq!(
            call(&root, &unused, args, None, false)["code"],
            "INVALID_ARGUMENT"
        );
    }
    assert!(!unused.exists());
}

#[test]
fn nuxt_layout_diagnostics_are_distinct_from_imported_slot_bindings() {
    use ui_manager_core::{commands::inspect_project_at, workspace_checks::inspect_detailed};
    let d = fixture();
    let root = d.path().join("repo");
    let data = d.path().join("state");
    let pages = root.join("app/pages");
    fs::create_dir_all(&pages).unwrap();
    fs::write(
        root.join("package.json"),
        r#"{"name":"workspace","dependencies":{"nuxt":"^4.6.4"},"scripts":{"build":"exit 97"}}"#,
    )
    .unwrap();
    fs::write(root.join("app/app.vue"), "<template><NuxtPage/></template>").unwrap();
    let business = "<template><main>Original content</main></template>";
    for i in 0..71 {
        fs::write(pages.join(format!("p{i:02}.vue")), business).unwrap();
    }
    let cli = |args: &[&str]| call(&root, &data, args, None, true);
    let detail = || {
        let (checks, detail) = inspect_detailed(&root, Path::new(EXE));
        assert!(checks.project && checks.lock && checks.writable == Some(true) && checks.cli);
        assert_eq!(checks.layout, detail.reason == "ok");
        assert_eq!((detail.page_count, detail.expected_count), (71, 78));
        let public = serde_json::to_string(&detail).unwrap();
        assert!(!public.contains("adoption-") && !public.contains("Original content"));
        detail
    };
    let plan = cli(&["project", "preview"]);
    let selected = cli(&[
        "project",
        "adopt",
        "--review",
        plan["review"].as_str().unwrap(),
        "--approve",
    ]);
    assert_eq!(selected["gate"], "L1");
    assert_eq!(selected["pages"][0]["view"], "app/pages/p00.vue");
    let brief = root.join(".ui-manager.json");
    let lock = root.join(".ui-manager/lock.json");
    let before = (fs::read(&brief).unwrap(), fs::read(&lock).unwrap());
    let manifest = root.join(".ui-manager/generated.json");
    let generated = root.join("src/ui-gen");
    assert_eq!(detail().reason, "manifest-missing");
    assert!(!manifest.exists() && !generated.exists());
    let status = || inspect_project_at(&root, &data).unwrap();
    assert_eq!(status()["bindingStatus"], "unverified");
    assert_eq!(cli(&["build"])["pending"].as_array().unwrap().len(), 71);
    let good = detail();
    assert_eq!(good.reason, "ok");
    assert_eq!(good.matched_count, 78);
    assert_eq!(status()["bindingStatus"], "pending");
    assert_eq!(status()["bindingPending"].as_array().unwrap().len(), 71);
    for i in 0..71 {
        assert_eq!(
            fs::read_to_string(pages.join(format!("p{i:02}.vue"))).unwrap(),
            business
        );
    }
    // A deliberate, test-only source binding is not performed by diagnostics,
    // project adoption or the compiler.
    fs::write(
        pages.join("p00.vue"),
        r#"<script setup lang="ts">import Layout from '../../src/ui-gen/p00.layout.vue'</script>
<template><Layout><template #content><main>Original content</main></template></Layout></template>"#,
    )
    .unwrap();
    assert_eq!(cli(&["build"])["pending"].as_array().unwrap().len(), 70);
    assert_eq!(detail().reason, "ok");
    let pending = status();
    assert_eq!(pending["bindingPending"].as_array().unwrap().len(), 70);
    assert_eq!(pending["pages"][0]["view"], "app/pages/p00.vue");
    assert_eq!(pending["pages"][0]["imported"], true);
    assert_eq!(pending["pages"][1]["imported"], true);
    assert!(
        !pending["bindingPending"]
            .as_array()
            .unwrap()
            .contains(&json!("app/pages/p00.vue"))
    );
    let studio = |op: &str, p: Value, ok| call(&root, &data, &["studio", op], Some(p), ok);
    let read = studio("read", json!({}), true);
    let mut draft = read["draft"].clone();
    draft["density"] = "compact".into();
    let preview = studio(
        "preview",
        json!({"base":read["revision"],"draft":draft}),
        true,
    );
    assert_eq!(preview["pending"].as_array().unwrap().len(), 70);
    let apply =
        json!({"base":read["revision"],"draft":draft,"review":preview["review"],"approved":true});
    assert_eq!(studio("apply", apply, false)["code"], "PENDING_BINDINGS");
    assert_eq!(
        before,
        (fs::read(&brief).unwrap(), fs::read(&lock).unwrap())
    );
    let original = fs::read(&manifest).unwrap();
    fs::write(&manifest, "{").unwrap();
    assert_eq!(detail().reason, "manifest-invalid");
    fs::write(&manifest, r#"{"../../private":"not read"}"#).unwrap();
    let wrong = detail();
    assert_eq!(wrong.reason, "manifest-mismatch");
    assert!(wrong.examples.is_empty());
    fs::write(&manifest, original).unwrap();
    let layout = |i: usize| generated.join(format!("p{i:02}.layout.vue"));
    fs::write(layout(3), b"modified").unwrap();
    assert_eq!(detail().reason, "files-changed");
    fs::write(layout(2), vec![b'x'; 2_000_001]).unwrap();
    assert_eq!(detail().reason, "files-unreadable");
    fs::write(layout(1), b"").unwrap();
    assert_eq!(detail().reason, "files-empty");
    fs::remove_file(layout(0)).unwrap();
    let mixed = detail();
    assert_eq!(mixed.reason, "files-missing");
    assert_eq!(
        (
            mixed.missing_count,
            mixed.empty_count,
            mixed.unreadable_count,
            mixed.changed_count,
            mixed.matched_count
        ),
        (1, 1, 1, 1, 74)
    );
    assert_eq!(mixed.examples.len(), 3);
    assert!(
        mixed
            .examples
            .iter()
            .all(|name| name.starts_with("src/ui-gen/"))
    );
    assert!(!layout(0).exists());
    assert_eq!(fs::read(layout(3)).unwrap(), b"modified");

    // A mixed brief keeps the existing static-page contract, even when
    // adjacent imported views have identical path conventions.
    let mut mixed: Value = serde_json::from_slice(&before.0).unwrap();
    mixed["pages"][0]
        .as_object_mut()
        .unwrap()
        .remove("bindingPending");
    fs::write(&brief, serde_json::to_vec(&mixed).unwrap()).unwrap();
    let rows = status();
    assert!(rows["pages"][0].get("imported").is_none());
    assert_eq!(rows["pages"][1]["imported"], true);
}

#[test]
fn scoped_layout_review_is_reversible_and_never_synchronizes_another_page() {
    use ui_manager_core::commands::inspect_project_at;
    let d = fixture();
    let root = d.path().join("work");
    let home = d.path().join("state");
    let pages = root.join("app/pages");
    fs::create_dir_all(&pages).unwrap();
    fs::write(
        root.join("package.json"),
        r#"{"name":"example","dependencies":{"nuxt":"^4.6.4"}}"#,
    )
    .unwrap();
    let other = pages.join("other.vue");
    let first = pages.join("index.vue");
    let bound = r#"<script setup lang="ts">import PageLayout from '../../src/ui-gen/index.layout.vue'</script>
<template><PageLayout><template #top><div>Header</div></template><template #body><main>Body</main></template></PageLayout></template>"#;
    let placeholder = "<template><main>not bound</main></template>";
    fs::write(&other, placeholder).unwrap();
    fs::write(&first, placeholder).unwrap();
    let cli = |args: &[&str]| call(&root, &home, args, None, true);
    let studio =
        |op: &str, payload: Value, ok| call(&root, &home, &["studio", op], Some(payload), ok);
    let plan = cli(&["project", "preview"]);
    cli(&[
        "project",
        "adopt",
        "--review",
        plan["review"].as_str().unwrap(),
        "--approve",
    ]);
    let brief = root.join(".ui-manager.json");
    let lock = root.join(".ui-manager/lock.json");
    let manifest = root.join(".ui-manager/generated.json");
    let output = root.join("src/ui-gen");
    let target = output.join("index.layout.vue");
    // A preexisting, deliberately hand-authored two-slot fixture. The
    // synchronization itself is never allowed to change these interfaces.
    let mut config: Value = serde_json::from_slice(&fs::read(&brief).unwrap()).unwrap();
    assert_eq!(config["pages"][0]["id"], "index");
    config["pages"][0]["regions"]["main"] = json!([
        {"grid":"12","blocks":[{"id":"top","span":12}]},
        {"grid":"12","blocks":[{"id":"body","span":12}]}
    ]);
    let original = serde_json::to_vec_pretty(&config).unwrap();
    fs::write(&brief, &original).unwrap();
    let draft = || {
        let read = studio("read", json!({}), true);
        let mut draft = read["draft"].clone();
        draft["pages"][0]["regions"]["main"]
            .as_array_mut()
            .unwrap()
            .swap(0, 1);
        json!({"base":read["revision"],"draft":draft})
    };
    let approved = |mut p: Value, review: &Value| {
        p["review"] = review["review"].clone();
        p["approved"] = true.into();
        p
    };
    let denied = |p: Value| {
        let review = studio("preview", p.clone(), true);
        assert_eq!(review["scope"], "project", "{review}");
        assert!(!review["blockingPending"].as_array().unwrap().is_empty());
        assert_eq!(
            studio("apply", approved(p, &review), false)["code"],
            "PENDING_BINDINGS"
        );
    };
    fs::write(&first, bound).unwrap();
    denied(draft());
    assert!(!manifest.exists() && !target.exists());
    let build = cli(&["build"]);
    assert_eq!(build["pending"], json!(["app/pages/other.vue"]));
    let baseline = fs::read(&manifest).unwrap();
    let layout = fs::read(&target).unwrap();
    let untouched = || {
        let mut state = std::collections::BTreeMap::new();
        for file in fs::read_dir(&output).unwrap() {
            let path = file.unwrap().path();
            if path != target {
                state.insert(
                    path.clone(),
                    (
                        fs::read(&path).unwrap(),
                        fs::metadata(&path).unwrap().modified().unwrap(),
                    ),
                );
            }
        }
        for p in [&other, &first, &lock] {
            state.insert(
                p.clone(),
                (
                    fs::read(p).unwrap(),
                    fs::metadata(p).unwrap().modified().unwrap(),
                ),
            );
        }
        state
    };
    let mut theme = draft();
    theme["draft"]["density"] = "compact".into();
    denied(theme);
    let mut altered_slot = draft();
    altered_slot["draft"]["pages"][0]["regions"]["main"][0]["blocks"][0]["id"] =
        "replacement".into();
    denied(altered_slot);
    let mut second = draft();
    second["draft"]["pages"][1]["regions"]["main"][0]["blocks"][0]["id"] = "replacement".into();
    denied(second);
    // A locally modified layout with a forged matching manifest still
    // cannot serve as a baseline: the reverse build must match its bytes.
    let mut edited: Value = serde_json::from_slice(&baseline).unwrap();

    let bad = b"not compiled by this target";
    edited["index.layout.vue"] =
        "150d96573e658b72fe22ec9f1e98e066f2e02c5340281dae94b1f22127ec6304".into();
    let mut changed = serde_json::to_vec_pretty(&edited).unwrap();
    changed.push(b'\n');
    fs::write(&manifest, &changed).unwrap();
    fs::write(&target, bad).unwrap();
    denied(draft());
    assert_eq!(fs::read(&target).unwrap(), bad);
    fs::write(&manifest, &baseline).unwrap();
    fs::write(&target, &layout).unwrap();
    let old = draft();
    let reviewed = studio("preview", old.clone(), true);
    assert_eq!(reviewed["scope"], "page", "{reviewed}");
    fs::write(&first, placeholder).unwrap();
    assert_eq!(
        studio("apply", approved(old, &reviewed), false)["code"],
        "STALE_REVISION"
    );
    denied(draft());
    fs::write(&first, bound).unwrap();
    let fresh = draft();
    let review = studio("preview", fresh.clone(), true);
    assert_eq!(review["scope"], "page");
    assert_eq!(review["pageId"], "index");
    assert_eq!(review["pending"], json!(["app/pages/other.vue"]));
    assert_eq!(review["blockingPending"], json!([]));
    assert_eq!(review["outputs"], json!(["src/ui-gen/index.layout.vue"]));
    let confirm = approved(fresh, &review);
    let mut unapproved = confirm.clone();
    unapproved["approved"] = false.into();
    studio("apply", unapproved, false);
    let mut tampered = confirm.clone();
    tampered["draft"]["density"] = "compact".into();
    assert_eq!(studio("apply", tampered, false)["code"], "STALE_REVISION");
    assert_eq!(fs::read(&brief).unwrap(), original);
    assert_eq!(fs::read(&manifest).unwrap(), baseline);
    let before = untouched();
    let result = studio("apply", confirm.clone(), true);
    assert_eq!(result["scope"], "page");
    assert_eq!(result["pageId"], "index");
    assert_ne!(fs::read(&target).unwrap(), layout);
    assert_eq!(untouched(), before);
    let pending = || inspect_project_at(&root, &home).unwrap()["bindingPending"].clone();
    assert_eq!(pending(), json!(["app/pages/other.vue"]));
    assert_eq!(studio("apply", confirm, false)["code"], "STALE_REVISION");
    let undo = studio(
        "preview",
        json!({"base":result["revision"],"undo":true}),
        true,
    );
    assert_eq!(undo["scope"], "page", "{undo}");
    assert_eq!(undo["pageId"], "index");
    let back = studio(
        "undo",
        approved(json!({"base":result["revision"]}), &undo),
        true,
    );
    assert_eq!(back["scope"], "page");
    assert_eq!(pending(), json!(["app/pages/other.vue"]));
    assert_eq!(fs::read(&brief).unwrap(), original);
    assert_eq!(fs::read(&manifest).unwrap(), baseline);
    assert_eq!(fs::read(&target).unwrap(), layout);
    assert_eq!(untouched(), before);
}

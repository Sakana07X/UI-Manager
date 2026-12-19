use std::{env, fs, path::PathBuf};

fn main() {
    println!("cargo:rerun-if-changed=icons/icon.ico");
    println!("cargo:rerun-if-env-changed=UIM_NATIVE_MANIFEST");
    let bytes = if let Some(path) = env::var_os("UIM_NATIVE_MANIFEST") {
        let input = PathBuf::from(path)
            .canonicalize()
            .expect("missing package manifest");
        let root = PathBuf::from("../../../target")
            .canonicalize()
            .expect("missing target");
        assert!(input.starts_with(root) && input.ends_with("runtime.json"));
        println!("cargo:rerun-if-changed={}", input.display());
        fs::read(input).expect("invalid package manifest")
    } else {
        b"{}".to_vec()
    };
    fs::write(
        PathBuf::from(env::var_os("OUT_DIR").unwrap()).join("runtime.json"),
        bytes,
    )
    .unwrap();
    build_app();
}

fn build_app() {
    let manifest = tauri_build::AppManifest::new().commands(&[
        "workspace_doctor",
        "desktop_status",
        "desktop_set_locale",
        "project_reopen",
        "project_forget",
        "desktop_update_inspect_offline",
        "studio",
        "project_choose",
        "project_pick",
        "project_setup",
        "preview_initial_layout",
        "confirm_initial_layout",
        "project_cli",
        "project_mcp",
        "project_skill_preview",
        "project_skill_install",
        "project_binding_scan",
        "project_binding_preview",
        "project_binding_apply",
        "project_binding_undo_preview",
        "project_binding_undo",
        "project_review",
        "project_preview",
        "intake_choose",
        "intake_choose_batch",
        "intake_commit_batch",
        "intake_cancel_batch",
        "intake_copy",
        "intake_candidate",
        "intake_commit",
        "intake_cancel",
        "intake_list",
        "project_icon_search",
    ]);
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(manifest))
        .expect("desktop build configuration is invalid");
}

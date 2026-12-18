use super::*;
fn app(root: &Path, home: &Path) -> Project {
    let desktop = Path::new(env!("CARGO_MANIFEST_DIR")).join("..");
    fs::create_dir_all(root.join(".ui-manager")).unwrap();
    for name in [".ui-manager.json", ".ui-manager/lock.json"] {
        fs::copy(desktop.join(name), root.join(name)).unwrap();
    }
    Project::open(root, home).unwrap()
}
#[test]
fn install_in_ancestor_with_relative_app() {
    let temp = tempfile::tempdir().unwrap();
    let home = temp.path().join("history");
    for (client, folder) in [
        ("codex", ".agents"),
        ("dsh", ".dsh"),
        ("claude", ".claude"),
        ("opencode", ".opencode"),
    ] {
        let root = temp.path().join(client);
        let mut project = app(&root.join("apps/desktop"), &home);
        fs::write(root.join(".git"), "gitdir: checkout").unwrap();
        assert_eq!(repository(&project.root).as_deref(), Some(client));
        let id = project.id.clone();
        assert_eq!(project.skill_preview(&id, client).unwrap()["state"], "new");
        let plan = project.choose_workspace(&id, &root, client).unwrap();
        assert_eq!(plan["scope"]["appRelative"], "./apps/desktop");
        assert!(
            plan["files"][0]["content"]
                .as_str()
                .unwrap()
                .contains("--workspace-dir ./apps/desktop")
        );
        let token = plan["revision"].as_str().unwrap();
        let installed = project
            .skill_install(&id, client, token, |path, _| path.ends_with(client))
            .unwrap();
        assert_eq!(installed["state"], "exact");
        let files = root.join(folder).join("skills/ui-manager");
        assert!(files.join("SKILL.md").is_file());
    }
}
#[test]
fn reject_invalid_depth_names_and_links() {
    let temp = tempfile::tempdir().unwrap();
    let home = temp.path().join("history");
    let root = temp.path().join("repository");
    let mut project = app(&root.join("packages/web/apps/desktop"), &home);
    let id = project.id.clone();
    assert!(project.skill_choose(&id, &root).is_ok());
    assert!(project.skill_choose(&id, temp.path()).is_err());
    assert!(relative(&root.join("invalid name/desktop"), &root).is_err());
    let link = temp.path().join("link");
    let result = std::process::Command::new("cmd")
        .args(["/c", "mklink", "/J"])
        .arg(&link)
        .arg(&root)
        .output()
        .unwrap();
    assert!(result.status.success());
    assert!(project.skill_choose(&id, &link).is_err());
}
#[test]
fn reject_extra_fields() {
    assert!(
        serde_json::from_value::<Preview>(
            json!({"projectId":"x","client":"codex","path":"untrusted"})
        )
        .is_err()
    );
    assert!(
        serde_json::from_value::<Install>(
            json!({"projectId":"x","client":"codex","revision":"z","content":"untrusted"})
        )
        .is_err()
    );
}

#[test]
fn stale_workspace_and_marker_changes_do_not_publish() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().join("repo");
    let mut project = app(&root.join("apps/desktop"), &temp.path().join("history"));
    let id = project.id.clone();
    let plan = project.choose_workspace(&id, &root, "opencode").unwrap();
    let token = plan["revision"].as_str().unwrap();
    let result = project.skill_install(&id, "opencode", token, |_, _| {
        fs::write(root.join(".git"), "gitdir: checkout").unwrap();
        true
    });
    assert_eq!(result, Err(CHANGED));
    assert!(!root.join(".opencode").exists());
    assert_eq!(
        project.skill_install(&id, "opencode", token, |_, _| panic!()),
        Err(CHANGED)
    );
}

#[test]
fn changing_an_intermediate_folder_invalidates_preview() {
    let temp = tempfile::tempdir().unwrap();
    let repo = temp.path().join("repository");
    let apps = repo.join("apps");
    let moved = repo.join("previous");
    let mut project = app(&apps.join("desktop"), &temp.path().join("history"));
    let id = project.id.clone();
    let plan = project.choose_workspace(&id, &repo, "claude").unwrap();
    fs::rename(&apps, &moved).unwrap();
    fs::create_dir(&apps).unwrap();
    fs::rename(moved.join("desktop"), apps.join("desktop")).unwrap();
    let token = plan["revision"].as_str().unwrap();
    assert_eq!(
        project.skill_install(&id, "claude", token, |_, _| panic!()),
        Err(CHANGED)
    );
    assert!(!repo.join(".claude").exists());
}

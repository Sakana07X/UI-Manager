//! Native, isolated acceptance. No client process, UI dialog or user preferences.
use crate::project::{Project, skill::publish};
use serde_json::Value;
use std::{fs, path::Path};
use ui_manager_core::commands::{apply_project_setup, prepare_project};
use ui_manager_core::storage::hash;

#[cfg(windows)]
#[test]
fn publication_stops_before_each_document_if_a_singleton_appears() {
    for after_first in [false, true] {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().canonicalize().unwrap();
        let skills = root.join(".dsh/skills");
        let shadow = skills.join("ui-manager.md");
        let folder = skills.join("ui-manager");
        let reference = folder.join("references/browser-verification.md");
        let verify = || {
            if !folder.exists() {
                return Ok(());
            }
            assert!(!shadow.exists(), "publication continued past the conflict");
            if reference.exists() == after_first {
                fs::write(&shadow, b"local").unwrap();
            }
            Ok(())
        };
        let result = publish(&root, "dsh", verify, || panic!("unexpected completion"));
        assert_eq!(result.unwrap_err(), "CONFLICT");
        assert_eq!(fs::read(shadow).unwrap(), b"local");
        assert!(!folder.exists());
    }
}

fn review(project: &mut Project, id: &str, expected: &str) -> Value {
    let data = project.skill_preview(id, "codex").unwrap();
    assert_eq!(data["client"], "codex");
    assert_eq!(data["state"], expected);
    assert_eq!(data["files"].as_array().unwrap().len(), 2);
    assert_eq!(data["revision"].as_str().unwrap().len(), 64);
    data
}

pub(super) fn acceptance(temp: &Path, home: &Path) {
    workspace_acceptance(temp, home);
    let root = temp.join("skill-portal");
    let agents = root.join(".agents");
    let skills = agents.join("skills");
    let folder = skills.join("ui-manager");
    let page = root.join("src/views/Home.vue");
    fs::create_dir_all(page.parent().unwrap()).unwrap();
    fs::write(
        root.join("package.json"),
        r#"{"name":"portal","dependencies":{"vue":"^3.5.0"}}"#,
    )
    .unwrap();
    let business = "<template><main>Business content</main></template>";
    fs::write(&page, business).unwrap();
    let plan = prepare_project(&root, home).unwrap();
    apply_project_setup(&root, home, plan["review"].as_str().unwrap()).unwrap();
    let mut project = Project::open(&root, home).unwrap();
    let info = project.describe().unwrap();
    let id = info["id"].as_str().unwrap();
    let lock = root.join(".ui-manager/lock.json");
    let mut lock_bytes = fs::read(&lock).unwrap();
    let brief = fs::read(root.join(".ui-manager.json")).unwrap();
    assert!(project.skill_preview("expired", "codex").is_err());
    assert!(project.skill_preview(id, "unknown").is_err());
    let manual = project.skill_preview(id, "manual").unwrap();
    assert_eq!(manual["state"], "manual");
    assert_eq!(manual["files"][0]["path"], "ui-manager/SKILL.md");
    assert_eq!(
        manual["files"][1]["path"],
        "ui-manager/references/browser-verification.md"
    );
    assert!(
        project
            .skill_install(
                id,
                "manual",
                manual["revision"].as_str().unwrap(),
                |_, _| panic!()
            )
            .is_err()
    );
    let preview = review(&mut project, id, "new");
    for (i, name) in ["SKILL.md", "references/browser-verification.md"]
        .iter()
        .enumerate()
    {
        let file = &preview["files"][i];
        assert_eq!(file["path"], format!(".agents/skills/ui-manager/{name}"));
        assert_eq!(file["content"], manual["files"][i]["content"]);
        assert_eq!(file["state"], "new");
        let text = file["content"].as_str().unwrap();
        assert_eq!(file["sha256"], hash(text.as_bytes()));
        assert!(!text.contains('\r'));
    }
    let entry = preview["files"][0]["content"].as_str().unwrap();
    assert!(entry.starts_with("---\nname: ui-manager\n"));
    assert!(entry.contains("(references/browser-verification.md)"));
    assert!(!agents.exists());
    let rev = preview["revision"].as_str().unwrap();
    assert!(
        project
            .skill_install("expired", "codex", rev, |_, _| panic!())
            .is_err()
    );
    assert_eq!(
        project
            .skill_install(id, "codex", rev, |_, _| false)
            .unwrap_err(),
        "operation cancelled"
    );
    assert!(
        project
            .skill_install(id, "codex", rev, |_, _| panic!())
            .is_err()
    );
    assert!(!agents.exists());
    review(&mut project, id, "new");
    assert_eq!(
        project
            .skill_install(id, "codex", rev, |_, _| {
                lock_bytes.push(b'\n');
                fs::write(&lock, &lock_bytes).unwrap();
                true
            })
            .unwrap_err(),
        "STALE_REVISION"
    );
    assert!(!agents.exists());

    // A failure after both files are staged rolls back only our new files.
    let root_key = root.canonicalize().unwrap();
    assert_eq!(
        publish(&root_key, "codex", || Ok(()), || Err("interrupted")).unwrap_err(),
        "interrupted"
    );
    assert!(!agents.exists());
    fs::create_dir_all(&skills).unwrap();
    let other = skills.join("other.md");
    fs::write(&other, "existing").unwrap();
    let data = review(&mut project, id, "new");
    let rev = data["revision"].as_str().unwrap();
    assert_eq!(
        project
            .skill_install(id, "codex", rev, |_, _| {
                fs::create_dir(&folder).unwrap();
                true
            })
            .unwrap_err(),
        "CONFLICT"
    );
    review(&mut project, id, "conflict");
    fs::remove_dir(&folder).unwrap();

    let data = review(&mut project, id, "new");
    let rev = data["revision"].as_str().unwrap();
    let done = project
        .skill_install(id, "codex", rev, |path, op| {
            path == root_key && op == "install project skill"
        })
        .unwrap();
    assert_eq!(done, review(&mut project, id, "exact"));
    assert!(
        project
            .skill_install(id, "codex", rev, |_, _| panic!())
            .is_err()
    );
    for file in done["files"].as_array().unwrap() {
        assert_eq!(file["state"], "exact");
        assert_eq!(
            fs::read_to_string(root.join(file["path"].as_str().unwrap())).unwrap(),
            file["content"].as_str().unwrap()
        );
    }
    fs::write(folder.join("additional.md"), "extra").unwrap();
    review(&mut project, id, "conflict");
    fs::remove_file(folder.join("additional.md")).unwrap();
    fs::write(folder.join("SKILL.md"), "local customization").unwrap();
    let conflict = review(&mut project, id, "conflict");
    assert!(!conflict.to_string().contains("local customization"));
    assert!(
        project
            .skill_install(
                id,
                "codex",
                conflict["revision"].as_str().unwrap(),
                |_, _| panic!()
            )
            .is_err()
    );
    assert_eq!(
        fs::read_to_string(folder.join("SKILL.md")).unwrap(),
        "local customization"
    );
    // The two destinations are independent. Never reuse approval from one
    // client for another, nor read/overwrite a local customization.
    let dsh = root.join(".dsh");
    let dsh_dir = dsh.join("skills/ui-manager");
    let entry = dsh_dir.join("SKILL.md");
    let draft = project.skill_preview(id, "dsh").unwrap();
    assert_eq!(draft["state"], "new");
    assert_eq!(draft["client"], "dsh");
    assert_eq!(draft["files"].as_array().unwrap().len(), 2);
    let token = draft["revision"].as_str().unwrap();
    assert!(
        project
            .skill_install(id, "codex", token, |_, _| panic!())
            .is_err()
    );
    assert!(!dsh.exists());
    assert!(project.skill_preview(id, "../dsh").is_err());
    let _ = project.skill_preview(id, "dsh").unwrap();
    assert_eq!(
        project
            .skill_install(id, "dsh", token, |_, _| false)
            .unwrap_err(),
        "operation cancelled"
    );
    assert!(!dsh.exists());
    assert_eq!(
        publish(&root_key, "dsh", || Ok(()), || Err("interrupted")).unwrap_err(),
        "interrupted"
    );
    assert!(!dsh.exists());
    let _ = project.skill_preview(id, "dsh").unwrap();
    let installed = project
        .skill_install(id, "dsh", token, |root, op| {
            root == root_key && op == "install dsh skill"
        })
        .unwrap();
    assert_eq!(installed["state"], "exact");
    assert_eq!(project.skill_preview(id, "dsh").unwrap(), installed);
    assert!(
        project
            .skill_install(id, "dsh", token, |_, _| panic!())
            .is_err()
    );
    assert_eq!(fs::read_dir(&dsh).unwrap().count(), 1);
    assert_eq!(fs::read_dir(dsh.join("skills")).unwrap().count(), 1);
    assert_eq!(fs::read_dir(&dsh_dir).unwrap().count(), 2);
    assert_eq!(fs::read_dir(dsh_dir.join("references")).unwrap().count(), 1);
    for (i, name) in ["SKILL.md", "references/browser-verification.md"]
        .iter()
        .enumerate()
    {
        let file = &installed["files"][i];
        assert_eq!(file["path"], format!(".dsh/skills/ui-manager/{name}"));
        assert_eq!(file["content"], manual["files"][i]["content"]);
        let written = fs::read(dsh_dir.join(name)).unwrap();
        let shipped = crate::diagnostics::base()
            .unwrap()
            .join("resources/ui-manager")
            .join(name);
        assert_eq!(written, fs::read(shipped).unwrap());
        assert_eq!(file["sha256"], hash(&written));
    }
    fs::write(&entry, "existing DSH custom skill").unwrap();
    let changed = project.skill_preview(id, "dsh").unwrap();
    assert_eq!(changed["state"], "conflict");
    assert!(!changed.to_string().contains("existing DSH custom skill"));
    assert!(
        project
            .skill_install(
                id,
                "dsh",
                changed["revision"].as_str().unwrap(),
                |_, _| panic!()
            )
            .is_err()
    );
    assert_eq!(
        fs::read_to_string(entry).unwrap(),
        "existing DSH custom skill"
    );
    assert_eq!(
        fs::read_to_string(folder.join("SKILL.md")).unwrap(),
        "local customization"
    );
    assert_eq!(fs::read_to_string(other).unwrap(), "existing");
    assert_eq!(fs::read_to_string(page).unwrap(), business);
    assert_eq!(fs::read(lock).unwrap(), lock_bytes);
    assert_eq!(fs::read(root.join(".ui-manager.json")).unwrap(), brief);
}

// Capture the entire synthetic workspace, including empty directories and
// existing file times. No runtime client is started or configured.
type Snapshot =
    std::collections::BTreeMap<std::path::PathBuf, Option<(Vec<u8>, std::time::SystemTime)>>;
fn snapshot(root: &Path) -> Snapshot {
    fn visit(root: &Path, at: &Path, out: &mut Snapshot) {
        for file in fs::read_dir(at).unwrap() {
            let file = file.unwrap();
            let path = file.path();
            let name = path.strip_prefix(root).unwrap().to_owned();
            let kind = file.file_type().unwrap();
            if kind.is_dir() {
                out.insert(name, None);
                visit(root, &path, out);
            } else {
                assert!(kind.is_file());
                out.insert(
                    name,
                    Some((
                        fs::read(path).unwrap(),
                        file.metadata().unwrap().modified().unwrap(),
                    )),
                );
            }
        }
    }
    let mut all = Snapshot::new();
    visit(root, root, &mut all);
    all
}

fn workspace_acceptance(temp: &Path, home: &Path) {
    let parent = temp.join("guide-workspace");
    let app = parent.join("repo");
    let other = temp.join("unrelated-workspace");
    fs::create_dir_all(app.join("app/pages")).unwrap();
    fs::create_dir(&other).unwrap();
    fs::create_dir(parent.join(".git")).unwrap();
    fs::write(
        app.join("package.json"),
        r#"{"name":"guide","dependencies":{"nuxt":"^4.6.4"}}"#,
    )
    .unwrap();
    fs::write(
        app.join("app/pages/about.vue"),
        "<template><main>Guide</main></template>",
    )
    .unwrap();
    let plan = prepare_project(&app, home).unwrap();
    apply_project_setup(&app, home, plan["review"].as_str().unwrap()).unwrap();
    let mut project = Project::open(&app, home).unwrap();
    let info = project.describe().unwrap();
    let id = info["id"].as_str().unwrap();
    let at_parent = parent.canonicalize().unwrap();
    let dsh = parent.join(".dsh");
    let folder = dsh.join("skills/ui-manager");
    let initial = snapshot(&parent);
    let local = project.skill_preview(id, "dsh").unwrap();
    assert_eq!(local["scope"]["kind"], "app");
    assert_eq!(local["scope"]["appRelative"], ".");
    let app_token = local["revision"].as_str().unwrap();
    assert!(project.skill_choose("expired", &parent).is_err());
    for bad in [&other, temp, &app.join("app")] {
        assert!(project.skill_choose(id, bad).is_err());
    }
    assert_eq!(fs::read_dir(&other).unwrap().count(), 0);
    let chosen = project.skill_choose(id, &parent).unwrap();
    let token = chosen["revision"].as_str().unwrap();
    assert_ne!(token, app_token);
    assert_eq!(chosen["state"], "new");
    assert_eq!(chosen["scope"]["kind"], "parent");
    assert_eq!(chosen["scope"]["appName"], "repo");
    assert_eq!(chosen["scope"]["workspaceName"], "guide-workspace");
    assert_eq!(chosen["scope"]["appRelative"], "./repo");
    assert_eq!(chosen["scope"]["gitRoot"], "parent");
    assert_eq!(chosen["scope"]["appGit"], false);
    assert_eq!(chosen["files"].as_array().unwrap().len(), 2);
    let locator = "UI-Manager application (relative to this DSH workspace): `./repo`";
    let source = local["files"][0]["content"].as_str().unwrap();
    let text = chosen["files"][0]["content"].as_str().unwrap();
    let yaml = source.split_once("\n---\n").unwrap().0;
    assert!(text.starts_with(&format!("{yaml}\n---\n")));
    assert_eq!(text.matches(locator).count(), 1);
    assert!(!text.contains("guide-workspace"));
    assert!(!text.contains(&temp.to_string_lossy()[..]));
    assert_eq!(chosen["files"][1]["content"], local["files"][1]["content"]);
    assert!(
        project
            .skill_install(id, "dsh", app_token, |_, _| panic!())
            .is_err()
    );
    project.skill_choose(id, &parent).unwrap();
    assert!(
        project
            .skill_install(id, "codex", token, |_, _| panic!())
            .is_err()
    );
    project.skill_choose(id, &parent).unwrap();
    project.skill_preview(id, "dsh").unwrap();
    assert!(
        project
            .skill_install(id, "dsh", token, |_, _| panic!())
            .is_err()
    );
    project.skill_choose(id, &parent).unwrap();
    assert_eq!(
        project
            .skill_install(id, "dsh", token, |path, op| {
                assert_eq!(path, at_parent);
                assert_eq!(op, "install dsh workspace skill");
                false
            })
            .unwrap_err(),
        "operation cancelled"
    );
    assert!(
        project
            .skill_install(id, "dsh", token, |_, _| panic!())
            .is_err()
    );
    assert_eq!(snapshot(&parent), initial);

    // Recheck the project boundary after the native confirmation.
    let marker = parent.join(".ui-manager.json");
    project.skill_choose(id, &parent).unwrap();
    assert!(
        project
            .skill_install(id, "dsh", token, |_, _| {
                fs::write(&marker, b"{}").unwrap();
                true
            })
            .is_err()
    );
    assert!(!dsh.exists());
    assert!(project.skill_choose(id, &parent).is_err());
    fs::remove_file(marker).unwrap();
    let sibling = parent.join("sibling");
    fs::create_dir(&sibling).unwrap();
    fs::write(sibling.join(".ui-manager.json"), b"{}").unwrap();
    assert!(project.skill_choose(id, &parent).is_err());
    fs::remove_file(sibling.join(".ui-manager.json")).unwrap();
    fs::remove_dir(sibling).unwrap();

    #[cfg(windows)]
    {
        // A sandbox-local junction must never divert the destination.
        let node = crate::diagnostics::base().unwrap().join("bin/node.exe");
        let result = ui_manager_core::captured_command(node)
            .args([
                "-e",
                "require('node:fs').symlinkSync(process.argv[1],process.argv[2],'junction')",
            ])
            .arg(&other)
            .arg(&dsh)
            .output()
            .unwrap();
        assert!(result.status.success());
        let blocked = project.skill_choose(id, &parent);
        fs::remove_dir(&dsh).unwrap();
        assert!(blocked.is_err());
        assert_eq!(fs::read_dir(&other).unwrap().count(), 0);
    }
    assert_eq!(snapshot(&parent), initial);
    fs::create_dir_all(dsh.join("skills")).unwrap();
    fs::write(dsh.join("settings.json"), b"untouched").unwrap();
    let singleton = dsh.join("skills/ui-manager.md");
    fs::write(&singleton, b"local rule").unwrap();
    let collision = project.skill_choose(id, &parent);
    assert!(collision.is_err() || collision.unwrap()["state"] == "conflict");
    assert!(!folder.exists());
    assert_eq!(fs::read(&singleton).unwrap(), b"local rule");
    fs::remove_file(singleton).unwrap();
    let before = snapshot(&parent);
    let plan = project.skill_choose(id, &parent).unwrap();
    let rev = plan["revision"].as_str().unwrap();
    let installed = project
        .skill_install(id, "dsh", rev, |path, op| {
            path == at_parent && op == "install dsh workspace skill"
        })
        .unwrap();
    assert_eq!(installed["state"], "exact");
    assert_eq!(installed, project.skill_selected(id).unwrap());
    assert!(
        project
            .skill_install(id, "dsh", rev, |_, _| panic!())
            .is_err()
    );
    let mut changed = snapshot(&parent);
    for doc in ["SKILL.md", "references/browser-verification.md"] {
        let path = folder.join(doc);
        let rel = path.strip_prefix(&parent).unwrap();
        let (bytes, _) = changed.remove(rel).unwrap().unwrap();
        let index = usize::from(doc != "SKILL.md");
        let preview = &plan["files"][index];
        assert_eq!(preview["path"], format!(".dsh/skills/ui-manager/{doc}"));
        assert_eq!(preview["content"].as_str().unwrap().as_bytes(), bytes);
        assert_eq!(preview["sha256"], hash(&bytes));
    }
    for dir in [folder.clone(), folder.join("references")] {
        assert_eq!(
            changed.remove(dir.strip_prefix(&parent).unwrap()),
            Some(None)
        );
    }
    assert_eq!(changed, before);
    let entry = folder.join("SKILL.md");
    assert_eq!(
        fs::read_to_string(&entry).unwrap().matches(locator).count(),
        1
    );
    fs::write(&entry, b"user edit").unwrap();
    let edited = snapshot(&parent);
    assert_eq!(
        project.skill_choose(id, &parent).unwrap()["state"],
        "conflict"
    );
    assert!(
        project
            .skill_install(id, "dsh", rev, |_, _| panic!())
            .is_err()
    );
    assert_eq!(snapshot(&parent), edited);
    assert_eq!(project.skill_preview(id, "dsh").unwrap()["state"], "new");
    assert!(!app.join(".dsh").exists());
}

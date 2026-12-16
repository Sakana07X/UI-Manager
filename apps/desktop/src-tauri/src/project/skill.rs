//! A reviewed, two-document export, not a client configurator. The renderer
//! cannot supply paths, document bytes, commands or a user-wide destination.
use super::*;
use std::io::{Read, Write};

// Fixed destinations only. Never concatenate a client-supplied path.
fn destination(client: &str) -> Result<(&'static str, &'static str)> {
    match client {
        "codex" => Ok((".agents", "install project skill")),
        "dsh" => Ok((".dsh", "install dsh skill")),
        _ => Err(INVALID),
    }
}
const CONFLICT: &str = "CONFLICT";
const CHANGED: &str = "STALE_REVISION";
const DOCS: [(&str, &str); 2] = [
    (
        "SKILL.md",
        include_str!("../../resources/ui-manager/SKILL.md"),
    ),
    (
        "references/browser-verification.md",
        include_str!("../../resources/ui-manager/references/browser-verification.md"),
    ),
];

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Preview {
    project_id: String,
    client: String,
    workspace: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Install {
    project_id: String,
    client: String,
    revision: String,
}

// Pin each existing directory while inspecting or publishing. Deny deletion /
// renaming of the parent; never follow a reparse point, including a junction.
pub(super) fn pin(path: &Path) -> Result<fs::File> {
    no_links(path).map_err(|_| CONFLICT)?;
    let mut options = fs::File::options();
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        use windows::Win32::Storage::FileSystem::{
            FILE_FLAG_BACKUP_SEMANTICS, FILE_FLAG_OPEN_REPARSE_POINT, FILE_SHARE_READ,
            FILE_SHARE_WRITE,
        };
        options
            .access_mode(0)
            .share_mode(FILE_SHARE_READ.0 | FILE_SHARE_WRITE.0)
            .custom_flags(FILE_FLAG_BACKUP_SEMANTICS.0 | FILE_FLAG_OPEN_REPARSE_POINT.0);
    }
    #[cfg(not(windows))]
    options.read(true);
    let file = options.open(path).map_err(|_| CONFLICT)?;
    let meta = file.metadata().map_err(|_| CONFLICT)?;
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if meta.file_attributes() & 0x400 != 0 {
            return Err(CONFLICT);
        }
    }
    if !meta.is_dir() || local(path).map_err(|_| CONFLICT)? != path {
        return Err(CONFLICT);
    }
    Ok(file)
}

fn exists(path: &Path) -> Result<bool> {
    no_links(path).map_err(|_| CONFLICT)?;
    path.try_exists().map_err(|_| CONFLICT)
}

fn matches_document(path: &Path, content: &str) -> Result<bool> {
    if !exists(path)? {
        return Ok(false);
    }
    let meta = fs::symlink_metadata(path).map_err(|_| CONFLICT)?;
    if !meta.is_file() || meta.len() != content.len() as u64 {
        return Ok(false);
    }
    let mut options = fs::File::options();
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        use windows::Win32::Storage::FileSystem::FILE_FLAG_OPEN_REPARSE_POINT;
        options.custom_flags(FILE_FLAG_OPEN_REPARSE_POINT.0);
    }
    let file = options.read(true).open(path).map_err(|_| CONFLICT)?;
    let mut bytes = Vec::new();
    file.take(content.len() as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| CONFLICT)?;
    Ok(bytes == content.as_bytes())
}

fn only(path: &Path, expected: &[&str]) -> Result<bool> {
    let mut count = 0;
    for entry in fs::read_dir(path).map_err(|_| CONFLICT)? {
        let name = entry.map_err(|_| CONFLICT)?.file_name();
        count += 1;
        if count > expected.len() || !expected.iter().any(|item| name == *item) {
            return Ok(false);
        }
    }
    Ok(count == expected.len())
}

const WORKSPACE: &str = "INVALID_DSH_WORKSPACE";
type Documents = [(&'static str, String); 2];

fn name(path: &Path) -> Result<&str> {
    path.file_name().and_then(|s| s.to_str()).ok_or(WORKSPACE)
}

// The only project-specific data emitted into the Skill is a single safe,
// unambiguous directory name. Do not quote arbitrary local names as code.
fn child_name(path: &Path) -> Result<&str> {
    let value = name(path)?;
    let word = |c: char| c.is_ascii_alphanumeric() || ('\u{4e00}'..='\u{9fff}').contains(&c);
    let stem = value.split('.').next().unwrap_or("").to_ascii_lowercase();
    if value.len() > 100
        || !value.starts_with(word)
        || value.ends_with('.')
        || value.contains("..")
        || !value
            .chars()
            .all(|c| word(c) || matches!(c, '-' | '_' | '.'))
        || matches!(stem.as_str(), "con" | "prn" | "aux" | "nul")
        || (stem.len() == 4
            && (stem.starts_with("com") || stem.starts_with("lpt"))
            && matches!(stem.as_bytes()[3], b'1'..=b'9'))
    {
        return Err(WORKSPACE);
    }
    Ok(value)
}

fn documents(child: Option<&str>) -> Result<Documents> {
    let mut docs = DOCS.map(|(path, text)| (path, text.to_owned()));
    if let Some(child) = child {
        let (header, body) = DOCS[0].1.split_once("\n---\n").ok_or(FAILED)?;
        docs[0].1 = format!(
            "{header}\n---\n\nUI-Manager application (relative to this DSH workspace): `./{child}`\n以本 Skill 文件所在的 .dsh/skills/ui-manager 向上三级作为工作区，使用上面指定的子目录作应用根。核对 .ui-manager.json 与项目身份后，所有 --workspace-dir 都用该子目录的绝对路径，不要使用外层目录或猜测当前目录；路径不明、链接或有冲突时停止并询问。\n{body}"
        );
    }
    Ok(docs)
}

// The user picked the direct parent. Check for conflicting managed roots by
// marker presence only; never follow links, load sibling metadata or recurse.
fn single_application(parent: &Path, app: &Path) -> Result<()> {
    if exists(&parent.join(".ui-manager.json"))?
        || exists(&parent.join(".agents/skills/ui-manager"))?
        || exists(&parent.join(".agents/skills/ui-manager.md"))?
    {
        return Err(CONFLICT);
    }
    let mut seen = false;
    for (i, entry) in fs::read_dir(parent).map_err(|_| WORKSPACE)?.enumerate() {
        if i >= 256 {
            return Err(WORKSPACE);
        }
        let entry = entry.map_err(|_| WORKSPACE)?;
        let path = entry.path();
        if path == app {
            seen = true;
            continue;
        }
        if entry.file_type().map_err(|_| WORKSPACE)?.is_dir()
            && exists(&path.join(".ui-manager.json"))?
        {
            return Err(CONFLICT);
        }
    }
    if !seen {
        return Err(CHANGED);
    }
    Ok(())
}

fn reject_home(key: [u32; 3]) -> Result<()> {
    for env in ["USERPROFILE", "HOME"] {
        if let Some(home) = std::env::var_os(env).filter(|p| !p.is_empty())
            && Path::new(&home).is_absolute()
            && directory_key(Path::new(&home)) == Ok(key)
        {
            return Err(CONFLICT);
        }
    }
    Ok(())
}

struct Placement<'a> {
    root: &'a Path,
    key: [u32; 3],
    scope: Value,
    child: Option<&'a str>,
}

struct Inspection {
    parents: Vec<[u32; 3]>,
    states: [&'static str; 2],
    state: &'static str,
}

fn reject_shadow(client: &str, skills: &Path) -> Result<()> {
    if client == "dsh" && exists(&skills.join("ui-manager.md"))? {
        return Err(CONFLICT);
    }
    Ok(())
}

fn inspect(root: &Path, client: &str, docs: &Documents) -> Result<Inspection> {
    let mut pins = vec![pin(root)?];
    if client == "manual" {
        return Ok(Inspection {
            parents: vec![],
            states: ["manual"; 2],
            state: "manual",
        });
    }
    let (base, _) = destination(client)?;
    reject_home(directory_key(root)?)?;
    let mut folder = root.to_owned();
    let mut parents = Vec::new();
    for part in [base, "skills", "ui-manager"] {
        folder.push(part);
        if !exists(&folder)? {
            return Ok(Inspection {
                parents,
                states: ["new"; 2],
                state: "new",
            });
        }
        pins.push(pin(&folder)?);
        parents.push(directory_key(&folder)?);
        if part == "skills" {
            reject_shadow(client, &folder)?;
        }
    }
    compare(&folder, docs, parents)
}

fn compare(folder: &Path, docs: &Documents, parents: Vec<[u32; 3]>) -> Result<Inspection> {
    let refs = folder.join("references");
    let guard = exists(&refs)?.then(|| pin(&refs)).transpose()?;
    let complete = guard.is_some()
        && only(&refs, &["browser-verification.md"])?
        && only(folder, &["SKILL.md", "references"])?;
    let mut states = ["conflict"; 2];
    for (i, (name, text)) in docs.iter().enumerate() {
        if (i == 0 || guard.is_some()) && matches_document(&folder.join(name), text)? {
            states[i] = "exact";
        }
    }
    let state = if complete && states == ["exact"; 2] {
        "exact"
    } else {
        "conflict"
    };
    Ok(Inspection {
        parents,
        states,
        state,
    })
}

pub(crate) fn status(root: &Path, client: &str) -> &'static str {
    documents(None)
        .and_then(|docs| inspect(root, client, &docs))
        .map_or("conflict", |result| result.state)
}

impl Project {
    fn placement(&self, client: &str) -> Result<Placement<'_>> {
        let mut target = Placement {
            root: &self.root,
            key: self.key,
            scope: Value::Null,
            child: None,
        };
        if client != "dsh" {
            return Ok(target);
        }
        if let Some((root, key)) = &self.dsh_workspace {
            if self.root.parent() != Some(root.as_path())
                || local(root)? != *root
                || directory_key(root)? != *key
            {
                return Err(CHANGED);
            }
            separate(root, &self.home).map_err(|_| WORKSPACE)?;
            separate(root, &local(&base()?)?).map_err(|_| WORKSPACE)?;
            target.root = root;
            target.key = *key;
            target.child = Some(child_name(&self.root)?);
        }
        reject_home(target.key)?;
        let _pin = pin(target.root)?;
        if target.child.is_some() {
            single_application(target.root, &self.root)?;
        }
        // Never look above the folder explicitly selected by the user. A
        // missing marker is unknown: DSH may find an ancestor or use its cwd.
        let kind = if target.child.is_some() {
            "parent"
        } else {
            "app"
        };
        let git = if exists(&target.root.join(".git"))? {
            kind
        } else {
            "unknown"
        };
        let relative = target
            .child
            .map_or_else(|| ".".to_string(), |name| format!("./{name}"));
        target.scope = json!({
            "kind":kind,"workspaceName":name(target.root)?,"appName":name(&self.root)?,
            "appRelative":relative,"gitRoot":git,"appGit":exists(&self.root.join(".git"))?
        });
        Ok(target)
    }

    fn skill_scope(&self, id: &str) -> Result<Value> {
        self.check(id)?;
        if self.plan.is_some() {
            return Err("NOT_PROJECT");
        }
        let project = self.describe()?;
        if project["ready"] != true {
            return Err("NOT_PROJECT");
        }
        if project["readOnly"] == true {
            return Err("ASSET_REMOVED");
        }
        let project_key = ui_manager_core::projects::identity(&self.root).map_err(|_| STALE)?;
        let pending = self
            .home
            .join("projects")
            .join(project_key)
            .join("pending.json");
        if exists(&pending)? {
            return Err("PENDING_RECOVERY");
        }
        Ok(project["revision"].clone())
    }

    fn skill_report(&self, id: &str, client: &str) -> Result<Value> {
        let revision = self.skill_scope(id)?;
        let target = self.placement(client)?;
        let docs = documents(target.child)?;
        let prefix = match client {
            "manual" => "ui-manager",
            "codex" => ".agents/skills/ui-manager",
            "dsh" => ".dsh/skills/ui-manager",
            _ => return Err(INVALID),
        };
        let check = inspect(target.root, client, &docs)?;
        let state = check.state;
        let files: Vec<_> = docs
            .iter()
            .zip(check.states)
            .map(|((name, text), status)| {
                json!({"path":format!("{prefix}/{name}"),"state":status,
                "content":text,"sha256":hash(text.as_bytes())})
            })
            .collect();
        let identity = json!([
            id,
            revision,
            target.key,
            target.scope,
            check.parents,
            client,
            state,
            files
        ]);
        let token = hash(identity.to_string().as_bytes());
        let mut report = json!({"client":client,"revision":token,"state":state,"files":files});
        if client == "dsh" {
            report["scope"] = target.scope;
        }
        self.public(report)
    }

    pub(crate) fn skill_choose(&mut self, id: &str, picked: &Path) -> Result<Value> {
        self.skill_review = None;
        self.dsh_workspace = None;
        self.skill_scope(id)?;
        let root = local(picked).map_err(|_| WORKSPACE)?;
        if root != self.root {
            if self.root.parent() != Some(root.as_path()) {
                return Err(WORKSPACE);
            }
            self.dsh_workspace = Some((root.clone(), directory_key(&root)?));
        }
        let report = self.skill_selected(id);
        if report.is_err() {
            self.dsh_workspace = None;
        }
        report
    }

    pub(crate) fn skill_selected(&mut self, id: &str) -> Result<Value> {
        self.review_skill(id, "dsh")
    }

    pub(crate) fn skill_preview(&mut self, id: &str, client: &str) -> Result<Value> {
        self.dsh_workspace = None;
        self.review_skill(id, client)
    }

    fn review_skill(&mut self, id: &str, client: &str) -> Result<Value> {
        self.skill_review = None;
        let report = self.skill_report(id, client)?;
        if report["state"] == "new" {
            self.skill_review = Some(report["revision"].as_str().ok_or(FAILED)?.to_owned());
        }
        Ok(report)
    }

    pub(crate) fn skill_install(
        &mut self,
        id: &str,
        client: &str,
        revision: &str,
        approve: impl FnOnce(&Path, &str) -> bool,
    ) -> Result<Value> {
        self.check(id)?;
        let (_, prompt) = destination(client)?;
        if revision.len() != 64 {
            return Err(INVALID);
        }
        if self.skill_review.take().as_deref() != Some(revision) {
            return Err(CHANGED);
        }
        let check = || {
            let report = self.skill_report(id, client)?;
            if report["state"] != "new" {
                return Err(CONFLICT);
            }
            if report["revision"] != revision {
                return Err(CHANGED);
            }
            self.skill_scope(id)
        };
        let base = check()?;
        let target = self.placement(client)?;
        let prompt = if target.child.is_some() {
            "install dsh workspace skill"
        } else {
            prompt
        };
        if !approve(target.root, prompt) {
            return Err(CANCELLED);
        }
        check()?;
        let _store = storage::Store::for_desktop(&self.root, &self.home)
            .map_err(|_| FAILED)?
            .ok_or("PENDING_RECOVERY")?;
        check()?;
        let verify = || {
            if self.skill_scope(id)? != base || self.placement(client)?.scope != target.scope {
                return Err(CHANGED);
            }
            Ok(())
        };
        let _app = pin(&self.root)?;
        let _target = pin(target.root)?;
        check()?;
        let docs = documents(target.child)?;
        publish_documents(target.root, client, &docs, verify, || {
            let report = self.skill_report(id, client)?;
            if report["state"] != "exact" {
                return Err(CONFLICT);
            }
            Ok(report)
        })
    }
}

// Publish the discoverable entry point last. A failed operation removes only
// files we created with matching identity and bytes, then our empty folders.
#[cfg(test)]
pub(crate) fn publish(
    root: &Path,
    client: &str,
    verify: impl Fn() -> Result<()>,
    finish: impl FnOnce() -> Result<Value>,
) -> Result<Value> {
    publish_documents(root, client, &documents(None)?, verify, finish)
}

fn publish_documents(
    root: &Path,
    client: &str,
    docs: &Documents,
    verify: impl Fn() -> Result<()>,
    finish: impl FnOnce() -> Result<Value>,
) -> Result<Value> {
    let (base, _) = destination(client)?;
    let _root = pin(root)?;
    let mut dirs = Vec::new();
    let mut files = Vec::new();
    let result = (|| {
        verify()?;
        let mut parent = root.to_owned();
        for (part, shared) in [
            (base, true),
            ("skills", true),
            ("ui-manager", false),
            ("references", false),
        ] {
            parent.push(part);
            let created = !exists(&parent)?;
            if created {
                fs::create_dir(&parent).map_err(|_| CONFLICT)?;
            } else if !shared {
                return Err(CONFLICT);
            }
            let guard = pin(&parent)?;
            dirs.push((parent.clone(), directory_key(&parent)?, created, guard));
        }
        let skills = root.join(base).join("skills");
        let folder = skills.join("ui-manager");
        let verify_publication = || {
            verify()?;
            reject_shadow(client, &skills)
        };
        for &(name, ref text) in docs.iter().rev() {
            verify_publication()?;
            let path = folder.join(name);
            if exists(&path)? {
                return Err(CONFLICT);
            }
            let mut temp = tempfile::NamedTempFile::new_in(path.parent().ok_or(FAILED)?)
                .map_err(|_| FAILED)?;
            temp.write_all(text.as_bytes()).map_err(|_| FAILED)?;
            temp.as_file().sync_all().map_err(|_| FAILED)?;
            let key = directory_key(temp.path())?;
            no_links(&path).map_err(|_| CONFLICT)?;
            let handle = temp.persist_noclobber(&path).map_err(|_| CONFLICT)?;
            files.push((path, key, text, handle));
        }
        verify_publication()?;
        finish()
    })();
    if let Err(error) = result {
        let mut incomplete = false;
        for (path, key, text, handle) in files.into_iter().rev() {
            incomplete |= !(matches_document(&path, text) == Ok(true)
                && directory_key(&path) == Ok(key)
                && fs::remove_file(&path).is_ok());
            drop(handle);
        }
        for (path, key, created, guard) in dirs.into_iter().rev() {
            drop(guard);
            if created && no_links(&path).is_ok() && directory_key(&path) == Ok(key) {
                let _ = fs::remove_dir(path);
            }
        }
        return Err(if incomplete { CONFLICT } else { error });
    }
    result
}

#[cfg(test)]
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

#[tauri::command]
pub async fn project_skill_preview<R: tauri::Runtime>(
    window: tauri::WebviewWindow<R>,
    request: tauri::ipc::Request<'_>,
) -> Result<Value> {
    let data: Preview = parse(&window, &request)?;
    let owner = picker::owner(&window)?;
    scoped("preview project skill".into(), move |selected| {
        let project = selected.as_mut().ok_or(STALE)?;
        project.check(&data.project_id)?;
        project.skill_review = None;
        match (data.client.as_str(), data.workspace.as_deref()) {
            (_, None) | ("dsh", Some("app")) => {
                project.skill_preview(&data.project_id, &data.client)
            }
            ("dsh", Some("selected")) => project.skill_selected(&data.project_id),
            ("dsh", Some("choose")) => {
                project.dsh_workspace = None;
                project.skill_scope(&data.project_id)?;
                let path =
                    std::thread::spawn(move || picker::select(owner, picker::Pick::DshWorkspace))
                        .join()
                        .map_err(|_| FAILED)??
                        .ok_or(CANCELLED)?;
                project.skill_choose(&data.project_id, &path)
            }
            _ => Err(INVALID),
        }
    })
    .await
}

#[tauri::command]
pub async fn project_skill_install<R: tauri::Runtime>(
    window: tauri::WebviewWindow<R>,
    request: tauri::ipc::Request<'_>,
) -> Result<Value> {
    let data: Install = parse(&window, &request)?;
    let owner = picker::owner(&window)?;
    scoped("install project skill".into(), move |selected| {
        let project = selected.as_mut().ok_or(STALE)?;
        let app = project.root.clone();
        project.skill_install(
            &data.project_id,
            &data.client,
            &data.revision,
            |root, op| picker::approve_skill(owner, &app, root, op),
        )
    })
    .await
}

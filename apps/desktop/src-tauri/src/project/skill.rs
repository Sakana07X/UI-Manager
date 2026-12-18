//! A reviewed, two-document export, not a client configurator. The renderer
//! cannot supply paths, document bytes, commands or a user-wide destination.
use super::*;
mod files;
mod publish;
mod workspace;
pub(super) use files::pin;
pub(crate) use files::status;
use files::{exists, inspect};
#[cfg(test)]
pub(crate) use publish::publish;
use publish::publish_documents;
use workspace::reject_home;
pub(crate) use workspace::{relative, repository};

// Fixed destinations only. Never concatenate a client-supplied path.
pub(crate) fn destination(client: &str) -> Result<(&'static str, &'static str)> {
    match client {
        "codex" => Ok((".agents", "install project skill")),
        "dsh" => Ok((".dsh", "install dsh skill")),
        "claude" => Ok((".claude", "install claude skill")),
        "opencode" => Ok((".opencode", "install opencode skill")),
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

const WORKSPACE: &str = "INVALID_DSH_WORKSPACE";
type Documents = [(&'static str, String); 2];

fn documents(child: Option<&str>, client: &str) -> Result<Documents> {
    let mut docs = DOCS.map(|(path, text)| (path, text.to_owned()));
    if let Some(child) = child {
        let (header, body) = DOCS[0].1.split_once("\n---\n").ok_or(FAILED)?;
        let base = destination(client)?.0;
        let label = if client == "dsh" {
            "DSH workspace"
        } else {
            "workspace"
        };
        docs[0].1 = format!(
            "{header}\n---\n\nUI-Manager application (relative to this {label}): `./{child}`\n以本 Skill 文件所在的 {base}/skills/ui-manager 向上三级作为工作区，使用上面指定的子目录作应用根。核对 .ui-manager.json 与项目身份后，从工作区运行时使用 `--workspace-dir ./{child}`，不要使用外层目录或猜测当前目录；路径不明、链接或有冲突时停止并询问。\n{body}"
        );
    }
    Ok(docs)
}

impl Project {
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
        let docs = documents(target.child.as_deref(), client)?;
        let prefix = if client == "manual" {
            "ui-manager".to_string()
        } else {
            format!("{}/skills/ui-manager", destination(client)?.0)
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
            target.chain.keys,
            target.scope,
            check.parents,
            client,
            state,
            files
        ]);
        let token = hash(identity.to_string().as_bytes());
        let mut report = json!({"client":client,"revision":token,"state":state,"files":files});
        if client != "manual" {
            report["scope"] = target.scope;
        }
        self.public(report)
    }

    #[cfg(test)]
    pub(crate) fn skill_choose(&mut self, id: &str, picked: &Path) -> Result<Value> {
        self.choose_workspace(id, picked, "dsh")
    }
    fn choose_workspace(&mut self, id: &str, picked: &Path, client: &str) -> Result<Value> {
        self.skill_review = None;
        self.skill_workspace = None;
        self.skill_scope(id)?;
        let root = local(picked).map_err(|_| WORKSPACE)?;
        if root != self.root {
            relative(&self.root, &root)?;
            self.skill_workspace = Some((root.clone(), directory_key(&root)?));
        }
        let report = self.review_skill(id, client);
        if report.is_err() {
            self.skill_workspace = None;
        }
        report
    }

    #[cfg(test)]
    pub(crate) fn skill_selected(&mut self, id: &str) -> Result<Value> {
        self.review_skill(id, "dsh")
    }

    pub(crate) fn skill_preview(&mut self, id: &str, client: &str) -> Result<Value> {
        self.skill_workspace = None;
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
        let check = || self.verify_skill(id, client, revision);
        let base = check()?;
        let target = self.placement(client)?;
        let prompt = if client == "dsh" && target.child.is_some() {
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
        self.finish_skill(id, client, base, &target)
    }
    fn verify_skill(&self, id: &str, client: &str, revision: &str) -> Result<Value> {
        let report = self.skill_report(id, client)?;
        if report["state"] != "new" {
            return Err(CONFLICT);
        }
        if report["revision"] != revision {
            return Err(CHANGED);
        }
        self.skill_scope(id)
    }
    fn finish_skill(
        &self,
        id: &str,
        client: &str,
        base: Value,
        target: &workspace::Placement<'_>,
    ) -> Result<Value> {
        let verify = || {
            if self.skill_scope(id)? != base || self.placement(client)?.scope != target.scope {
                return Err(CHANGED);
            }
            Ok(())
        };
        verify()?;
        let docs = documents(target.child.as_deref(), client)?;
        publish_documents(target.root, client, &docs, verify, || {
            let report = self.skill_report(id, client)?;
            if report["state"] != "exact" {
                return Err(CONFLICT);
            }
            Ok(report)
        })
    }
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
        if data.workspace.is_some() {
            destination(&data.client)?;
        }
        match data.workspace.as_deref() {
            None | Some("app") => project.skill_preview(&data.project_id, &data.client),
            Some("selected") => project.review_skill(&data.project_id, &data.client),
            Some("choose") => {
                project.skill_workspace = None;
                project.skill_scope(&data.project_id)?;
                let path =
                    std::thread::spawn(move || picker::select(owner, picker::Pick::DshWorkspace))
                        .join()
                        .map_err(|_| FAILED)??
                        .ok_or(CANCELLED)?;
                project.choose_workspace(&data.project_id, &path, &data.client)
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

#[cfg(all(test, windows))]
mod tests;

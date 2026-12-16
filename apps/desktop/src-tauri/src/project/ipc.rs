use super::*;

// The caller chooses a fixed IPC operation, never a filename or directory.
// Both binaries have their own entry in the embedded runtime manifest.
#[derive(Clone, Copy)]
pub(crate) enum Companion {
    Cli,
    Mcp,
}

impl Companion {
    fn operation(self) -> &'static str {
        match self {
            Self::Cli => "show cli",
            Self::Mcp => "show mcp",
        }
    }

    pub(crate) fn record(self, app: &Path, workspace: &Path) -> Result<Value> {
        let name = match self {
            Self::Cli => "ui-manager.exe",
            Self::Mcp => "ui-manager-mcp.exe",
        };
        verified(app, name)?;
        fn display(path: &Path) -> Result<&str> {
            let text = path.to_str().ok_or(FAILED)?;
            Ok(text.strip_prefix(r"\\?\").unwrap_or(text))
        }
        let exe = app.join(name);
        Ok(json!({"command":display(&exe)?,"args":["--workspace-dir",display(workspace)?]}))
    }
}

impl Project {
    // This is the only explicit export of absolute paths. The main-window
    // renderer receives only the chosen, verified executable and workspace.
    pub(crate) fn handoff(
        &self,
        id: &str,
        program: Companion,
        approve: impl FnOnce(&Path, &str) -> bool,
    ) -> Result<Value> {
        self.check(id)?;
        let summary = self.describe()?;
        if summary["readOnly"] == true {
            return Err("ASSET_REMOVED");
        }
        if self.plan.is_some() || summary["ready"] != true {
            return Err("NOT_PROJECT");
        }
        if !approve(&self.root, program.operation()) {
            return Err(CANCELLED);
        }
        self.check(id)?;
        let current = self.describe()?;
        if current["ready"] != true
            || current["readOnly"] == true
            || current["revision"] != summary["revision"]
        {
            return Err(STALE);
        }
        program.record(&base()?, &self.root)
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Setup {
    project_id: String,
    review: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Operation {
    project_id: String,
    op: String,
    payload: Value,
}

#[tauri::command]
pub async fn project_choose<R: tauri::Runtime>(
    window: tauri::WebviewWindow<R>,
    request: tauri::ipc::Request<'_>,
) -> Result<Value> {
    crate::diagnostics::no_args(&window, &request)?;
    let owner = picker::owner(&window)?;
    scoped("choose project".into(), move |selected| {
        discovery::reset()?;
        let Some(path) = std::thread::spawn(move || picker::choose(owner))
            .join()
            .map_err(|_| FAILED)??
        else {
            return Ok(Value::Null);
        };
        let home = storage::home().map_err(|_| FAILED)?;
        discovery::choose(&path, &home, selected)
    })
    .await
}

#[tauri::command]
pub async fn project_setup<R: tauri::Runtime>(
    window: tauri::WebviewWindow<R>,
    request: tauri::ipc::Request<'_>,
) -> Result<Value> {
    let data: Setup = parse(&window, &request)?;
    let owner = picker::owner(&window)?;
    scoped("setup project".into(), move |selected| {
        selected
            .as_mut()
            .ok_or(STALE)?
            .setup(&data.project_id, &data.review, |root, op| {
                picker::approve(owner, root, op)
            })
    })
    .await
}

#[tauri::command]
pub async fn preview_initial_layout<R: tauri::Runtime>(
    window: tauri::WebviewWindow<R>,
    request: tauri::ipc::Request<'_>,
) -> Result<Value> {
    let data: Binding = parse(&window, &request)?;
    scoped("preview initial layout".into(), move |selected| {
        selected
            .as_mut()
            .ok_or(STALE)?
            .preview_initial_layout(&data.project_id)
    })
    .await
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct InitialLayout {
    project_id: String,
    revision: String,
}
#[tauri::command]
pub async fn confirm_initial_layout<R: tauri::Runtime>(
    window: tauri::WebviewWindow<R>,
    request: tauri::ipc::Request<'_>,
) -> Result<Value> {
    let data: InitialLayout = parse(&window, &request)?;
    let owner = picker::owner(&window)?;
    scoped("initial layout".into(), move |selected| {
        selected.as_mut().ok_or(STALE)?.confirm_initial_layout(
            &data.project_id,
            &data.revision,
            |root, op| picker::approve(owner, root, op),
        )
    })
    .await
}

#[tauri::command]
pub async fn workspace_doctor<R: tauri::Runtime>(
    window: tauri::WebviewWindow<R>,
    request: tauri::ipc::Request<'_>,
) -> Result<Value> {
    let data: Binding = parse(&window, &request)?;
    scoped("doctor".into(), move |selected| {
        let p = selected.as_ref().ok_or(STALE)?;
        p.check(&data.project_id)?;
        serde_json::to_value(crate::diagnostics::report(&p.root, &base()?)).map_err(|_| FAILED)
    })
    .await
}

async fn run<R: tauri::Runtime>(
    window: tauri::WebviewWindow<R>,
    request: tauri::ipc::Request<'_>,
    studio: bool,
) -> Result<Value> {
    let data: Operation = parse(&window, &request)?;
    let owner = picker::owner(&window)?;
    let record = if data.op == "binding status"
        || (data.op == "review pull" && data.payload["includeResolved"] == true)
    {
        String::new()
    } else {
        data.op.clone()
    };
    scoped(record, move |selected| {
        selected.as_ref().ok_or(STALE)?.run(
            &data.project_id,
            &data.op,
            data.payload,
            studio,
            |root, op| picker::approve(owner, root, op),
        )
    })
    .await
}

#[tauri::command]
pub async fn studio<R: tauri::Runtime>(
    window: tauri::WebviewWindow<R>,
    request: tauri::ipc::Request<'_>,
) -> Result<Value> {
    run(window, request, true).await
}

#[tauri::command]
pub async fn project_review<R: tauri::Runtime>(
    window: tauri::WebviewWindow<R>,
    request: tauri::ipc::Request<'_>,
) -> Result<Value> {
    run(window, request, false).await
}

async fn reveal<R: tauri::Runtime>(
    window: tauri::WebviewWindow<R>,
    request: tauri::ipc::Request<'_>,
    program: Companion,
) -> Result<Value> {
    let data: Binding = parse(&window, &request)?;
    let owner = picker::owner(&window)?;
    scoped(program.operation().into(), move |selected| {
        selected
            .as_ref()
            .ok_or(STALE)?
            .handoff(&data.project_id, program, |root, op| {
                picker::approve(owner, root, op)
            })
    })
    .await
}

#[tauri::command]
pub async fn project_cli<R: tauri::Runtime>(
    window: tauri::WebviewWindow<R>,
    request: tauri::ipc::Request<'_>,
) -> Result<Value> {
    reveal(window, request, Companion::Cli).await
}

#[tauri::command]
pub async fn project_mcp<R: tauri::Runtime>(
    window: tauri::WebviewWindow<R>,
    request: tauri::ipc::Request<'_>,
) -> Result<Value> {
    reveal(window, request, Companion::Mcp).await
}

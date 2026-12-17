//! Only Windows can return a folder or a local file. No path, program or dialog text is supplied
//! by the renderer. The native prompt names the selected root before each write.
use std::path::{Path, PathBuf};
#[cfg(windows)]
use windows::{
    Win32::{
        Foundation::{ERROR_CANCELLED, HWND},
        System::Com::{
            CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED, CoCreateInstance, CoInitializeEx,
            CoTaskMemFree, CoUninitialize,
        },
        UI::{
            Shell::{
                Common::COMDLG_FILTERSPEC, FOS_ALLOWMULTISELECT, FOS_DONTADDTORECENT,
                FOS_FILEMUSTEXIST, FOS_FORCEFILESYSTEM, FOS_NOCHANGEDIR, FOS_NODEREFERENCELINKS,
                FOS_PATHMUSTEXIST, FOS_PICKFOLDERS, FileOpenDialog, IFileOpenDialog,
                SIGDN_FILESYSPATH,
            },
            WindowsAndMessaging::{IDYES, MB_DEFBUTTON2, MB_ICONQUESTION, MB_YESNO, MessageBoxW},
        },
    },
    core::{HSTRING, w},
};

pub fn owner<R: tauri::Runtime>(window: &tauri::WebviewWindow<R>) -> Result<isize, &'static str> {
    #[cfg(windows)]
    if let Ok(handle) = window.hwnd()
        && !handle.0.is_null()
    {
        return Ok(handle.0 as isize);
    }
    Err("DIALOG_UNAVAILABLE")
}

#[derive(Clone, Copy)]
pub enum Pick {
    Folder,
    DshWorkspace,
    Asset,
    Assets,
    IntakeFolder,
    Candidate,
}

pub fn choose(owner: isize) -> Result<Option<PathBuf>, &'static str> {
    select(owner, Pick::Folder)
}

pub fn select(owner: isize, pick: Pick) -> Result<Option<PathBuf>, &'static str> {
    Ok(dialog(owner, pick)?.into_iter().next())
}

pub fn choose_files(owner: isize) -> Result<Vec<PathBuf>, &'static str> {
    dialog(owner, Pick::Assets)
}

pub fn choose_intake_folder(owner: isize) -> Result<Option<PathBuf>, &'static str> {
    select(owner, Pick::IntakeFolder)
}

#[cfg(windows)]
fn dialog(owner: isize, pick: Pick) -> Result<Vec<PathBuf>, &'static str> {
    struct Apartment;
    impl Drop for Apartment {
        fn drop(&mut self) {
            // SAFETY: constructed only after successful same-thread initialization.
            unsafe { CoUninitialize() }
        }
    }
    // SAFETY: this dedicated STA lives through Show and result retrieval. The
    // owner is obtained from a Tauri window, never the webview's input.
    unsafe {
        CoInitializeEx(None, COINIT_APARTMENTTHREADED)
            .ok()
            .map_err(|_| "DIALOG_UNAVAILABLE")?;
        let _apartment = Apartment;
        let dialog: IFileOpenDialog = CoCreateInstance(&FileOpenDialog, None, CLSCTX_INPROC_SERVER)
            .map_err(|_| "DIALOG_UNAVAILABLE")?;
        configure(&dialog, pick)?;
        match dialog.Show(Some(HWND(owner as _))) {
            Ok(()) => {}
            Err(e) if e.code() == ERROR_CANCELLED.to_hresult() => return Ok(Vec::new()),
            Err(_) => return Err("DIALOG_UNAVAILABLE"),
        }
        let items = dialog.GetResults().map_err(|_| "DIALOG_UNAVAILABLE")?;
        let count = items.GetCount().map_err(|_| "DIALOG_UNAVAILABLE")?;
        (0..count.min(21))
            .map(|i| {
                let item = items.GetItemAt(i).map_err(|_| "NOT_PROJECT")?;
                let raw = item
                    .GetDisplayName(SIGDN_FILESYSPATH)
                    .map_err(|_| "NOT_PROJECT")?;
                let text = raw.to_string();
                CoTaskMemFree(Some(raw.0.cast()));
                text.map(PathBuf::from).map_err(|_| "NOT_PROJECT")
            })
            .collect()
    }
}

#[cfg(windows)]
type Settings = (
    windows::core::PCWSTR,
    windows::Win32::UI::Shell::FILEOPENDIALOGOPTIONS,
    Option<COMDLG_FILTERSPEC>,
);

#[cfg(windows)]
fn settings(pick: Pick) -> Settings {
    match pick {
        Pick::Folder => (
            w!("UI Manager · 选择本机 Vue 项目 / Choose a local Vue project"),
            FOS_PICKFOLDERS,
            None,
        ),
        Pick::DshWorkspace => (
            w!(
                "UI Manager · 选择 DSH 工作区（当前应用或直接上级） / Choose DSH workspace (app or direct parent)"
            ),
            FOS_PICKFOLDERS,
            None,
        ),
        Pick::IntakeFolder => (
            w!("UI Manager · 选择素材文件夹 / Select material folder"),
            FOS_PICKFOLDERS,
            None,
        ),
        Pick::Asset | Pick::Assets => (
            w!("UI Manager · 选择私有素材 / Select local material"),
            FOS_FILEMUSTEXIST,
            Some(COMDLG_FILTERSPEC {
                pszName: w!("本地素材 / Material"),
                pszSpec: w!("*.svg;*.css;*.hex;*.json;*.md;*.txt;*.html;*.vue"),
            }),
        ),
        Pick::Candidate => (
            w!("UI Manager · 选择已审阅的 JSON 候选 / Select reviewed candidate"),
            FOS_FILEMUSTEXIST,
            Some(COMDLG_FILTERSPEC {
                pszName: w!("JSON"),
                pszSpec: w!("*.json"),
            }),
        ),
    }
}

#[cfg(windows)]
fn configure(dialog: &IFileOpenDialog, pick: Pick) -> Result<(), &'static str> {
    // SAFETY: the dialog and filters live throughout configuration on the same STA.
    unsafe {
        let options = dialog.GetOptions().map_err(|_| "DIALOG_UNAVAILABLE")?;
        let (title, mut kind, filter) = settings(pick);
        if matches!(pick, Pick::Assets) {
            kind |= FOS_ALLOWMULTISELECT;
        }
        if let Some(spec) = filter {
            dialog
                .SetFileTypes(&[spec])
                .map_err(|_| "DIALOG_UNAVAILABLE")?;
        }
        dialog
            .SetOptions(
                options
                    | kind
                    | FOS_FORCEFILESYSTEM
                    | FOS_PATHMUSTEXIST
                    | FOS_NOCHANGEDIR
                    | FOS_DONTADDTORECENT
                    | FOS_NODEREFERENCELINKS,
            )
            .map_err(|_| "DIALOG_UNAVAILABLE")?;
        dialog.SetTitle(title).map_err(|_| "DIALOG_UNAVAILABLE")?;
    }
    Ok(())
}

#[cfg(windows)]
pub fn approve_bindings(owner: isize, root: &Path, op: &str, views: &[String]) -> bool {
    if !(1..=5).contains(&views.len())
        || views
            .iter()
            .any(|v| v.len() > 512 || !ui_manager_core::commands::is_binding_view(v))
    {
        return false;
    }
    let action = match op {
        "bind pages" => {
            "将修改以下 Vue 业务页面，添加布局导入和具名插槽。成功后仅保留本批撤回信息。\nModify these Vue source files to bind their layouts? Replaces the previous batch undo."
        }
        "undo bindings" => {
            "撤回最近一批布局绑定，恢复以下 Vue 业务页面的原始内容。\nUndo the last binding batch and restore these Vue source files?"
        }
        "recover bindings" => {
            "上次写入中断。核对后恢复下列文件至绑定前状态，并清除中断记录。\nRestore the interrupted batch to its pre-binding state and clear its recovery record?"
        }
        _ => return false,
    };
    let detail = format!(
        "{action}\n\n{}\n\n请先保存编辑器改动，暂停自动改写文件的工具。写入期间仅在本机保留临时恢复副本。不构建、不改生成文件。\nSave editor changes and pause automatic writers. Temporary recovery copies stay local. No build or generated-file edits.",
        views.join("\n")
    );
    confirm(owner, root, &detail)
}
#[cfg(not(windows))]
pub fn approve_bindings(_: isize, _: &Path, _: &str, _: &[String]) -> bool {
    false
}

pub fn approve_skill(owner: isize, app: &Path, workspace: &Path, op: &str) -> bool {
    if op != "install dsh workspace skill" {
        return app == workspace && approve(owner, workspace, op);
    }
    if app.parent() != Some(workspace) {
        return false;
    }
    #[cfg(windows)]
    {
        let app = app.to_string_lossy();
        let app = app.strip_prefix(r"\\?\").unwrap_or(&app);
        let workspace = workspace.to_string_lossy();
        let workspace = workspace.strip_prefix(r"\\?\").unwrap_or(&workspace);
        let detail = format!(
            "将在应用目录之外的所选 DSH 工作区新增两份说明。该工作区内的其他会话也可能看到它们。不会覆盖文件或启动客户端。\nCreate the two reviewed documents OUTSIDE the app. Other sessions in this workspace may see this Skill. No overwrite or client launch.\n\n应用 / Application:\n{app}\n\nDSH 工作区 / DSH workspace:\n{workspace}\n\n新增 / Create:\n.dsh/skills/ui-manager/\n  SKILL.md\n  references/browser-verification.md"
        );
        confirm(owner, Path::new(workspace), &detail)
    }
    #[cfg(not(windows))]
    false
}

#[cfg(windows)]
pub fn approve(owner: isize, root: &Path, op: &str) -> bool {
    let detail = match op {
        "install dsh skill" => {
            "仅为当前项目安装 DSH Skill？将新建以下两份说明。不会覆盖已有文件、改动全局设置或启动客户端。\nInstall the DSH Skill in this project only? No replacement, global settings change or client launch.\n\n.dsh/skills/ui-manager/\n  SKILL.md\n  references/browser-verification.md"
        }
        "install project skill" => {
            "仅为当前项目安装 Codex Skill？将新建以下两份说明。不会覆盖已有文件、改动全局设置或启动客户端。\nInstall the Codex Skill in this project only? No replacement, global settings change or client launch.\n\n.agents/skills/ui-manager/\n  SKILL.md\n  references/browser-verification.md"
        }
        "show cli" => {
            "在主窗口显示本机 CLI 程序和所选项目的完整路径？不会运行命令或生成 MCP 配置。\nShow the CLI executable and project paths in UI Manager? No command will run or MCP configuration be generated."
        }
        "show mcp" => {
            "在主窗口显示本机 MCP 程序和所选项目的完整路径？不会启动程序或改动客户端。\nShow the full executable and project paths in UI Manager? No client will be changed."
        }
        "setup project" => {
            "接入项目并生成预览清单中的初始布局？仅新建以下文件，不改动业务页面。\nSet up this project and create the reviewed initial layouts? Existing views will not be edited.\n\n.ui-manager.json\n.ui-manager/lock.json\n.ui-manager/generated.json\nsrc/ui-gen/"
        }
        "initial layout" => {
            "按预览清单生成初始布局？不会改动业务页面、项目简报或版本锁，不覆盖已有文件。\nCreate the reviewed initial layouts without replacing existing files? Views, brief and lock stay unchanged.\n\n.ui-manager/generated.json\nsrc/ui-gen/"
        }
        "studio apply" => {
            "应用刚才预览的布局改动，更新项目配置和生成文件。\nApply the reviewed layout to managed project files."
        }
        "studio undo" => {
            "按预览撤销上次布局改动，恢复托管文件。\nUndo the last reviewed layout change."
        }
        "studio save" => {
            "在本机保存此项目的草稿或设计资源。\nSave a local draft or design asset for this project."
        }
        "review add" => {
            "为此项目保存一条本机评审意见。\nSave a local review note for this project."
        }
        _ => return false,
    };
    confirm(owner, root, detail)
}

#[cfg(windows)]
fn confirm(owner: isize, root: &Path, detail: &str) -> bool {
    let location = root.to_string_lossy();
    let location = location.strip_prefix(r"\\?\").unwrap_or(&location);
    let text = HSTRING::from(format!("{detail}\n\n{location}\n\n是否继续？ / Continue?"));
    // SAFETY: the native owner and strings remain valid for the modal call.
    unsafe {
        MessageBoxW(
            Some(HWND(owner as _)),
            &text,
            w!("UI Manager · 确认更改 / Confirm changes"),
            MB_YESNO | MB_ICONQUESTION | MB_DEFBUTTON2,
        ) == IDYES
    }
}

#[cfg(not(windows))]
fn dialog(_: isize, _: Pick) -> Result<Vec<PathBuf>, &'static str> {
    Err("DIALOG_UNAVAILABLE")
}
#[cfg(not(windows))]
pub fn approve(_: isize, _: &Path, _: &str) -> bool {
    false
}

#[cfg(windows)]
pub fn approve_preview(owner: isize, root: &Path, port: u16) -> bool {
    confirm(
        owner,
        root,
        &format!(
            "仅连接你已在下列项目中启动的本机开发服务器。\nOnly connect to a trusted server you already started for this project.\n\nhttp://127.0.0.1:{port}\n\n页面脚本会在隔离预览窗中运行，不继承桌面应用权限。\nThe page runs separately, without desktop permissions."
        ),
    )
}

#[cfg(windows)]
pub fn approve_import(owner: isize, root: &Path, id: &str, global: bool) -> bool {
    let scope = if global {
        "全局用户库 / Personal library"
    } else {
        "当前项目覆盖 / Project overrides"
    };
    let detail = format!(
        "将已预览的私有资产加入 {scope}？\nSave this reviewed asset locally?\n\n{id}\n\n不会上传、提交 Git 或覆盖现有条目。"
    );
    confirm(owner, root, &detail)
}

#[cfg(not(windows))]
pub fn approve_import(_: isize, _: &Path, _: &str, _: bool) -> bool {
    false
}

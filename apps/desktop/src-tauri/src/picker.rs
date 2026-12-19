//! Only Windows can return a folder or a local file. No path, program or dialog text is supplied
//! by the renderer. The native prompt names the selected root before each write.
mod text;
use text::{Locale, current};

#[cfg(windows)]
pub(crate) fn preview_title() -> &'static str {
    current().get(text::PREVIEW_TITLE)
}

#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct Language {
    locale: Locale,
}
#[tauri::command]
pub fn desktop_set_locale<R: tauri::Runtime>(
    window: tauri::WebviewWindow<R>,
    request: tauri::ipc::Request<'_>,
) -> Result<(), &'static str> {
    let language: Language = crate::project::parse(&window, &request)?;
    text::set(language.locale);
    Ok(())
}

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
                Common::COMDLG_FILTERSPEC, FILEOPENDIALOGOPTIONS, FOS_ALLOWMULTISELECT,
                FOS_DONTADDTORECENT, FOS_FILEMUSTEXIST, FOS_FORCEFILESYSTEM, FOS_NOCHANGEDIR,
                FOS_NODEREFERENCELINKS, FOS_PATHMUSTEXIST, FOS_PICKFOLDERS, FileOpenDialog,
                IFileOpenDialog, SIGDN_FILESYSPATH,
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
    OfflineRelease,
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
fn settings(pick: Pick) -> (FILEOPENDIALOGOPTIONS, Option<COMDLG_FILTERSPEC>) {
    let file = |spec| {
        (
            FOS_FILEMUSTEXIST,
            Some(COMDLG_FILTERSPEC {
                pszName: Default::default(),
                pszSpec: spec,
            }),
        )
    };
    match pick {
        Pick::Asset | Pick::Assets => file(w!("*.svg;*.css;*.hex;*.json;*.md;*.txt;*.html;*.vue")),
        Pick::Candidate => file(w!("*.json")),
        _ => (FOS_PICKFOLDERS, None),
    }
}
#[cfg(windows)]
fn configure(dialog: &IFileOpenDialog, pick: Pick) -> Result<(), &'static str> {
    // SAFETY: the dialog and filters live throughout configuration on the same STA.
    unsafe {
        let options = dialog.GetOptions().map_err(|_| "DIALOG_UNAVAILABLE")?;
        let (mut kind, filter) = settings(pick);
        let (title, label) = current().picker(pick);
        let label = HSTRING::from(label);
        if matches!(pick, Pick::Assets) {
            kind |= FOS_ALLOWMULTISELECT;
        }
        if let Some(mut spec) = filter {
            spec.pszName = windows::core::PCWSTR(label.as_ptr());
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
        dialog
            .SetTitle(&HSTRING::from(title))
            .map_err(|_| "DIALOG_UNAVAILABLE")?;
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

    let lang = current();
    let Some(action) = lang.action(op) else {
        return false;
    };
    let note = lang.get(text::SAVE);
    confirm(
        owner,
        root,
        lang,
        &format!("{action}\n\n{}\n\n{note}", views.join("\n")),
    )
}

#[cfg(not(windows))]
pub fn approve_bindings(_: isize, _: &Path, _: &str, _: &[String]) -> bool {
    false
}

#[cfg(windows)]
pub fn approve_skill(owner: isize, app: &Path, workspace: &Path, op: &str) -> bool {
    use crate::project::skill;
    if skill::relative(app, workspace).is_err() {
        return false;
    }
    let Some(base) = ["codex", "dsh", "claude", "opencode"]
        .iter()
        .filter_map(|c| skill::destination(c).ok())
        .find(|(base, prompt)| {
            *prompt == op || (*base == ".dsh" && op == "install dsh workspace skill")
        })
        .map(|pair| pair.0)
    else {
        return false;
    };
    let lang = current();
    let action = lang.get(if app == workspace {
        text::INSTALL
    } else {
        text::SHARED
    });
    let app = app.to_string_lossy();
    let app = app.strip_prefix(r"\\?\").unwrap_or(&app);
    let detail = format!(
        "{action}\n\n{}\n{app}\n\n{base}/skills/ui-manager/\n  SKILL.md\n  references/browser-verification.md\n\n{}",
        lang.get(text::APP),
        lang.get(text::WORKSPACE)
    );
    confirm(owner, workspace, lang, &detail)
}
#[cfg(not(windows))]
pub fn approve_skill(_: isize, _: &Path, _: &Path, _: &str) -> bool {
    false
}
#[cfg(windows)]
pub fn approve(owner: isize, root: &Path, op: &str) -> bool {
    let lang = current();
    lang.action(op)
        .is_some_and(|detail| confirm(owner, root, lang, detail))
}

#[cfg(windows)]
fn confirm(owner: isize, root: &Path, lang: Locale, detail: &str) -> bool {
    let location = root.to_string_lossy();
    let location = location.strip_prefix(r"\\?\").unwrap_or(&location);
    let text = HSTRING::from(format!(
        "{detail}\n\n{location}\n\n{}",
        lang.get(text::CONTINUE)
    ));
    // SAFETY: the native owner and strings remain valid for the modal call.
    unsafe {
        MessageBoxW(
            Some(HWND(owner as _)),
            &text,
            &HSTRING::from(lang.get(text::TITLE)),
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
    let lang = current();
    confirm(
        owner,
        root,
        lang,
        &format!("{}\n\nhttp://127.0.0.1:{port}", lang.get(text::PREVIEW)),
    )
}
#[cfg(windows)]
pub fn approve_import(owner: isize, root: &Path, id: &str, global: bool) -> bool {
    let lang = current();
    let scope = lang.get(if global { text::GLOBAL } else { text::LOCAL });
    confirm(
        owner,
        root,
        lang,
        &format!("{scope}\n\n{id}\n\n{}", lang.get(text::IMPORT)),
    )
}
#[cfg(not(windows))]
pub fn approve_import(_: isize, _: &Path, _: &str, _: bool) -> bool {
    false
}

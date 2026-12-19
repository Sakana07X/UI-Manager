use super::Pick;
use std::sync::atomic::{AtomicBool, Ordering};
static ENGLISH: AtomicBool = AtomicBool::new(false);
#[derive(serde::Deserialize, Clone, Copy)]
#[serde(try_from = "String")]
pub(super) enum Locale {
    Zh,
    En,
}
impl TryFrom<String> for Locale {
    type Error = &'static str;
    fn try_from(value: String) -> Result<Self, Self::Error> {
        match value.as_str() {
            "zh" => Ok(Self::Zh),
            "en" => Ok(Self::En),
            _ => Err("INVALID_REQUEST"),
        }
    }
}
pub(super) fn set(locale: Locale) {
    ENGLISH.store(matches!(locale, Locale::En), Ordering::Relaxed)
}
pub(super) fn current() -> Locale {
    if ENGLISH.load(Ordering::Relaxed) {
        Locale::En
    } else {
        Locale::Zh
    }
}
type Pair = (&'static str, &'static str);
pub(super) const TITLE: Pair = ("确认更改", "Confirm changes");
pub(super) const PREVIEW_TITLE: Pair = ("本地页面预览", "Local preview");
pub(super) const CONTINUE: Pair = ("是否继续？", "Continue?");
pub(super) const SAVE: Pair = (
    "请先保存编辑器改动，暂停自动改写文件的工具。写入期间仅在本机保留临时恢复副本。不构建、不改生成文件。",
    "Save editor changes and pause automatic writers. Temporary recovery copies stay local. No build or generated-file edits.",
);
pub(super) const PREVIEW: Pair = (
    "仅连接你已在下列项目中启动的本机开发服务器。页面脚本会在隔离预览窗中运行，不继承桌面应用权限。",
    "Connect only to a trusted server you started for this project. The page runs separately, without desktop permissions.",
);
pub(super) const INSTALL: Pair = (
    "仅在当前项目新增两份已审阅的说明，不覆盖已有文件、不改全局设置、不启动客户端。",
    "Create both reviewed documents in this project only. No overwrite, global changes or client launch.",
);
pub(super) const SHARED: Pair = (
    "将在应用目录之外的所选工作区新增两份说明。其他会话也可能看到它们。不会覆盖文件或启动客户端。",
    "Create both documents outside the app. Other sessions in this workspace may see them. No overwrite or client launch.",
);
pub(super) const APP: Pair = ("应用目录", "Application");
pub(super) const WORKSPACE: Pair = ("安装工作区", "Installation workspace");
pub(super) const GLOBAL: Pair = ("全局用户库", "Personal library");
pub(super) const LOCAL: Pair = ("当前项目覆盖", "Project overrides");
pub(super) const IMPORT: Pair = (
    "保存已预览的私有资产？不会上传、提交或覆盖现有条目。",
    "Save this reviewed asset locally? No upload, commit or overwrite.",
);
const ACTIONS: &[(&str, Pair)] = &[
    (
        "bind pages",
        (
            "将修改以下 Vue 业务页面，添加布局导入和具名插槽。成功后仅保留本批撤回信息。",
            "Modify these Vue source files to bind their layouts? Replaces the previous batch undo.",
        ),
    ),
    (
        "undo bindings",
        (
            "撤回最近一批布局绑定，恢复以下 Vue 业务页面的原始内容。",
            "Undo the last binding batch and restore these Vue source files?",
        ),
    ),
    (
        "recover bindings",
        (
            "上次写入中断。核对后恢复下列文件至绑定前状态，并清除中断记录。",
            "Restore the interrupted batch to its pre-binding state and clear its recovery record?",
        ),
    ),
    (
        "show cli",
        (
            "在主窗口显示本机 CLI 程序和所选项目的完整路径？不会运行命令或生成 MCP 配置。",
            "Show the CLI executable and project paths in UI Manager? No command will run or MCP configuration be generated.",
        ),
    ),
    (
        "show mcp",
        (
            "在主窗口显示本机 MCP 程序和所选项目的完整路径？不会启动程序或改动客户端。",
            "Show the full executable and project paths in UI Manager? No client will be changed.",
        ),
    ),
    (
        "setup project",
        (
            "接入项目并生成预览清单中的初始布局？仅新建以下文件，不改动业务页面。\n\n.ui-manager.json\n.ui-manager/lock.json\n.ui-manager/generated.json\nsrc/ui-gen/",
            "Set up this project and create the reviewed initial layouts? Existing views will not be edited.\n\n.ui-manager.json\n.ui-manager/lock.json\n.ui-manager/generated.json\nsrc/ui-gen/",
        ),
    ),
    (
        "initial layout",
        (
            "按预览清单生成初始布局？不会改动业务页面、项目简报或版本锁，不覆盖已有文件。\n\n.ui-manager/generated.json\nsrc/ui-gen/",
            "Create the reviewed initial layouts without replacing existing files? Views, brief and lock stay unchanged.\n\n.ui-manager/generated.json\nsrc/ui-gen/",
        ),
    ),
    (
        "studio apply",
        (
            "应用刚才预览的布局改动，更新项目配置和生成文件。",
            "Apply the reviewed layout to managed project files.",
        ),
    ),
    (
        "studio undo",
        (
            "按预览撤销上次布局改动，恢复托管文件。",
            "Undo the last reviewed layout change.",
        ),
    ),
    (
        "studio save",
        (
            "在本机保存此项目的草稿或设计资源。",
            "Save a local draft or design asset for this project.",
        ),
    ),
    (
        "review add",
        (
            "为此项目保存一条本机评审意见。",
            "Save a local review note for this project.",
        ),
    ),
];
impl Locale {
    pub(super) fn get(self, p: Pair) -> &'static str {
        match self {
            Self::Zh => p.0,
            Self::En => p.1,
        }
    }
    pub(super) fn action(self, op: &str) -> Option<&'static str> {
        ACTIONS
            .iter()
            .find(|row| row.0 == op)
            .map(|row| self.get(row.1))
    }
    pub(super) fn picker(self, pick: Pick) -> (&'static str, &'static str) {
        let title = self.get(match pick {
            Pick::Folder => ("选择本机 Vue 项目", "Choose a local Vue project"),
            Pick::OfflineRelease => ("选择离线更新包目录", "Select offline update folder"),
            Pick::DshWorkspace => (
                "选择应用目录或上级工作区（最多四级）",
                "Choose the app or a workspace up to four levels above",
            ),
            Pick::IntakeFolder => ("选择素材文件夹", "Select material folder"),
            Pick::Asset | Pick::Assets => ("选择私有素材", "Select local material"),
            Pick::Candidate => ("选择已审阅的 JSON 候选", "Select reviewed JSON candidate"),
        });
        let label = match pick {
            Pick::Asset | Pick::Assets => self.get(("本地素材", "Material")),
            Pick::Candidate => "JSON",
            _ => "",
        };
        (title, label)
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    fn pure((zh, en): Pair) {
        assert!(!zh.contains(" / ") && !en.contains(" / ") && en.is_ascii());
        let mut chinese = zh.to_owned();
        for token in [
            "Vue",
            "CLI",
            "MCP",
            "JSON",
            ".ui-manager.json",
            ".ui-manager/lock.json",
            ".ui-manager/generated.json",
            "src/ui-gen/",
        ] {
            chinese = chinese.replace(token, "");
        }
        assert!(!chinese.chars().any(|c| c.is_ascii_alphabetic()), "{zh}");
    }
    #[test]
    fn preview_window_uses_one_language() {
        pure(PREVIEW_TITLE);
        assert_eq!(Locale::Zh.get(PREVIEW_TITLE), "本地页面预览");
        assert_eq!(Locale::En.get(PREVIEW_TITLE), "Local preview");
    }
    #[test]
    fn native_dialogs_use_one_language() {
        for pick in [
            Pick::Folder,
            Pick::OfflineRelease,
            Pick::DshWorkspace,
            Pick::Asset,
            Pick::Assets,
            Pick::IntakeFolder,
            Pick::Candidate,
        ] {
            let zh = Locale::Zh.picker(pick);
            let en = Locale::En.picker(pick);
            pure((zh.0, en.0));
            pure((zh.1, en.1));
        }
        assert_eq!(ACTIONS.len(), 11);
        for &(op, pair) in ACTIONS {
            assert_eq!(Locale::En.action(op), Some(pair.1));
            pure(pair);
        }
        for pair in [
            TITLE, CONTINUE, SAVE, PREVIEW, INSTALL, SHARED, APP, WORKSPACE, GLOBAL, LOCAL, IMPORT,
        ] {
            pure(pair)
        }
    }
}

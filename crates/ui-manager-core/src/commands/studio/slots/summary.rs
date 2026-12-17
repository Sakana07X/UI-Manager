use quick_xml::{escape::unescape, events::BytesStart};
use std::sync::LazyLock;

#[derive(Default, serde::Serialize)]
pub(super) struct Summary {
    pub(super) components: Vec<String>,
    pub(super) headings: Vec<String>,
    pub(super) controls: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    title: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    summary: Option<String>,
    #[serde(skip)]
    labels: Vec<String>,
    #[serde(skip)]
    pub(super) references: Vec<String>,
    #[serde(skip)]
    structure: Vec<String>,
}

fn add(list: &mut Vec<String>, value: &str, limit: usize) {
    if list.len() < limit && !list.iter().any(|v| v == value) {
        list.push(value.to_owned());
    }
}

fn safe(text: &str) -> bool {
    static LOCAL_PATH: LazyLock<regex::Regex> = LazyLock::new(|| {
        regex::Regex::new(
            r"(?ix)[a-z]:[\\/]|\\|//|/@fs/|(?:^|[^a-z0-9])/\S
            |/(?:users|home|etc|var|tmp|opt|usr|mnt|volumes)/",
        )
        .unwrap()
    });
    !text.is_empty()
        && !text.contains(['{', '}', '<', '>'])
        && !text.contains("&#")
        && !text.chars().any(char::is_control)
        && !LOCAL_PATH.is_match(text)
}

fn label(list: &mut Vec<String>, raw: &str) {
    if raw.len() > 512 {
        return;
    }
    let Ok(decoded) = unescape(raw) else {
        return;
    };
    let text = decoded.split_whitespace().collect::<Vec<_>>().join(" ");
    if text.chars().count() <= 40 && safe(&text) {
        add(list, &text, 3);
    }
}

const CONTROLS: &[(&str, &str)] = &[
    ("table", "表格"),
    ("form", "表单"),
    ("input", "输入框"),
    ("select", "选择框"),
    ("textarea", "多行输入框"),
    ("button", "按钮"),
    ("dialog", "对话框"),
    ("nav", "导航"),
    ("details", "折叠区"),
    ("ul", "无序列表"),
    ("ol", "有序列表"),
];

fn control(name: &str) -> Option<&str> {
    match name {
        "UiButton" | "ui-button" => Some("button"),
        "UiInput" | "ui-input" | "UiSwitch" | "ui-switch" => Some("input"),
        "UiSelect" | "ui-select" => Some("select"),
        "UiTable" | "ui-table" => Some("table"),
        "UiTabs" | "ui-tabs" => Some("nav"),
        _ => CONTROLS.iter().any(|(key, _)| *key == name).then_some(name),
    }
}

fn readable(name: &str) -> String {
    static WORD: LazyLock<regex::Regex> =
        LazyLock::new(|| regex::Regex::new("([a-z0-9])([A-Z])").unwrap());
    WORD.replace_all(name, "$1 $2").replace('-', " ")
}

impl Summary {
    pub(super) fn tag(&mut self, tag: &BytesStart) {
        let name = tag.name().0;
        if let Some(kind) = control(name) {
            add(&mut self.controls, kind, CONTROLS.len());
        }
        if name.len() <= 96
            && name.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-')
            && safe(name)
        {
            self.references.push(name.to_owned());
            if name.starts_with(|c: char| c.is_ascii_uppercase()) || name.contains('-') {
                add(&mut self.components, name, 6);
            }
        }
        for attr in tag.html_attributes().flatten() {
            if attr.key.0 == "title" || (name == "section" && attr.key.0 == "aria-label") {
                label(&mut self.labels, &attr.value);
            }
        }
    }

    pub(super) fn heading(&mut self, raw: &str) {
        label(&mut self.headings, raw);
    }

    pub(super) fn include_labels(&mut self) {
        for text in self.labels.drain(..) {
            add(&mut self.headings, &text, 3);
        }
    }

    pub(super) fn merge(&mut self, tag: &str, child: &Self) {
        add(&mut self.components, tag, 6);
        for text in &child.headings {
            add(&mut self.headings, text, 3);
        }
        for kind in &child.controls {
            add(&mut self.controls, kind, CONTROLS.len());
        }
        if self.title.is_none() && tag.len() <= 40 {
            self.title = Some(readable(tag));
        }
        for name in &child.components {
            if name.len() <= 40 {
                add(&mut self.structure, &readable(name), 4);
            }
        }
    }

    pub(super) fn finish(&mut self) {
        self.title = self
            .headings
            .first()
            .cloned()
            .or(self.title.take())
            .filter(|s| safe(s));
        let mut parts: Vec<_> = self.title.as_deref().into_iter().collect();
        if self.controls.is_empty() {
            parts.extend(self.structure.iter().map(String::as_str));
        } else {
            parts.extend(self.controls.iter().take(4).filter_map(|kind| {
                CONTROLS
                    .iter()
                    .find(|(key, _)| key == kind)
                    .map(|(_, label)| *label)
            }));
        }
        let text = parts.join(" · ");
        self.summary = safe(&text).then_some(text);
    }
}

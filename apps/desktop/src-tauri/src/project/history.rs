use super::*;
use serde::Serialize;
use std::time::SystemTime;
mod disk;
use disk::locked;
#[cfg(test)]
use disk::read;

const MAX: u64 = 65536;
const FILE: &str = "desktop-projects.json";

#[derive(Serialize, Deserialize, Clone, PartialEq)]
#[serde(deny_unknown_fields)]
struct Entry {
    key: String,
    root: PathBuf,
    directory_key: [u32; 3],
    name: String,
}
#[derive(Serialize, Deserialize)]
struct Recent {
    #[serde(flatten)]
    entry: Entry,
    #[serde(rename = "openedAt")]
    opened_at: u64,
}
#[derive(Default, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct History {
    last: Option<Entry>,
    recent: Vec<Recent>,
}

fn opaque(root: &Path) -> Result<String> {
    Ok(hash(root.to_str().ok_or(STALE)?.as_bytes())[..32].to_owned())
}

fn label(name: &str) -> bool {
    !name.trim().is_empty()
        && name.len() <= 256
        && !name.chars().any(|c| {
            c.is_control()
                || matches!(c,'/'|'\\'|':'|'\u{202a}'..='\u{202e}'|'\u{2066}'..='\u{2069}')
        })
}

impl Entry {
    fn open(&self, home: &Path) -> Result<(Project, Value)> {
        let root = &self.root;
        if opaque(root)? != self.key || local(root)? != *root || protected(root)? {
            return Err(STALE);
        }
        separate(root, home)?;
        separate(root, &local(&base()?)?)?;
        let _pin = skill::pin(root)?;
        let marker = root.join(".ui-manager.json");
        no_links(&marker)?;
        let meta = fs::symlink_metadata(marker).map_err(|_| STALE)?;
        if directory_key(root)? != self.directory_key || !meta.is_file() || meta.len() > 1_048_576 {
            return Err(STALE);
        }
        let project = Project::load(root, home, None, true)?;
        let summary = project.describe()?;
        if summary["ready"] != true || project.key != self.directory_key {
            return Err(STALE);
        }
        Ok((project, summary))
    }
}

impl History {
    fn remove(&mut self, key: &str) {
        self.recent.retain(|r| r.entry.key != key);
        if self.last.as_ref().is_some_and(|e| e.key == key) {
            self.last = None
        }
    }
    fn record(&mut self, project: &Project, summary: &Value) -> Result<()> {
        project.check(summary["id"].as_str().ok_or(STALE)?)?;
        let root = &project.root;
        no_links(&root.join(".ui-manager.json"))?;
        if summary["ready"] != true || !root.join(".ui-manager.json").is_file() {
            return Err(STALE);
        }
        let name = summary["name"]
            .as_str()
            .filter(|s| label(s))
            .unwrap_or("Project")
            .to_owned();
        let entry = Entry {
            key: opaque(root)?,
            root: root.clone(),
            directory_key: project.key,
            name,
        };
        self.remove(&entry.key);
        self.last = Some(entry.clone());
        let opened_at = SystemTime::now()
            .duration_since(SystemTime::UNIX_EPOCH)
            .map_err(|_| FAILED)?
            .as_millis() as u64;
        self.recent.insert(0, Recent { entry, opened_at });
        self.recent.truncate(8);
        Ok(())
    }
    fn public(&self) -> Value {
        Value::Array(
            self.recent
                .iter()
                .map(|r| json!({"key":r.entry.key,"name":r.entry.name}))
                .collect(),
        )
    }
    fn restore(&mut self, home: &Path) -> Option<(Project, Value)> {
        let last = self.last.as_ref()?;
        let opened = self
            .recent
            .iter()
            .find(|row| &row.entry == last)
            .and_then(|row| row.entry.open(home).ok());
        if opened.is_none() {
            self.last = None
        }
        opened
    }
}

pub(super) fn remember(project: &Project, summary: &Value) {
    let _ = locked(&project.home, |data| data.record(project, summary));
}

pub(crate) fn current() -> Result<(Value, Value)> {
    static STARTED: OnceLock<()> = OnceLock::new();
    let mut selected = SELECTED.lock().map_err(|_| FAILED)?;
    let first = STARTED.set(()).is_ok() && selected.is_none();
    let mut summary = selected
        .as_ref()
        .map(Project::describe)
        .transpose()?
        .unwrap_or_default();
    let Ok(home) = storage::home()
        .map_err(|_| FAILED)
        .and_then(|path| local(&path))
    else {
        return Ok((summary, json!([])));
    };
    if no_links(&home.join(FILE)).is_err() || !home.join(FILE).exists() {
        return Ok((summary, json!([])));
    }
    let (restored, recent) = startup(&home, first);
    if let Some((project, status)) = restored {
        *selected = Some(project);
        summary = status;
    }
    Ok((summary, recent))
}
fn startup(home: &Path, first: bool) -> (Option<(Project, Value)>, Value) {
    locked(home, |data| {
        let restored = if first {
            data.restore(&local(home)?)
        } else {
            None
        };
        Ok((restored, data.public()))
    })
    .unwrap_or_else(|_| (None, json!([])))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Request {
    key: String,
}
impl Request {
    fn validate(self) -> Result<String> {
        if self.key.len() != 32
            || !self
                .key
                .bytes()
                .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
        {
            return Err(INVALID);
        }
        Ok(self.key)
    }
}

fn switch(home: &Path, key: &str, selected: &mut Option<Project>) -> Result<Value> {
    let (project, summary) = locked(home, |data| {
        let row = data
            .recent
            .iter()
            .find(|r| r.entry.key == key)
            .ok_or(STALE)?;
        let (project, summary) = row.entry.open(home)?;
        discovery::reset()?;
        intake::on_switch(selected.as_ref())?;
        data.record(&project, &summary)?;
        Ok((project, summary))
    })?;
    preview::disconnect();
    *selected = Some(project);
    Ok(summary)
}

#[tauri::command]
pub async fn project_reopen<R: tauri::Runtime>(
    window: tauri::WebviewWindow<R>,
    request: tauri::ipc::Request<'_>,
) -> Result<Value> {
    let key = parse::<Request, _>(&window, &request)?.validate()?;
    scoped(String::new(), move |selected| {
        switch(
            &local(&storage::home().map_err(|_| FAILED)?)?,
            &key,
            selected,
        )
    })
    .await
}

#[tauri::command]
pub async fn project_forget<R: tauri::Runtime>(
    window: tauri::WebviewWindow<R>,
    request: tauri::ipc::Request<'_>,
) -> Result<Value> {
    let key = parse::<Request, _>(&window, &request)?.validate()?;
    scoped(String::new(), move |_| {
        locked(&storage::home().map_err(|_| FAILED)?, |data| {
            data.remove(&key);
            Ok(data.public())
        })
    })
    .await
}

#[cfg(all(test, windows))]
mod tests;
fn protected(path: &Path) -> Result<bool> {
    Ok(boundary::protected(path)?
        || path
            .file_name()
            .and_then(|s| s.to_str())
            .is_none_or(boundary::excluded))
}

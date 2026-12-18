//! Find candidate roots by metadata, never by launching a project, package
//! manager or build script. The renderer gets only relative labels and tickets.
use super::*;
mod boundary;
use boundary::{excluded, is_os_or_profile_boundary};
use std::{
    collections::VecDeque,
    io::Read,
    time::{Duration, Instant},
};

const DEPTH: usize = 3;
const FOLDERS: usize = 80;
const ENTRIES: usize = 768;
const MANIFESTS: usize = 20;
const RESULTS: usize = 8;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Pick {
    id: Option<String>,
}
struct Entry {
    ticket: String,
    path: PathBuf,
    key: [u32; 3],
    kind: &'static str,
    proof: Value,
}
struct Batch {
    when: Instant,
    root: PathBuf,
    key: [u32; 3],
    home: PathBuf,
    entries: Vec<Entry>,
}
static FOUND: Mutex<Option<Batch>> = Mutex::new(None);

enum Evidence {
    Project(&'static str, Vec<Value>),
    Skip(&'static str),
}
fn reason(code: &str) -> &'static str {
    match code {
        "DEPENDENCY" => "runtime",
        "INVALID_SESSION" | "STALE_REVISION" => "changed",
        "NOT_PROJECT" => "missing",
        "CONFLICT" => "partial",
        "TARGET_ERROR" | "PENDING_BINDINGS" => "setup",
        _ => "unsupported",
    }
}
fn report(why: &str, limited: bool, items: Vec<Value>) -> Value {
    json!({"selection":"nested","reason":why,"truncated":limited,"items":items})
}
fn marker(root: &Path, file: &str) -> Result<Option<fs::Metadata>> {
    let path = root.join(file);
    no_links(&path).map_err(|_| "blocked")?;
    match fs::symlink_metadata(path) {
        Ok(meta) => Ok(Some(meta)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(_) => Err("blocked"),
    }
}
fn manifest_bytes(path: &Path, meta: &fs::Metadata) -> Result<Vec<u8>> {
    if !meta.is_file() || meta.len() > 1_048_576 {
        return Err("invalid");
    }
    let mut buf = Vec::new();
    fs::File::open(path)
        .map_err(|_| "blocked")?
        .take(1_048_577)
        .read_to_end(&mut buf)
        .map_err(|_| "blocked")?;
    if buf.len() as u64 != meta.len() {
        return Err("changed");
    }
    Ok(buf)
}
fn inspect(root: &Path, remaining: &mut usize) -> Result<Evidence> {
    let managed = marker(root, ".ui-manager.json")?;
    let file = if managed.is_some() {
        ".ui-manager.json"
    } else {
        "package.json"
    };
    let chosen = if managed.is_some() {
        managed
    } else {
        marker(root, file)?
    };
    let Some(meta) = chosen else {
        return Ok(Evidence::Skip(if marker(root, ".ui-manager")?.is_some() {
            "partial"
        } else {
            "missing"
        }));
    };
    if *remaining == 0 {
        return Err("limit");
    }
    *remaining -= 1;
    let raw = manifest_bytes(&root.join(file), &meta)?;
    if file == ".ui-manager.json" {
        // Existing configuration takes precedence over Vue auto-setup. An
        // invalid or incomplete lock must never become a fresh initialization.
        let result = commands::inspect_project(root).map_err(|_| "managed")?;
        return Ok(Evidence::Project(
            "managed",
            vec![json!({"basis":"managed","digest":result["revision"]})],
        ));
    }
    let _: Value = serde_json::from_slice(&raw).map_err(|_| "invalid")?;
    match commands::project_entries(root) {
        Ok(entries) => Ok(Evidence::Project("vue3", entries)),
        Err(e) => match e.code.as_str() {
            "VUE_VERSION" => Ok(Evidence::Skip("version")),
            "NO_VIEWS" => Ok(Evidence::Skip("views")),
            "COMPONENTS_ONLY" => Ok(Evidence::Skip("components")),
            "UNSUPPORTED_ENTRY" => Ok(Evidence::Skip("entry")),
            "ENTRY_LIMIT" => Err("limit"),
            "CONFLICT" => Err("partial"),
            _ => Err("blocked"),
        },
    }
}

// Workspace descriptors only rank names already enumerated below. Never
// turn a glob, YAML alias or manifest path into a filesystem operation.
fn workspace_names(root: &Path) -> Vec<String> {
    let mut names = Vec::new();
    let mut push = |s: &str| {
        let s = s.trim().trim_matches(['\'', '"']).trim_start_matches("./");
        let first = s.split('/').next().unwrap_or_default();
        if !first.is_empty()
            && !excluded(first)
            && first
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || b"_-*".contains(&c))
        {
            names.push(first.to_owned())
        }
    };
    for file in ["package.json", "pnpm-workspace.yaml"] {
        let Ok(Some(meta)) = marker(root, file) else {
            continue;
        };
        if meta.len() > 128 * 1024 {
            continue;
        }
        let Ok(bytes) = manifest_bytes(&root.join(file), &meta) else {
            continue;
        };
        if file == "package.json" {
            let Ok(pkg) = serde_json::from_slice::<Value>(&bytes) else {
                continue;
            };
            if let Some(list) = pkg["workspaces"]
                .as_array()
                .or_else(|| pkg["workspaces"]["packages"].as_array())
            {
                for row in list.iter().take(80).filter_map(Value::as_str) {
                    push(row)
                }
            }
        } else if let Ok(content) = std::str::from_utf8(&bytes) {
            let mut packages = false;
            for line in content.lines().take(128) {
                let s = line.trim();
                if s.is_empty() || s.starts_with('#') {
                    continue;
                }
                if let Some(item) = s.strip_prefix("- ")
                    && packages
                {
                    push(item)
                } else {
                    packages = s == "packages:"
                }
            }
        }
    }
    names
}

fn scope(root: &Path, home: &Path) -> Result<(PathBuf, PathBuf)> {
    let root = local(root)?;
    let home = local(home)?;
    let app = local(&base()?)?;
    separate(&root, &home)?;
    separate(&root, &app)?;
    separate(&home, &app)?;
    Ok((root, home))
}
fn user_profile() -> Option<PathBuf> {
    let home = std::env::var_os("USERPROFILE")?;
    Some(local(Path::new(&home)).unwrap_or_else(|_| PathBuf::from(&home)))
}

fn adopt(
    path: &Path,
    home: &Path,
    kind: &str,
    proof: &Value,
    selected: &mut Option<Project>,
) -> Result<Value> {
    let manual = if proof["basis"] == "manual" {
        Some(proof["entry"].as_str().ok_or(STALE)?)
    } else {
        None
    };
    let project = match Project::open_entry(path, home, manual) {
        Ok(p) => p,
        Err(code) => {
            let message = if kind == "managed" {
                "managed"
            } else {
                reason(code)
            };
            return Ok(report(message, false, vec![]));
        }
    };
    let summary = project.describe()?;
    if !matches!(inspect(path,&mut 1),Ok(Evidence::Project(actual,options)) if actual==kind&&options.contains(proof))
    {
        return Err(STALE);
    }
    preview::disconnect();
    intake::on_switch(selected.as_ref())?;
    *selected = Some(project);
    Ok(summary)
}

pub(crate) fn reset() -> Result<()> {
    FOUND.lock().map_err(|_| FAILED)?.take();
    Ok(())
}
pub(crate) fn choose(path: &Path, home: &Path, selected: &mut Option<Project>) -> Result<Value> {
    let profile = user_profile();
    choose_at(path, home, selected, profile.as_deref())
}

fn choose_at(
    path: &Path,
    home: &Path,
    selected: &mut Option<Project>,
    profile: Option<&Path>,
) -> Result<Value> {
    reset()?;
    let Ok((root, home)) = scope(path, home) else {
        return Ok(report("blocked", false, vec![]));
    };
    let profile = profile
        .map(|p| local(p).unwrap_or_else(|_| p.canonicalize().unwrap_or_else(|_| p.to_path_buf())));
    if root
        .file_name()
        .and_then(|s| s.to_str())
        .is_none_or(excluded)
        || is_os_or_profile_boundary(&root, profile.as_deref())
    {
        return Ok(report("blocked", false, vec![]));
    }
    let mut left = MANIFESTS;
    let mut why = "missing";
    let first = inspect(&root, &mut left);
    match &first {
        Ok(Evidence::Project(kind, items))
            if *kind == "managed"
                || (items[0]["basis"] != "manual" && workspace_names(&root).is_empty()) =>
        {
            return adopt(&root, &home, kind, &items[0], selected);
        }
        Err(r) => return Ok(report(r, *r == "limit", vec![])),
        _ => {}
    }
    let mut first = Some(first);
    let mut batch = Batch {
        key: directory_key(&root)?,
        when: Instant::now(),
        root: root.clone(),
        home,
        entries: Vec::new(),
    };
    let mut items = Vec::new();
    let mut limited = false;
    let mut scanned = 0;
    let mut queued = 1;
    let mut queue = VecDeque::from([(root.clone(), 0usize)]);
    'scan: while let Some((directory, depth)) = queue.pop_front() {
        if batch.when.elapsed() > Duration::from_secs(4) {
            limited = true;
            break;
        }
        if !directory.starts_with(&root) || local(&directory).as_ref() != Ok(&directory) {
            limited = true;
            continue;
        }
        let evidence = first
            .take()
            .unwrap_or_else(|| inspect(&directory, &mut left));
        let members = if matches!(
            evidence,
            Ok(Evidence::Project("vue3", _))
                | Ok(Evidence::Skip("version" | "views" | "entry" | "components"))
        ) || marker(&directory, "pnpm-workspace.yaml").is_ok_and(|m| m.is_some())
        {
            workspace_names(&directory)
        } else {
            Vec::new()
        };
        {
            match evidence {
                Ok(Evidence::Project(kind, options)) => {
                    let Some(relative) = directory.strip_prefix(&root).ok().and_then(Path::to_str)
                    else {
                        limited = true;
                        continue;
                    };
                    let Ok(key) = directory_key(&directory) else {
                        limited = true;
                        continue;
                    };
                    let folder = if relative.is_empty() {
                        ".".into()
                    } else {
                        relative.replace('\\', "/")
                    };
                    for proof in options {
                        if items.len() >= RESULTS {
                            limited = true;
                            break 'scan;
                        }
                        let mut random = [0u8; 16];
                        getrandom::fill(&mut random).map_err(|_| FAILED)?;
                        let ticket = format!("{:032x}", u128::from_le_bytes(random));
                        let mut public = proof.clone();
                        public.as_object_mut().ok_or(FAILED)?.remove("digest");
                        public["id"] = ticket.clone().into();
                        public["folder"] = folder.clone().into();
                        public["kind"] = kind.into();
                        items.push(public);
                        batch.entries.push(Entry {
                            ticket,
                            path: directory.clone(),
                            key,
                            kind,
                            proof,
                        });
                    }
                    if kind == "managed" || members.is_empty() {
                        continue;
                    }
                }
                Err("limit") => {
                    limited = true;
                    break;
                }
                Err(r) => {
                    if why == "missing" || why == "version" {
                        why = r
                    }
                    limited = true;
                    continue;
                }
                Ok(Evidence::Skip(r)) => {
                    if r != "missing" && (why == "missing" || why == "version") {
                        why = r
                    }
                }
            }
        }
        if depth == DEPTH {
            limited = true;
            continue;
        }
        let Ok(iter) = fs::read_dir(&directory) else {
            limited = true;
            continue;
        };
        let mut children = Vec::new();
        for entry in iter {
            if scanned == ENTRIES {
                limited = true;
                break;
            }
            scanned += 1;
            let Ok(entry) = entry else {
                limited = true;
                continue;
            };
            let Some(name) = entry.file_name().to_str().map(str::to_owned) else {
                continue;
            };
            if excluded(&name) || is_os_or_profile_boundary(&entry.path(), profile.as_deref()) {
                continue;
            }
            let Ok(meta) = entry.metadata() else {
                limited = true;
                continue;
            };
            if !meta.is_dir() || meta.is_symlink() {
                continue;
            }
            #[cfg(windows)]
            {
                use std::os::windows::fs::MetadataExt;
                if meta.file_attributes() & (0x400 | 0x2 | 0x4) != 0 {
                    continue;
                }
            }
            let rank = if members.contains(&name) {
                0
            } else {
                match name.to_ascii_lowercase().as_str() {
                    "repo" | "apps" | "packages" | "web" | "ui" | "frontend" | "client" => 1,
                    _ => 2,
                }
            };
            children.push((rank, entry.path()));
        }
        children.sort();
        for (_, next) in children {
            if queued == FOLDERS {
                limited = true;
                break;
            }
            queued += 1;
            queue.push_back((next, depth + 1));
        }
    }
    if !items.is_empty() {
        *FOUND.lock().map_err(|_| FAILED)? = Some(batch)
    }
    Ok(report(why, limited, items))
}
pub(crate) fn pick(id: Option<&str>, selected: &mut Option<Project>) -> Result<Value> {
    let batch = FOUND.lock().map_err(|_| FAILED)?.take();
    let Some(id) = id else { return Ok(Value::Null) };
    let batch = batch.ok_or(STALE)?;
    let row = batch.entries.iter().find(|e| e.ticket == id).ok_or(STALE)?;
    if batch.when.elapsed() > Duration::from_secs(300)
        || !row.path.starts_with(&batch.root)
        || local(&batch.root)? != batch.root
        || directory_key(&batch.root)? != batch.key
        || local(&row.path)? != row.path
        || directory_key(&row.path)? != row.key
    {
        return Err(STALE);
    }
    let mut left = 1;
    if !matches!(inspect(&row.path,&mut left),Ok(Evidence::Project(kind,options)) if kind==row.kind&&options.contains(&row.proof))
    {
        return Err(STALE);
    }
    adopt(&row.path, &batch.home, row.kind, &row.proof, selected)
}

#[tauri::command]
pub async fn project_pick<R: tauri::Runtime>(
    window: tauri::WebviewWindow<R>,
    request: tauri::ipc::Request<'_>,
) -> Result<Value> {
    let data: Pick = parse(&window, &request)?;
    scoped("choose project".into(), move |selected| {
        pick(data.id.as_deref(), selected)
    })
    .await
}

#[cfg(test)]
pub(crate) fn acceptance(temp: &Path, home: &Path, managed: &Path) {
    assert!(temp.parent().unwrap().ends_with("windows-stage-test"));
    let outer = temp.join("container");
    let vue = |path: &Path| {
        fs::create_dir_all(path.join("src/views")).unwrap();
        fs::write(
            path.join("src/views/Home.vue"),
            "<template><main>Home</main></template>",
        )
        .unwrap();
        fs::write(
            path.join("package.json"),
            r#"{"name":"web","dependencies":{"vue":"^3.5.0"},"scripts":{"dev":"unused-fixture"}}"#,
        )
        .unwrap();
    };
    let root = outer.join("repo");
    vue(&root);
    for skip in ["node_modules", ".git", "cache", "dist", "vendor"] {
        vue(&outer.join(skip).join("unrelated"))
    }
    let mut previous = None;
    let first = choose(&outer, home, &mut previous).unwrap();
    assert_eq!(first["items"].as_array().unwrap().len(), 1);
    assert_eq!(first["items"][0]["folder"], "repo");
    assert!(!first.to_string().contains("windows-stage-test"));
    assert!(previous.is_none());
    assert!(pick(None, &mut previous).unwrap().is_null());
    assert!(pick(first["items"][0]["id"].as_str(), &mut previous).is_err());
    assert!(!root.join(".ui-manager.json").exists() && !root.join(".ui-manager").exists());
    let next = choose(&outer, home, &mut previous).unwrap();
    let id = next["items"][0]["id"].as_str();
    assert_ne!(id, first["items"][0]["id"].as_str());
    let preview = pick(id, &mut previous).unwrap();
    assert_eq!(preview["ready"], false);
    assert_eq!(previous.as_ref().unwrap().root, local(&root).unwrap());
    assert!(!root.join(".ui-manager.json").exists() && !root.join(".ui-manager").exists());
    assert!(pick(id, &mut previous).is_err());
    let multi = temp.join("multi");
    let child = multi.join("repo/apps/site");
    vue(&child);
    fs::write(
        multi.join("repo/package.json"),
        r#"{"name":"outer","workspaces":["apps/*"]}"#,
    )
    .unwrap();
    let lock = multi.join("repo/apps/managed");
    fs::create_dir_all(lock.join(".ui-manager")).unwrap();
    for f in [".ui-manager.json", ".ui-manager/lock.json"] {
        fs::copy(managed.join(f), lock.join(f)).unwrap();
    }
    let survey = choose(&multi, home, &mut previous).unwrap();
    let rows = survey["items"].as_array().unwrap();
    assert_eq!(rows.len(), 2);
    assert_eq!(rows[0]["folder"], "repo/apps/managed");
    assert_eq!(rows[1]["folder"], "repo/apps/site");
    assert_eq!(previous.as_ref().unwrap().root, local(&root).unwrap());
    let chosen = pick(rows[0]["id"].as_str(), &mut previous).unwrap();
    assert_eq!(chosen["ready"], true);
    assert_eq!(previous.as_ref().unwrap().root, local(&lock).unwrap());
    let stale = choose(&multi, home, &mut previous).unwrap();
    fs::write(child.join("package.json"), "{}").unwrap();
    assert!(pick(stale["items"][1]["id"].as_str(), &mut previous).is_err());
    assert_eq!(previous.as_ref().unwrap().root, local(&lock).unwrap());
    assert!(!child.join(".ui-manager.json").exists());
    let empty = temp.join("no-project");
    fs::create_dir_all(&empty).unwrap();
    assert_eq!(
        choose(&empty, home, &mut previous).unwrap()["reason"],
        "missing"
    );
    fs::write(
        empty.join("package.json"),
        r#"{"dependencies":{"vue":"^2.7.0"}}"#,
    )
    .unwrap();
    assert_eq!(
        choose(&empty, home, &mut previous).unwrap()["reason"],
        "version"
    );
    fs::write(
        empty.join("package.json"),
        r#"{"dependencies":{"vue":"^3.4.0"}}"#,
    )
    .unwrap();
    assert_eq!(
        choose(&empty, home, &mut previous).unwrap()["reason"],
        "views"
    );
    fs::write(empty.join(".ui-manager.json"), "{}").unwrap();
    assert_eq!(
        choose(&empty, home, &mut previous).unwrap()["reason"],
        "managed"
    );
    assert_eq!(
        fs::read_to_string(empty.join(".ui-manager.json")).unwrap(),
        "{}"
    );
    // Nuxt 4 with no direct Vue dependency: only static pages, never the
    // shell or component directories. Declining setup must leave no metadata.
    let container = temp.join("nuxt-container");
    let nuxt = container.join("repo");
    fs::create_dir_all(nuxt.join("app/pages")).unwrap();
    fs::create_dir_all(nuxt.join("app/components")).unwrap();
    fs::write(nuxt.join("package.json"),r#"{"name":"workspace","dependencies":{"nuxt":"^4.6.4","@nuxt/ui":"^4.12.0"},"devDependencies":{"vue-router":"5.1.0"},"scripts":{"dev":"exit 99"}}"#).unwrap();
    fs::write(
        nuxt.join("pnpm-workspace.yaml"),
        "packages:\n  - 'packages/*'\n",
    )
    .unwrap();
    fs::write(
        nuxt.join("nuxt.config.ts"),
        "throw Error('must not execute')",
    )
    .unwrap();
    fs::write(nuxt.join("app/app.vue"), "<template><NuxtPage/></template>").unwrap();
    fs::write(
        nuxt.join("app/components/Page.vue"),
        "<template>not a page</template>",
    )
    .unwrap();
    fs::write(nuxt.join("app/pages/[id].vue"), []).unwrap();
    for name in ["index", "history", "settings"] {
        fs::write(
            nuxt.join(format!("app/pages/{name}.vue")),
            "<template><main>Page</main></template>",
        )
        .unwrap();
    }
    let nested = choose(&container, home, &mut previous).unwrap();
    let row = &nested["items"][0];
    assert_eq!(row["folder"], "repo", "{nested}");
    assert_eq!(row["framework"], "nuxt");
    assert_eq!(row["basis"], "pages");
    assert_eq!(row["pageCount"], 3);
    assert_eq!(row["skippedPages"], 1);
    assert!(row.get("digest").is_none());
    assert_eq!(previous.as_ref().unwrap().root, local(&lock).unwrap());
    fs::write(
        nuxt.join("app/pages/history.vue"),
        "<template><main>Changed</main></template>",
    )
    .unwrap();
    assert!(pick(row["id"].as_str(), &mut previous).is_err());
    let next = choose(&container, home, &mut previous).unwrap();
    let plan = pick(next["items"][0]["id"].as_str(), &mut previous).unwrap();
    assert_eq!(plan["ready"], false, "{plan}");
    assert_eq!(plan["setup"]["skippedPages"], 1);
    assert_eq!(
        plan["setup"]["pending"],
        json!([
            "app/pages/history.vue",
            "app/pages/index.vue",
            "app/pages/settings.vue"
        ])
    );
    let id = plan["id"].as_str().unwrap();
    assert_eq!(
        previous
            .as_mut()
            .unwrap()
            .setup(id, plan["review"].as_str().unwrap(), |_, _| false),
        Err(CANCELLED)
    );
    assert!(
        !nuxt.join(".ui-manager.json").exists()
            && !nuxt.join(".ui-manager").exists()
            && !nuxt.join("src").exists()
    );

    let app = temp.join("manual-app");
    fs::create_dir_all(app.join("src/screens")).unwrap();
    fs::create_dir_all(app.join("src/components")).unwrap();
    fs::write(app.join("package.json"), r#"{"dependencies":{"vue":"3"}}"#).unwrap();
    for file in [
        "src/screens/History.vue",
        "src/screens/Inbox.vue",
        "src/components/ListPage.vue",
    ] {
        fs::write(app.join(file), "<template><main>Manual</main></template>").unwrap();
    }
    let candidates = choose(&app, home, &mut previous).unwrap();
    assert_eq!(candidates["items"].as_array().unwrap().len(), 2);
    assert_eq!(candidates["items"][1]["entry"], "src/screens/Inbox.vue");
    let plan = pick(candidates["items"][1]["id"].as_str(), &mut previous).unwrap();
    assert_eq!(plan["setup"]["pending"], json!(["src/screens/Inbox.vue"]));
    assert!(!app.join(".ui-manager.json").exists() && !app.join(".ui-manager").exists());
    assert_eq!(choose(&lock, home, &mut previous).unwrap()["ready"], true);
    let deep = temp.join("deep");
    vue(&deep.join("one/two/three/four"));
    let cap = choose(&deep, home, &mut previous).unwrap();
    assert_eq!(cap["truncated"], true);
    assert_eq!(cap["items"], json!([]));
    assert_eq!(previous.as_ref().unwrap().root, local(&lock).unwrap());
    assert_eq!(choose(&lock, home, &mut previous).unwrap()["ready"], true);
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn no_renderer_paths_or_excluded_trees() {
        for name in [
            "node_modules",
            ".git",
            ".env",
            ".cache",
            "DIST",
            "vendor",
            "target",
            "logs",
            "secrets",
        ] {
            assert!(excluded(name))
        }
        for name in [
            "desktop",
            "documents",
            "windows",
            "users",
            "appdata",
            "repo",
        ] {
            assert!(!excluded(name), "{name}")
        }
        assert!(serde_json::from_value::<Pick>(json!({"id":"any","path":"other"})).is_err());
        assert!(serde_json::from_value::<Pick>(json!({"folder":"repo"})).is_err());
    }

    #[cfg(windows)]
    fn write_vue_project(path: &Path) {
        fs::create_dir_all(path.join("src/views")).unwrap();
        fs::write(
            path.join("src/views/Home.vue"),
            "<template><main>Home</main></template>",
        )
        .unwrap();
        fs::write(
            path.join("package.json"),
            r#"{"dependencies":{"vue":"^3.5.0"}}"#,
        )
        .unwrap();
    }

    #[cfg(windows)]
    fn copy_managed_desktop(path: &Path) {
        let source = Path::new(env!("CARGO_MANIFEST_DIR")).join("..");
        fs::create_dir_all(path.join(".ui-manager")).unwrap();
        fs::copy(
            source.join(".ui-manager.json"),
            path.join(".ui-manager.json"),
        )
        .unwrap();
        let lock = path.join(".ui-manager/lock.json");
        fs::copy(source.join(".ui-manager/lock.json"), lock).unwrap();
    }

    #[cfg(windows)]
    #[test]
    fn monorepo_managed_desktop_is_found_before_example() {
        let temp = tempfile::tempdir().unwrap();
        let home = temp.path().join("home-data");
        fs::create_dir_all(&home).unwrap();
        let root = temp.path().join("repo");
        let desktop = root.join("apps/desktop");
        copy_managed_desktop(&desktop);
        let example = root.join("packages/target-vue3/example");
        write_vue_project(&example);
        let mut selected = None;
        let profile = temp.path().join("profile");
        let report = choose_at(&root, &home, &mut selected, Some(&profile)).unwrap();
        let rows = report["items"].as_array().unwrap();
        assert_eq!(rows.len(), 2, "{report}");
        assert_eq!(rows[0]["folder"], "apps/desktop");
        assert_eq!(rows[0]["kind"], "managed");
        assert_eq!(rows[1]["folder"], "packages/target-vue3/example");
        assert!(selected.is_none());
    }

    #[cfg(windows)]
    #[test]
    fn protected_roots_with_projects_are_blocked_before_adopt() {
        let temp = tempfile::tempdir().unwrap();
        let home = temp.path().join("home-data");
        fs::create_dir_all(&home).unwrap();
        let profile = temp.path().join("profile");
        let mut selected = None;
        for root in [profile.join("Desktop"), temp.path().join("node_modules")] {
            copy_managed_desktop(&root);
            let report = choose_at(&root, &home, &mut selected, Some(&profile)).unwrap();
            assert_eq!(report["reason"], "blocked", "{report}");
            assert_eq!(report["items"], json!([]));
            assert!(selected.is_none());
        }
        let unnormalized = profile.join("Desktop").join("..");
        let report = choose_at(
            &profile.join("Desktop"),
            &home,
            &mut selected,
            Some(&unnormalized),
        )
        .unwrap();
        assert_eq!(report["reason"], "blocked", "{report}");
        assert!(selected.is_none());
    }
}

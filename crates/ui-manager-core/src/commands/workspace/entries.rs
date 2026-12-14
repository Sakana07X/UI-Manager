//! Bounded, data-only discovery. Paths from import text must resolve to
//! already inventoried local Vue files; no module resolution or execution.
use super::*;
use regex::Regex;
use std::sync::LazyLock;

const MAX_FILES: usize = 500;
const MAX_ITEMS: usize = 4096;
const MAX_FOLDERS: usize = 192;
const MAX_LEVEL: usize = 9;
const TEXT: u64 = 128 * 1024;
fn limit() -> CommandError {
    CommandError::new(
        "ENTRY_LIMIT",
        "Vue discovery limit reached; choose a smaller app folder",
    )
}
fn unsupported() -> CommandError {
    CommandError::new(
        "UNSUPPORTED_ENTRY",
        "Use static Vue entry names or a reviewed project brief",
    )
}
pub(crate) fn blocked(name: &str) -> bool {
    let part = name.to_ascii_lowercase();
    let stem = part.split('.').next().unwrap_or("");
    name.starts_with(['.', '$'])
        || name.is_empty()
        || name.ends_with([' ', '.'])
        || matches!(stem, "con" | "prn" | "aux" | "nul")
        || (stem.len() == 4
            && (stem.starts_with("com") || stem.starts_with("lpt"))
            && matches!(stem.as_bytes()[3], b'1'..=b'9'))
        || matches!(
            part.as_str(),
            "node_modules"
                | "vendor"
                | "dist"
                | "build"
                | "target"
                | "out"
                | "coverage"
                | "__pycache__"
                | "__tests__"
                | "cache"
                | "tmp"
                | "temp"
                | "secrets"
                | "secret"
                | "private"
                | "credentials"
                | "keys"
                | "certs"
                | "backup"
                | "backups"
                | "logs"
                | "profiles"
                | "storage"
                | "artifacts"
                | "data-cache"
                | "ui-gen"
        )
}

pub(crate) fn vue_view(path: &str) -> bool {
    if !path.ends_with(".vue")
        || path.contains("..")
        || !path
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"._-/".contains(&c))
    {
        return false;
    }
    let (dirs, file) = path.rsplit_once('/').unwrap_or(("", path));
    if file.starts_with(['.', '$']) || blocked_device(file) {
        return false;
    }
    if path.starts_with("src/") {
        return !dirs.split('/').any(blocked);
    }
    if matches!(path, "App.vue" | "app.vue" | "app/App.vue" | "app/app.vue") {
        return true;
    }
    let Some(page) = path
        .strip_prefix("app/pages/")
        .or_else(|| path.strip_prefix("pages/"))
    else {
        return false;
    };
    let Some(stem) = page.strip_suffix(".vue") else {
        return false;
    };
    let parts = stem.split('/').collect::<Vec<_>>();
    parts.len() <= 5
        && parts.iter().all(|s| !s.is_empty() && !s.contains('.'))
        && !parts[..parts.len() - 1]
            .iter()
            .any(|s| blocked(s) || s.eq_ignore_ascii_case("components"))
}
fn blocked_device(file: &str) -> bool {
    let stem = file.split('.').next().unwrap_or("").to_ascii_lowercase();
    matches!(stem.as_str(), "con" | "prn" | "aux" | "nul")
        || (stem.len() == 4
            && (stem.starts_with("com") || stem.starts_with("lpt"))
            && matches!(stem.as_bytes()[3], b'1'..=b'9'))
}
pub(super) fn framework(pkg: &Value) -> Result<&'static str> {
    static VERSION: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"^[~^]?([34])(?:\.(?:[0-9]+|x|\*)){0,2}(?:-[a-zA-Z0-9.-]+)?$").unwrap()
    });
    let mut found = None;
    let version = || {
        CommandError::new(
            "VUE_VERSION",
            "Expected explicit Vue 3 or Nuxt 3/4 dependencies",
        )
    };
    for section in ["dependencies", "devDependencies"] {
        for name in ["vue", "nuxt"] {
            let Some(value) = pkg[section].get(name) else {
                continue;
            };
            let major = VERSION
                .captures(value.as_str().unwrap_or_default())
                .ok_or_else(version)?;
            if name == "vue" && &major[1] != "3" {
                return Err(version());
            }
            if name == "nuxt" {
                found = Some("nuxt")
            } else if found.is_none() {
                found = Some("vue3")
            }
        }
    }
    found.ok_or_else(version)
}
#[derive(Default)]
struct Inventory {
    names: BTreeSet<String>,
    scripts: BTreeSet<String>,
    markers: BTreeMap<String, String>,
    visited: usize,
    dirs: usize,
    invalid: BTreeSet<String>,
}
pub(super) fn script_path(path: &str) -> bool {
    matches!(
        path,
        "index.html"
            | "src/main.ts"
            | "src/main.js"
            | "src/main.mts"
            | "src/main.tsx"
            | "src/entry.ts"
            | "src/entry.js"
            | "main.ts"
            | "main.js"
            | "src/router/index.ts"
            | "src/router/index.js"
            | "src/router.ts"
            | "src/router.js"
            | "src/routes.ts"
            | "src/routes.js"
    )
}
fn page_folder(path: &str) -> bool {
    ["src/views/", "src/pages/", "pages/", "app/pages/"]
        .iter()
        .any(|s| path.starts_with(s))
}
fn component(path: &str) -> bool {
    path.split('/').any(|p| {
        matches!(
            p.to_ascii_lowercase().as_str(),
            "components"
                | "component"
                | "widgets"
                | "layouts"
                | "composables"
                | "test"
                | "tests"
                | "stories"
                | "__mocks__"
        )
    })
}
fn vue_root(path: &str) -> bool {
    matches!(
        path,
        "src/App.vue" | "src/app.vue" | "app/App.vue" | "app/app.vue" | "App.vue" | "app.vue"
    )
}

/// Only literal, ASCII path-like strings can be evidence. Keep their quote
/// boundaries; discard all other string content before matching JS syntax.
/// Ambiguous slash tokens, interpolation, escapes outside strings and broken
/// literals invalidate this hint source rather than guessing at JS grammar.
fn script_evidence(source: &str) -> Option<String> {
    if source.contains(['\u{2028}', '\u{2029}']) {
        return None;
    }
    let bytes = source.as_bytes();
    let mut i = 0;
    let mut out = String::with_capacity(bytes.len());
    while let Some(&byte) = bytes.get(i) {
        match byte {
            b'/' if bytes.get(i + 1) == Some(&b'/') => {
                i += 2;
                while i < bytes.len() && !matches!(bytes[i], b'\n' | b'\r') {
                    i += 1
                }
                out.push(' ');
            }
            b'/' if bytes.get(i + 1) == Some(&b'*') => {
                i += 2;
                out.push(' ');
                while bytes.get(i..i + 2)? != b"*/" {
                    if matches!(bytes[i], b'\r' | b'\n') {
                        out.push('\n')
                    }
                    i += 1;
                }
                i += 2;
            }
            b'\'' | b'"' | b'`' => {
                i += 1;
                let start = i;
                let mut literal = byte != b'`';
                loop {
                    let ch = *bytes.get(i)?;
                    if ch == byte {
                        break;
                    }
                    if byte == b'`' && ch == b'$' && bytes.get(i + 1) == Some(&b'{') {
                        return None;
                    }
                    if byte != b'`' && matches!(ch, b'\n' | b'\r') {
                        return None;
                    }
                    if !ch.is_ascii_alphanumeric() && !b"./_@-".contains(&ch) {
                        literal = false
                    }
                    if ch == b'\\' {
                        i += 1;
                    }
                    i += 1;
                }
                out.push('\'');
                if literal {
                    out.push_str(source.get(start..i)?)
                }
                out.push('\'');
                i += 1;
            }
            b'/' | b'\\' => return None,
            _ => {
                out.push(if byte.is_ascii() { byte as char } else { '~' });
                i += 1;
            }
        }
    }
    Some(out)
}

impl Inventory {
    fn walk(&mut self, root: &Path, dir: &str, depth: usize) -> Result<()> {
        if depth > MAX_LEVEL || self.dirs >= MAX_FOLDERS {
            return Err(limit());
        }
        self.dirs += 1;
        let folder = if dir.is_empty() {
            root.to_owned()
        } else {
            under(root, dir)?
        };
        for item in fs::read_dir(folder)? {
            self.visited += 1;
            if self.visited > MAX_ITEMS {
                return Err(limit());
            }
            let item = item?;
            let Some(name) = item.file_name().to_str().map(str::to_owned) else {
                continue;
            };
            if blocked(&name) {
                continue;
            }
            let path = if dir.is_empty() {
                name.clone()
            } else {
                format!("{dir}/{name}")
            };
            let descend = match dir {
                "" => matches!(name.as_str(), "src" | "pages" | "app"),
                "app" => name == "pages",
                _ => true,
            };
            let is_script = script_path(&path);

            let is_vue = name.ends_with(".vue")
                && (dir.starts_with("src") || page_folder(&path) || vue_root(&path));
            if !descend && !is_script && !is_vue {
                continue;
            }
            let meta = fs::symlink_metadata(item.path())?;
            if crate::storage::linked(&meta) {
                return Err(CommandError::new(
                    "ENTRY_BLOCKED",
                    "Linked source paths are not supported",
                ));
            }
            #[cfg(windows)]
            {
                use std::os::windows::fs::MetadataExt;
                if meta.file_attributes() & (0x2 | 0x4) != 0 {
                    continue;
                }
            }
            if meta.is_dir() && descend {
                if !dir.starts_with("src") && name.eq_ignore_ascii_case("components") {
                    continue;
                }
                self.walk(root, &path, depth + 1)?;
            } else if meta.is_file() && is_vue {
                if !vue_view(&path) {
                    if page_folder(&path) {
                        self.invalid.insert(path);
                    }
                    continue;
                }
                if self.names.len() >= MAX_FILES {
                    return Err(limit());
                }
                self.names.insert(path);
            } else if meta.is_file() && is_script {
                self.scripts.insert(path);
            }
        }
        Ok(())
    }
    fn script(&mut self, root: &Path, name: &str) -> Result<String> {
        if !self.scripts.contains(name) {
            return Ok(String::new());
        }
        let raw = bounded(root, name, TEXT)?;
        self.markers.insert(name.into(), sha(&raw));
        Ok(String::from_utf8(raw).unwrap_or_default())
    }
    fn resolve(&self, base: &str, href: &str) -> Option<String> {
        // No package resolution, URL syntax, network paths or filesystem probing.
        let path = if let Some(p) = href.strip_prefix("@/") {
            format!("src/{p}")
        } else if let Some(p) = href.strip_prefix("/src/") {
            format!("src/{p}")
        } else if let Some(p) = href.strip_prefix("./") {
            let dir = base.rsplit_once('/').map_or("", |(d, _)| d);
            if dir.is_empty() {
                p.to_owned()
            } else {
                format!("{dir}/{p}")
            }
        } else if base.starts_with("src/router/") && href.starts_with("../") {
            format!("src/{}", &href[3..])
        } else {
            return None;
        };
        (vue_view(&path) && self.names.contains(&path) && !component(&path)).then_some(path)
    }
    fn hints(&mut self, root: &Path) -> Result<(&'static str, Vec<String>)> {
        static ROUTE: LazyLock<Regex> = LazyLock::new(|| {
            Regex::new(r#"(?m)^[ \t]*(?:\{[ \t]*)?(?:path\s*:\s*['"]/[a-zA-Z0-9/_-]*['"]\s*,\s*)?component\s*:\s*\(\s*\)\s*=>\s*import\(\s*['"]([^'"\s]+\.vue)['"]\s*\)"#).unwrap()
        });
        static MODULE: LazyLock<Regex> = LazyLock::new(|| {
            Regex::new(r#"(?is)<script\b([^<>]{0,500})>.*?</script\s*>"#).unwrap()
        });
        static SRC: LazyLock<Regex> =
            LazyLock::new(|| Regex::new(r#"(?:^|\s)src\s*=\s*['"]([^'"\s]+)['"]"#).unwrap());
        static TYPE: LazyLock<Regex> =
            LazyLock::new(|| Regex::new(r#"(?:^|\s)type\s*=\s*['"]module['"]"#).unwrap());
        static IMPORT: LazyLock<Regex> = LazyLock::new(|| {
            Regex::new(r#"(?m)^[ \t]*import\s+([A-Za-z_$][A-Za-z0-9_$]*)\s+from\s*['"]([^'"\s]+\.vue)['"]"#).unwrap()
        });
        static CREATED: LazyLock<Regex> = LazyLock::new(|| {
            Regex::new(r"(?m)^[ \t]*(?:(?:const|let)\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*=\s*)?createApp\(\s*([A-Za-z_$][A-Za-z0-9_$]*)\s*\)(\s*(?:\.use\(\s*[\w$]+\s*\)\s*)*\.mount\s*\()?" ).unwrap()
        });
        static MOUNTED: LazyLock<Regex> = LazyLock::new(|| {
            Regex::new(r"(?m)^[ \t]*([A-Za-z_$][A-Za-z0-9_$]*)\s*\.mount\s*\(").unwrap()
        });
        let mut routes = BTreeSet::new();
        let mut entry = BTreeSet::new();
        let html = self.script(root, "index.html")?;
        let html = regex::Regex::new("(?s)<!--.*?(?:-->|$)")
            .unwrap()
            .replace_all(&html, " ");
        let starts: BTreeSet<_> = MODULE
            .captures_iter(&html)
            .filter_map(|m| {
                if !TYPE.is_match(&m[1]) {
                    return None;
                }
                let src = SRC.captures(&m[1])?;
                Some(
                    src[1]
                        .strip_prefix("./")
                        .or_else(|| src[1].strip_prefix('/'))
                        .unwrap_or(&src[1])
                        .to_owned(),
                )
            })
            .collect();
        for path in self.scripts.clone() {
            if path == "index.html" {
                continue;
            }
            let Some(script) = script_evidence(&self.script(root, &path)?) else {
                continue;
            };
            if script.contains("from 'vue-router'")
                || path.contains("router")
                || path.contains("routes")
            {
                for cap in ROUTE.captures_iter(&script) {
                    if let Some(view) = self.resolve(&path, &cap[1]) {
                        routes.insert(view);
                    }
                }
            }
            if starts.contains(&path) {
                let mounts: BTreeMap<_, _> = MOUNTED
                    .captures_iter(&script)
                    .filter_map(|c| c.get(1).map(|m| (m.as_str(), m.start())))
                    .collect();
                let roots: BTreeSet<_> = CREATED
                    .captures_iter(&script)
                    .filter_map(|c| {
                        let root = c.get(2)?;
                        let linked = c.get(1).is_some_and(|app| {
                            mounts
                                .get(app.as_str())
                                .is_some_and(|end| *end > root.end())
                        });
                        (c.get(3).is_some() || linked).then_some(root.as_str())
                    })
                    .collect();
                for cap in IMPORT.captures_iter(&script) {
                    if roots.contains(&cap[1])
                        && let Some(view) = self.resolve(&path, &cap[2])
                    {
                        entry.insert(view);
                    }
                }
            }
        }
        if !routes.is_empty() {
            Ok(("router", routes.into_iter().collect()))
        } else if entry.len() == 1 {
            Ok(("vite", entry.into_iter().collect()))
        } else {
            Ok(("views", vec![]))
        }
    }
}

pub(super) fn directory_fingerprint(root: &Path) -> Result<String> {
    let mut inventory = Inventory::default();
    inventory.walk(root, "", 0)?;
    Ok(sha(json!([
        inventory.names,
        inventory.invalid,
        inventory.scripts
    ])
    .to_string()))
}

pub(super) struct Scan {
    pub framework: &'static str,
    pub basis: &'static str,
    pub files: Vec<String>,
    pub views: Vec<String>,
    pub digest: String,
    pub skipped: usize,
}

pub(super) fn probe(root: &Path, package: &Value) -> Result<Scan> {
    let framework = framework(package)?;
    let mut inventory = Inventory::default();
    inventory.walk(root, "", 0)?;

    let (hint, derived) = inventory.hints(root)?;
    let names = &inventory.names;
    let mut views: Vec<String> = names
        .iter()
        .filter(|file| page_folder(file) && !component(file))
        .cloned()
        .collect();
    let mut basis = "pages";
    if views.is_empty() && !inventory.invalid.is_empty() {
        return Err(unsupported());
    }
    if views.is_empty() {
        if !derived.is_empty() {
            views = derived;
            basis = hint
        } else {
            let preferred = if framework == "nuxt" {
                [
                    "app/app.vue",
                    "app/App.vue",
                    "app.vue",
                    "App.vue",
                    "src/App.vue",
                    "src/app.vue",
                ]
            } else {
                [
                    "src/App.vue",
                    "src/app.vue",
                    "App.vue",
                    "app.vue",
                    "app/App.vue",
                    "app/app.vue",
                ]
            };
            if let Some(file) = preferred.iter().find(|p| names.contains(**p)) {
                views.push((*file).into());
                basis = "app"
            } else {
                basis = "manual";
                for path in names
                    .iter()
                    .filter(|n| n.starts_with("src/") && !component(n))
                {
                    let stem = path.trim_end_matches(".vue");
                    if stem.ends_with("Page")
                        || stem.ends_with("View")
                        || path.starts_with("src/screens/")
                        || path.contains("/views/")
                        || path.contains("/pages/")
                    {
                        views.push(path.clone())
                    }
                }
            }
        }
    }
    if views.is_empty() {
        let (code, message) = if !names.is_empty() && names.iter().all(|n| component(n)) {
            ("COMPONENTS_ONLY", "No page outside component folders")
        } else if !inventory.scripts.is_empty() || !names.is_empty() {
            ("UNSUPPORTED_ENTRY", "No supported static page entry")
        } else {
            ("NO_VIEWS", "No Vue application pages found")
        };
        return Err(CommandError::new(code, message));
    }
    if views.len() > 100 {
        return Err(limit());
    }
    let mut files: Vec<String> = names
        .iter()
        .filter(|n| n.starts_with("src/") || views.contains(n))
        .cloned()
        .collect();
    files.sort();
    // Revalidate the file set and the exact candidate contents, not just the
    // package manifest. At most 8 MiB of candidate data per completed probe.
    let mut budget = 8u64 * 1024 * 1024;
    for file in &views {
        let contents = bounded(root, file, budget.min(4 * 1024 * 1024))?;
        if contents.iter().all(|b| b.is_ascii_whitespace()) {
            return Err(unsupported());
        }
        budget -= contents.len() as u64;
        inventory.markers.insert(file.clone(), sha(&contents));
    }
    let digest = sha(json!([
        root,
        package,
        framework,
        basis,
        views,
        names,
        inventory.markers,
        inventory.invalid
    ])
    .to_string());
    Ok(Scan {
        framework,
        basis,
        files,
        views,
        digest,
        skipped: inventory.invalid.len(),
    })
}

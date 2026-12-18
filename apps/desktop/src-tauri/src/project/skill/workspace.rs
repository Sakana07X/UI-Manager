use super::*;
fn name(path: &Path) -> Result<&str> {
    path.file_name().and_then(|s| s.to_str()).ok_or(WORKSPACE)
}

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

fn single_application(parent: &Path, app: &Path, client: &str) -> Result<()> {
    if exists(&parent.join(".ui-manager.json"))?
        || (client == "dsh" && exists(&parent.join(".agents/skills/ui-manager"))?)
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

pub(super) fn reject_home(key: [u32; 3]) -> Result<()> {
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

pub(super) struct Placement<'a> {
    pub root: &'a Path,
    pub chain: Chain,
    pub scope: Value,
    pub child: Option<String>,
}
pub(super) struct Chain {
    pub keys: Vec<[u32; 3]>,
    pins: Vec<fs::File>,
}
pub(crate) fn repository(app: &Path) -> Option<String> {
    for root in app.ancestors().take(5) {
        if exists(&root.join(".git")).ok()? && !boundary::protected(root).ok()? {
            return Some(name(root).ok()?.to_owned());
        }
    }
    None
}
pub(crate) fn relative<'a>(app: &'a Path, root: &Path) -> Result<Vec<&'a str>> {
    let path = app.strip_prefix(root).map_err(|_| WORKSPACE)?;
    if path.components().count() > 4 {
        return Err(WORKSPACE);
    }
    path.iter()
        .map(|part| child_name(Path::new(part)))
        .collect()
}
fn pin_chain(root: &Path, parts: &[&str], client: &str) -> Result<Chain> {
    let mut chain = Chain {
        pins: vec![pin(root)?],
        keys: vec![directory_key(root)?],
    };
    let mut at = root.to_owned();
    for part in parts {
        let next = at.join(part);
        chain.pins.push(pin(&next)?);
        chain.keys.push(directory_key(&next)?);
        single_application(&at, &next, client)?;
        at = next;
    }
    Ok(chain)
}
impl Project {
    pub(super) fn placement(&self, client: &str) -> Result<Placement<'_>> {
        let (root, key) = self
            .skill_workspace
            .as_ref()
            .map_or((&self.root, self.key), |(root, key)| (root, *key));
        let parts = relative(&self.root, root)?;
        if local(root)? != *root || directory_key(root)? != key {
            return Err(CHANGED);
        }
        if boundary::protected(root)? {
            return Err(CONFLICT);
        }
        separate(root, &self.home).map_err(|_| WORKSPACE)?;
        separate(root, &local(&base()?)?).map_err(|_| WORKSPACE)?;
        reject_home(key)?;
        let chain = pin_chain(root, &parts, client)?;
        if chain.keys.first() != Some(&key) || chain.keys.last() != Some(&self.key) {
            return Err(CHANGED);
        }
        let child = (!parts.is_empty()).then(|| parts.join("/"));
        let kind = if child.is_some() { "parent" } else { "app" };
        let git = if exists(&root.join(".git"))? {
            kind
        } else {
            "unknown"
        };
        let relative = child
            .as_ref()
            .map_or_else(|| ".".to_owned(), |p| format!("./{p}"));
        let scope = json!({"kind":kind,"workspaceName":name(root)?,"appName":name(&self.root)?,
             "appRelative":relative,"gitRoot":git,"appGit":exists(&self.root.join(".git"))?});
        Ok(Placement {
            root,
            chain,
            child,
            scope,
        })
    }
}

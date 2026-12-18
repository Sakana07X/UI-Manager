//! Directory-name exclusions that apply at any depth, plus the separate
//! path-position checks for operating-system and user-profile folders.
use std::path::{Component, Path};

pub(super) fn excluded(name: &str) -> bool {
    name.starts_with('.')
        || name.starts_with('$')
        || name.len() > 100
        || name
            .chars()
            .any(|c| c.is_control() || matches!(c,'\u{202a}'..='\u{202e}'|'\u{2066}'..='\u{2069}'))
        || matches!(
            name.to_ascii_lowercase().as_str(),
            "node_modules"
                | "vendor"
                | "target"
                | "dist"
                | "build"
                | "out"
                | "coverage"
                | "artifacts"
                | "cache"
                | "tmp"
                | "temp"
                | "src"
                | "public"
                | "assets"
                | "storage"
                | "data"
                | "logs"
                | "log"
                | "backup"
                | "backups"
                | "archive"
                | "secrets"
                | "private"
                | "credentials"
                | "keys"
                | "certs"
                | "profiles"
                | "__pycache__"
        )
}

fn verbatim_prefix(prefix: &str) -> String {
    if let Some(rest) = prefix.strip_prefix(r"\\?\unc\") {
        return format!(r"\\{rest}");
    }
    prefix.strip_prefix(r"\\?\").unwrap_or(prefix).to_owned()
}

fn normalized_part(part: Component) -> String {
    match part {
        Component::RootDir => r"\".to_owned(),
        _ => verbatim_prefix(&part.as_os_str().to_string_lossy().to_ascii_lowercase()),
    }
}

fn normalized_parts(path: &Path) -> Vec<String> {
    path.components().map(normalized_part).collect()
}

fn system_boundary(parts: &[String]) -> bool {
    if parts.len() < 3 || parts[1] != r"\" {
        return false;
    }
    if matches!(
        parts[2].as_str(),
        "windows" | "program files" | "program files (x86)" | "programdata"
    ) {
        return true;
    }
    parts.len() == 3 && parts[2] == "users"
}

fn protected_profile_descendant(parts: &[String], profile: &[String]) -> bool {
    !profile.is_empty()
        && parts.len() > profile.len()
        && parts.starts_with(profile)
        && matches!(
            parts[profile.len()].as_str(),
            "desktop" | "documents" | "downloads" | "pictures" | "videos" | "music" | "appdata"
        )
}

pub(super) fn is_os_or_profile_boundary(path: &Path, profile: Option<&Path>) -> bool {
    let parts = normalized_parts(path);
    if system_boundary(&parts) {
        return true;
    }
    let Some(profile) = profile else {
        return false;
    };
    let profile = normalized_parts(profile);
    parts == profile || protected_profile_descendant(&parts, &profile)
}

pub(super) fn protected(path: &Path) -> super::Result<bool> {
    let profile = std::env::var_os("USERPROFILE")
        .map(|p| super::local(Path::new(&p)))
        .transpose()?;
    Ok(is_os_or_profile_boundary(path, profile.as_deref()))
}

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

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    #[test]
    fn generic_names_are_excluded_at_any_depth() {
        for name in [
            "node_modules",
            ".git",
            ".env",
            "$RECYCLE.BIN",
            "DIST",
            "vendor",
            "target",
            "logs",
            "secrets",
            "__pycache__",
        ] {
            assert!(excluded(name), "{name}");
        }
        assert!(excluded(&"x".repeat(101)));
        assert!(excluded("bad\u{202e}name"));
        assert!(excluded("bad\u{0001}name"));
    }

    #[test]
    fn profile_names_alone_are_not_generic_exclusions() {
        for name in [
            "desktop",
            "documents",
            "downloads",
            "pictures",
            "videos",
            "music",
            "appdata",
            "users",
            "windows",
            "program files",
            "program files (x86)",
            "programdata",
            "repo",
        ] {
            assert!(!excluded(name), "{name}");
        }
    }

    #[cfg(windows)]
    #[test]
    fn profile_boundary_needs_the_exact_profile_position() {
        let profile = PathBuf::from(r"C:\").join("Users").join("alice");
        let profile = profile.as_path();
        for name in [
            "Desktop",
            "documents",
            "Downloads",
            "Pictures",
            "Videos",
            "Music",
            "AppData",
        ] {
            assert!(
                is_os_or_profile_boundary(&profile.join(name), Some(profile)),
                "{name}"
            );
        }
        assert!(is_os_or_profile_boundary(profile, Some(profile)));
        assert!(is_os_or_profile_boundary(
            &profile.join("DESKTOP"),
            Some(profile)
        ));
        assert!(!is_os_or_profile_boundary(
            &profile.join("repo").join("apps").join("desktop"),
            Some(profile)
        ));
        assert!(!is_os_or_profile_boundary(
            &profile.join("repo").join("packages").join("documents"),
            Some(profile)
        ));
        assert!(!is_os_or_profile_boundary(&profile.join("Desktop"), None));
        let elsewhere = PathBuf::from(r"C:\work\repo\apps\desktop");
        assert!(!is_os_or_profile_boundary(&elsewhere, Some(profile)));
    }

    #[cfg(windows)]
    #[test]
    fn system_boundary_needs_a_drive_root_parent() {
        let profile = PathBuf::from(r"C:\").join("Users").join("alice");
        let profile = profile.as_path();
        for path in [
            r"C:\Windows",
            r"C:\Program Files",
            r"C:\Program Files (x86)",
            r"C:\ProgramData",
        ] {
            assert!(
                is_os_or_profile_boundary(Path::new(path), Some(profile)),
                "{path}"
            );
        }
        assert!(is_os_or_profile_boundary(
            &Path::new(r"C:\").join("Users"),
            Some(profile)
        ));
        for path in [
            r"C:\repo\windows",
            r"C:\repo\users",
            r"C:\repo\Program Files",
        ] {
            assert!(
                !is_os_or_profile_boundary(Path::new(path), Some(profile)),
                "{path}"
            );
        }
        assert!(!is_os_or_profile_boundary(
            &profile.join("repo").join("windows"),
            Some(profile)
        ));
    }

    #[cfg(windows)]
    #[test]
    fn protected_descendants_are_blocked_at_any_depth() {
        let profile = PathBuf::from(r"C:\").join("Users").join("alice");
        let profile = profile.as_path();
        for path in [
            r"C:\Windows\System32",
            r"C:\Program Files\Foo",
            r"C:\ProgramData\Foo\Bar",
        ] {
            assert!(
                is_os_or_profile_boundary(Path::new(path), Some(profile)),
                "{path}"
            );
        }
        assert!(is_os_or_profile_boundary(
            &profile.join(r"AppData\Local\Foo"),
            Some(profile)
        ));
        assert!(is_os_or_profile_boundary(
            &profile.join(r"Desktop\Sub"),
            Some(profile)
        ));
        assert!(!is_os_or_profile_boundary(
            &profile.join(r"Code\my-app"),
            Some(profile)
        ));
        assert!(!is_os_or_profile_boundary(
            &profile.join("Code"),
            Some(profile)
        ));
    }

    #[cfg(windows)]
    #[test]
    fn verbatim_prefixes_match_plain_drive_paths() {
        let profile = PathBuf::from(r"C:\").join("Users").join("alice");
        let profile = profile.as_path();
        let verbatim_root = Path::new(r"\\?\C:\");
        let verbatim_profile = verbatim_root.join("Users").join("alice");
        let verbatim_desktop = verbatim_profile.join(r"Desktop\Sub");
        let verbatim_code = verbatim_profile.join(r"Code\my-app");
        assert!(is_os_or_profile_boundary(
            &verbatim_root.join(r"Windows\System32"),
            Some(profile)
        ));
        assert!(is_os_or_profile_boundary(
            &profile.join(r"Desktop\Sub"),
            Some(&verbatim_profile)
        ));
        assert!(is_os_or_profile_boundary(&verbatim_desktop, Some(profile)));
        assert!(!is_os_or_profile_boundary(&verbatim_code, Some(profile)));
        assert!(!is_os_or_profile_boundary(
            Path::new(r"C:\repo\apps\desktop"),
            Some(&verbatim_profile)
        ));
    }
}

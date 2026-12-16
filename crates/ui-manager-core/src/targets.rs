//! Framework capabilities for callers selecting a slot compiler.
use serde::Serialize;

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum TargetStatus {
    Supported,
    Planned,
}

#[derive(Debug, Serialize)]
pub struct TargetCapability {
    pub id: &'static str,
    pub status: TargetStatus,
    pub supports_tokens: bool,
    pub supports_slots: bool,
    pub supports_icons: bool,
    pub file_extensions: &'static [&'static str],
}

const fn target(
    id: &'static str,
    status: TargetStatus,
    file_extensions: &'static [&'static str],
) -> TargetCapability {
    let supported = matches!(status, TargetStatus::Supported);
    TargetCapability {
        id,
        status,
        supports_tokens: true,
        supports_slots: supported,
        supports_icons: supported,
        file_extensions,
    }
}

pub fn all() -> &'static [TargetCapability] {
    use TargetStatus::*;
    static TARGETS: [TargetCapability; 4] = [
        target("vue3", Supported, &[".vue"]),
        target("html", Supported, &[".html"]),
        target("react", Planned, &[".jsx", ".tsx"]),
        target("svelte", Planned, &[".svelte"]),
    ];
    &TARGETS
}

pub fn find(id: &str) -> Option<&'static TargetCapability> {
    all().iter().find(|target| target.id == id)
}

#[derive(Debug, Serialize)]
pub struct TargetError {
    pub id: String,
    pub status: Option<TargetStatus>,
    pub message: String,
}

impl std::fmt::Display for TargetError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.message)
    }
}
impl std::error::Error for TargetError {}

pub fn ensure_supported(id: &str) -> Result<&'static TargetCapability, TargetError> {
    let entry = find(id);
    if let Some(target) = entry.filter(|t| t.status == TargetStatus::Supported) {
        return Ok(target);
    }
    let reason = if entry.is_some() {
        "CSS tokens and design knowledge are available across frameworks. The slot compiler is planned but not yet enabled."
    } else {
        "Unknown target."
    };
    let enabled = all()
        .iter()
        .filter(|t| t.status == TargetStatus::Supported)
        .map(|t| t.id)
        .collect::<Vec<_>>()
        .join(", ");
    Err(TargetError {
        id: id.into(),
        status: entry.map(|t| t.status),
        message: format!("{id}: {reason} Supported targets: {enabled}."),
    })
}

#[test]
fn capabilities_distinguish_planned_from_unknown() {
    assert_eq!(all().len(), 4);
    for id in ["vue3", "html"] {
        let t = ensure_supported(id).unwrap();
        assert!(t.supports_slots && t.supports_icons && t.supports_tokens);
        assert!(!t.file_extensions.is_empty());
    }
    for id in ["react", "svelte"] {
        let t = find(id).unwrap();
        assert!(t.supports_tokens && !t.supports_slots && !t.supports_icons);
        let err = ensure_supported(id).unwrap_err();
        assert_eq!(err.status, Some(TargetStatus::Planned));
        assert!(err.message.contains("vue3, html"));
    }
    assert!(ensure_supported("unknown").unwrap_err().status.is_none());
}

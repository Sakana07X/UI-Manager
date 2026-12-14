use crate::{registry, tokens};
use serde_json::Value;

#[derive(Debug, PartialEq)]
pub enum ResolvedPalette<'a> {
    System,
    BuiltIn(&'static Value),
    Custom(&'a Value),
}

impl<'a> ResolvedPalette<'a> {
    pub fn value(self) -> Option<&'a Value> {
        match self {
            Self::System => None,
            Self::BuiltIn(value) => Some(value),
            Self::Custom(value) => Some(value),
        }
    }
}

fn builtin(id: &str) -> Result<Option<ResolvedPalette<'static>>, String> {
    if id == "runtime-neutral" {
        return Ok(Some(ResolvedPalette::System));
    }
    Ok(tokens::runtime()?["colors"]["presets"]
        .get(id)
        .map(ResolvedPalette::BuiltIn))
}

pub fn is_builtin(id: &str) -> Result<bool, String> {
    Ok(builtin(id)?.is_some())
}

pub fn resolve<'a>(id: &str, assets: &'a [Value]) -> Result<ResolvedPalette<'a>, String> {
    if let Some(palette) = builtin(id)? {
        return Ok(palette);
    }
    registry::unique_asset(assets, "palette", id).map(ResolvedPalette::Custom)
}

#[test]
fn priority_and_ambiguity() {
    use serde_json::json;
    let mut assets = vec![
        json!({"kind":"palette","id":"runtime-neutral"}),
        json!({"kind":"palette","id":"workbench-slate"}),
        json!({"kind":"palette","id":"local"}),
    ];
    assert_eq!(
        resolve("runtime-neutral", &assets),
        Ok(ResolvedPalette::System)
    );
    assert!(matches!(
        resolve("workbench-slate", &assets),
        Ok(ResolvedPalette::BuiltIn(_))
    ));
    assert_eq!(
        resolve("local", &assets),
        Ok(ResolvedPalette::Custom(&assets[2]))
    );
    assert!(resolve("unknown", &assets).unwrap_err().contains("missing"));
    assets.push(assets[2].clone());
    assert!(resolve("local", &assets).unwrap_err().contains("ambiguous"));
}

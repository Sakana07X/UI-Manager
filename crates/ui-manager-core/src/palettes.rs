use crate::{registry, tokens};
use serde_json::Value;
mod synthesize;
#[cfg(test)]
mod tests;
pub use synthesize::{PaletteSeeds, oklch_scale, synthesize_palette};

fn names<'a>(mode: Option<&'a Value>, slots: &[&str]) -> Result<Vec<&'a str>, String> {
    let Some(mode) = mode else { return Ok(vec![]) };
    let mode = mode.as_object().ok_or("invalid extras mode")?;
    if mode.len() > 16 {
        return Err("too many extra colors".into());
    }
    for (key, value) in mode {
        registry::slug(&Value::from(key.as_str()))?;
        if key.len() > 32
            || slots.contains(&key.as_str())
            || key.starts_with("spring-")
            || matches!(
                key.as_str(),
                "font" | "mono" | "body" | "leading" | "heading" | "caption" | "gap"
            )
        {
            return Err("invalid extra color name".into());
        }
        crate::color::Oklch::parse(registry::text(value)?)?;
    }
    let mut keys: Vec<_> = mode.keys().map(String::as_str).collect();
    keys.sort();
    Ok(keys)
}

pub(crate) fn extra_names<'a>(
    extras: Option<&'a Value>,
    slots: &[&str],
) -> Result<Vec<&'a str>, String> {
    let Some(extras) = extras else {
        return Ok(vec![]);
    };
    let modes = extras.as_object().ok_or("invalid palette extras")?;
    if modes
        .keys()
        .any(|k| !matches!(k.as_str(), "light" | "dark"))
    {
        return Err("invalid extras theme".into());
    }
    let light = names(modes.get("light"), slots)?;
    if light != names(modes.get("dark"), slots)? {
        return Err("mismatched extra colors".into());
    }
    Ok(light)
}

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

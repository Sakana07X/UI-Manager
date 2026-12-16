//! A deterministic CSS target shared by standalone HTML previews and builds.
use crate::{
    color::validate_mode,
    registry::{slug, text},
};
use serde_json::Value;
use std::fmt::Write;

fn css_text(value: &Value) -> Result<&str, String> {
    let s = text(value)?;
    if !s
        .chars()
        .all(|c| c.is_alphanumeric() || " \"',.-()%".contains(c))
        || s.to_ascii_lowercase().replace(' ', "").contains("url(")
    {
        return Err("invalid font token".into());
    }
    Ok(s)
}
fn positive(value: &Value) -> Result<f64, String> {
    value
        .as_f64()
        .filter(|x| *x > 0. && *x < 1000.)
        .ok_or_else(|| "invalid typography metric".into())
}

pub fn spring(t: f64) -> f64 {
    let position = |x: f64| 1. - (1. + x) * (-x).exp();
    position(t.clamp(0., 1.) * 8.) / position(8.)
}

pub fn timing(
    asset: &Value,
    level: &str,
    size: &str,
    reduced: bool,
    leave: bool,
    index: u32,
) -> Result<(u64, u64), String> {
    let profile = &asset["levels"][level];
    let duration = asset["scales"][size]["durationMs"]
        .as_u64()
        .ok_or("unknown spring")?;
    if !profile.is_object() {
        return Err("unknown motion level".into());
    }
    if reduced || level == "none" || duration == 0 {
        return Ok((0, 0));
    }
    let duration = match (level, size) {
        ("expressive", "sm") => 180,
        ("expressive", "md") => 240,
        ("expressive", "lg") => 320,
        _ => duration,
    };
    let factor = if leave {
        profile["leaveFactor"].as_f64().unwrap_or(1.)
    } else {
        1.
    };
    let stagger = profile["staggerMs"].as_u64().unwrap_or(0);
    let delay = stagger
        .saturating_mul(u64::from(index))
        .min(profile["maxStaggerMs"].as_u64().unwrap_or(0))
        .min(300);
    Ok((((duration as f64 * factor).round() as u64).min(450), delay))
}

pub(crate) const ENGINE: &str = include_str!("../../../registry/core/shared/runtime/engine.json");
fn system_color(slot: &str) -> &'static str {
    match slot {
        "text-inverse" => "HighlightText",
        "brand" | "brand-hover" => "Highlight",
        s if s.starts_with("border-") => "ButtonBorder",
        s if s.starts_with("bg-") || s.ends_with("-subtle") => "Canvas",
        _ => "CanvasText",
    }
}

pub(crate) fn runtime() -> Result<&'static Value, String> {
    static DATA: std::sync::LazyLock<Result<Value, String>> =
        std::sync::LazyLock::new(|| serde_json::from_str(ENGINE).map_err(|e| e.to_string()));
    DATA.as_ref().map_err(Clone::clone)
}

fn springs(css: &mut String, motion: &Value, level: &str) -> Result<bool, String> {
    let mut active = false;
    for key in ["sm", "md", "lg"] {
        let (ms, _) = timing(motion, level, key, false, false, 0)?;
        active |= ms > 0;
        writeln!(css, "  --ui-spring-{key}: {ms}ms;").unwrap();
    }
    Ok(active)
}

fn settings(css: &mut String, project: &Value, engine: &Value) -> Result<(), String> {
    let ty = &engine["typography"];
    let scale = &ty["scales"][project["typographyScale"]
        .as_str()
        .unwrap_or("app-balanced")];
    let density = positive(&ty["density"][project["density"].as_str().unwrap_or("comfortable")])?;
    writeln!(
        css,
        "  --ui-font: {};\n  --ui-mono: {};",
        css_text(&ty["fonts"]["sans"])?,
        css_text(&ty["fonts"]["mono"])?
    )
    .unwrap();
    writeln!(
        css,
        "  --ui-body: {}rem;\n  --ui-leading: {};",
        positive(&scale["bodyPx"])? / 16.,
        positive(&scale["lineHeight"])?
    )
    .unwrap();
    writeln!(
        css,
        "  --ui-heading: {};\n  --ui-caption: {}rem;\n  --ui-gap: {density}rem;",
        css_text(&scale["heading"])?,
        positive(&scale["auxiliaryPx"])? / 16.
    )
    .unwrap();
    Ok(())
}

fn colors(css: &mut String, keys: &[&str], mode: Option<&Value>) -> Result<(), String> {
    for &name in keys {
        let value = match mode {
            Some(entries) => text(&entries[name])?,
            None => system_color(name),
        };
        writeln!(css, "  --ui-{name}: {value};").unwrap();
    }
    Ok(())
}

pub fn css(project: &Value, assets: &[Value]) -> Result<String, String> {
    render(project, assets, runtime()?)
}

fn render(project: &Value, assets: &[Value], engine: &Value) -> Result<String, String> {
    let level = text(&project["motionLevel"])?;
    let id = text(&project["palette"]["preset"])?;
    let palette = crate::palettes::resolve(id, assets)?.value();
    let spec = &engine["colors"];
    let mut keys = crate::registry::array(&spec["slots"])?
        .iter()
        .map(slug)
        .collect::<Result<Vec<_>, _>>()?;
    keys.sort();
    let extras = crate::palettes::extra_names(palette.and_then(|p| p.get("extras")), &keys)?;
    let mut css = String::new();
    let mut active = false;
    for (mode, selector) in [("light", ":root"), ("dark", ":root[data-theme=\"dark\"]")] {
        if let Some(item) = palette {
            validate_mode(&item["modes"][mode], spec, item["achromatic"] == true)?;
        }
        writeln!(css, "{selector} {{").unwrap();
        colors(&mut css, &keys, palette.map(|p| &p["modes"][mode]))?;
        colors(&mut css, &extras, palette.map(|p| &p["extras"][mode]))?;
        if mode == "light" {
            active = springs(&mut css, &engine["motion"], level)?;
            settings(&mut css, project, engine)?;
        }
        writeln!(css, "  color-scheme: {mode};\n}}").unwrap();
    }
    if palette.is_some() {
        css.push_str("@media (forced-colors: active) {\n:root, :root[data-theme=\"dark\"] {\n");
        colors(&mut css, &keys, None)?;
        colors(&mut css, &extras, None)?;
        css.push_str("}\n}\n");
    }
    if active {
        css.push_str("@media (prefers-reduced-motion: reduce) {\n:root {\n");
        springs(&mut css, &engine["motion"], "none")?;
        css.push_str("}\n}\n");
    }
    Ok(css)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn legacy_springs_keep_the_static_css_bytes() {
        let mut engine = runtime().unwrap().clone();
        engine["version"] = "0.3.0".into();
        for size in ["sm", "md", "lg"] {
            engine["motion"]["scales"][size]["durationMs"] = 0.into();
        }
        let mut project = crate::registry::orders();
        let expected = include_str!("../../../packages/target-vue3/example/src/ui-gen/tokens.css");
        for level in ["none", "subtle", "expressive"] {
            project["motionLevel"] = level.into();
            let output = render(&project, &[], &engine).unwrap();
            assert_eq!(output, expected.split_once('\n').unwrap().1);
        }
    }

    #[test]
    fn motion_level_is_required() {
        let mut project = crate::registry::orders();
        project.as_object_mut().unwrap().remove("motionLevel");
        assert!(css(&project, &[]).is_err());
        for level in [Value::Null, 1.into(), "unknown".into()] {
            project["motionLevel"] = level;
            assert!(css(&project, &[]).is_err());
        }
    }

    #[test]
    fn byte_equivalent_vue_tokens_and_motion_samples() {
        let assets = crate::registry::fixture();
        let project = crate::registry::orders();
        let expected = include_str!("../../../packages/target-vue3/example/src/ui-gen/tokens.css");
        assert_eq!(
            css(&project, &assets).unwrap(),
            expected.split_once('\n').unwrap().1
        );
        let engine: Value = serde_json::from_str(ENGINE).unwrap();
        for size in ["sm", "md", "lg"] {
            assert_eq!(
                timing(&engine["motion"], "none", size, false, false, 0).unwrap(),
                (0, 0)
            );
        }
        assert!(
            css(&project, &assets)
                .unwrap()
                .contains("--ui-bg-canvas: Canvas;")
        );
        let mut missing = project;
        missing["palette"]["preset"] = "unavailable".into();
        assert!(css(&missing, &assets).is_err());
    }

    #[test]
    fn workbench_matches_vue_and_passes_contrast_in_both_modes() {
        let project: Value =
            serde_json::from_str(include_str!("../../../apps/desktop/.ui-manager.json")).unwrap();
        assert_eq!(project["palette"]["preset"], "workbench-slate");
        let expected = include_str!("../../../apps/desktop/src/ui-gen/tokens.css");
        let output = css(&project, &[]).unwrap();
        assert_eq!(output, expected.split_once('\n').unwrap().1);
        let spec = &runtime().unwrap()["colors"];
        for mode in ["light", "dark"] {
            let entries = &spec["presets"]["workbench-slate"]["modes"][mode];
            validate_mode(entries, spec, false).unwrap();
            for key in crate::registry::array(&spec["slots"]).unwrap() {
                let name = text(key).unwrap();
                let hex = text(&entries[name]).unwrap();
                assert!(output.contains(&format!("--ui-{name}: {hex};")));
            }
            let mut invalid = entries.clone();
            invalid["border-default"] = entries["bg-canvas"].clone();
            assert!(validate_mode(&invalid, spec, false).is_err());
        }
    }

    #[test]
    fn custom_and_motion_match_vue_bytes() {
        use serde_json::json;
        let mut project: Value =
            serde_json::from_str(include_str!("../../../apps/desktop/.ui-manager.json")).unwrap();
        let expected = include_str!("../../../apps/desktop/src/ui-gen/tokens.css")
            .split_once('\n')
            .unwrap()
            .1;
        let (css_base, _) = expected.split_once("@media (prefers-reduced").unwrap();
        let baseline = [("sm", 140), ("md", 180), ("lg", 240)];
        let mut custom = runtime().unwrap()["colors"]["presets"]["workbench-slate"].clone();
        custom["id"] = json!("local");
        custom["kind"] = json!("palette");
        project["palette"]["preset"] = json!("local");
        for (level, times) in [
            ("none", [0, 0, 0]),
            ("subtle", [140, 180, 240]),
            ("expressive", [180, 240, 320]),
        ] {
            let mut want = css_base.to_owned();
            for ((key, base), duration) in baseline.into_iter().zip(times) {
                want = want.replace(
                    &format!("--ui-spring-{key}: {base}ms"),
                    &format!("--ui-spring-{key}: {duration}ms"),
                );
            }
            if level != "none" {
                want.push_str("@media (prefers-reduced-motion: reduce) {\n:root {\n  --ui-spring-sm: 0ms;\n  --ui-spring-md: 0ms;\n  --ui-spring-lg: 0ms;\n}\n}\n");
            }
            project["motionLevel"] = json!(level);
            assert_eq!(css(&project, std::slice::from_ref(&custom)).unwrap(), want);
        }
        custom["achromatic"] = json!(true);
        assert!(css(&project, &[custom.clone()]).is_err());
        custom["achromatic"] = json!(false);
        custom["modes"]["dark"]["text-primary"] = custom["modes"]["dark"]["bg-canvas"].clone();
        assert!(css(&project, &[custom]).is_err());
    }
}

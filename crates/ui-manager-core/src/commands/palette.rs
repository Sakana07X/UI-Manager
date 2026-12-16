//! Read-only color synthesis shared by the CLI, Studio preview and approved saves.
use super::*;
use crate::{PaletteSeeds, palettes};

const SEEDS: [&str; 5] = ["primary", "secondary", "cta", "background", "text"];

pub(super) fn cli(args: &Value) -> Result<Value> {
    if args["entry"] != "cli" || args.get("task").is_some() || args.get("lang").is_some() {
        return Err(invalid("Expected local palette options"));
    }
    let mut options = args.clone();
    if args.get("extras-json").is_some() {
        options["extras"] = serde_json::from_str(required(args, "extras-json")?)
            .map_err(|_| invalid("Invalid extras JSON"))?;
    }
    let mut seeds = json!({});
    for key in SEEDS {
        seeds[key] = args[key].clone();
    }
    preview(&options, &seeds)
}

pub(super) fn studio_preview(payload: &Value) -> Result<Value> {
    studio::only(payload, &["seeds", "id", "title", "extras"])?;
    if payload.to_string().len() > 128 * 1024 {
        return Err(invalid("Studio request too large"));
    }
    preview(payload, &payload["seeds"])
}

fn preview(options: &Value, seeds: &Value) -> Result<Value> {
    let palette = asset(options, seeds)?;
    let scale = palettes::oklch_scale(required(seeds, "primary")?).map_err(invalid)?;
    Ok(json!({"id":palette["id"],"palette":palette,"scale":scale,"wcagVerified":true}))
}

pub(super) fn asset(options: &Value, seeds: &Value) -> Result<Value> {
    studio::only(seeds, &SEEDS)?;
    let id = match options.get("id") {
        None => "local-synthesized",
        Some(value) => crate::registry::slug(value).map_err(invalid)?,
    };
    if !id
        .strip_prefix("local-")
        .is_some_and(|s| s.starts_with(|ch: char| ch.is_ascii_lowercase()))
    {
        return Err(invalid("Expected a local- palette id"));
    }
    let input = PaletteSeeds {
        primary: required(seeds, "primary")?.into(),
        secondary: Some(required(seeds, "secondary")?.into()),
        accent: Some(required(seeds, "cta")?.into()),
        surface: Some(required(seeds, "background")?.into()),
        foreground: Some(required(seeds, "text")?.into()),
        ..Default::default()
    };
    let mut palette = palettes::synthesize_palette(id, &input).map_err(invalid)?;
    customize(&mut palette, options)?;
    palette["tags"] = json!(["palette", "synthesized"]);
    Ok(palette)
}

fn customize(palette: &mut Value, options: &Value) -> Result<()> {
    if let Some(title) = options.get("title") {
        let title = title
            .as_str()
            .ok_or_else(|| invalid("Invalid palette title"))?;
        if title.trim().is_empty()
            || title.chars().count() > 80
            || title.chars().any(char::is_control)
        {
            return Err(invalid("Invalid palette title"));
        }
        palette["title"] = json!({"en":title,"zh":title});
    }
    if let Some(extras) = options.get("extras") {
        let spec = &crate::tokens::runtime().map_err(invalid)?["colors"]["slots"];
        let slots = array(spec)
            .iter()
            .map(crate::registry::slug)
            .collect::<std::result::Result<Vec<_>, _>>()
            .map_err(invalid)?;
        palettes::extra_names(Some(extras), &slots).map_err(invalid)?;
        palette["extras"] = extras.clone();
    }
    Ok(())
}

use super::*;
use crate::color::{Oklch, contrast, validate_mode};
use serde_json::json;

fn verify(seeds: &PaletteSeeds) -> Value {
    let palette = synthesize_palette("sample", seeds).unwrap();
    assert_eq!(palette, synthesize_palette("sample", seeds).unwrap());
    assert_eq!(palette["kind"], "palette");
    assert_eq!(palette["pack"], "local");
    assert_eq!(palette["targets"], json!(["vue3", "html"]));
    let spec = &tokens::runtime().unwrap()["colors"];
    for mode in ["light", "dark"] {
        let colors = &palette["modes"][mode];
        validate_mode(colors, spec, false).unwrap();
        assert_ne!(colors["brand"], colors["brand-hover"]);
        for bg in ["bg-canvas", "bg-surface", "bg-elevated", "bg-subtle"] {
            check_pairs(colors, bg);
        }
    }
    palette
}

fn check_pairs(colors: &Value, bg: &str) {
    for fg in [
        "text-primary",
        "text-secondary",
        "text-muted",
        "brand",
        "brand-hover",
        "success",
        "warning",
        "danger",
        "info",
    ] {
        let hex = |key: &str| colors[key].as_str().unwrap();
        assert!(contrast(hex(fg), hex(bg)).unwrap() >= 4.5, "{fg} on {bg}");
    }
}

#[test]
fn all_upstream_palettes_pass_in_both_modes() {
    let library: Value = serde_json::from_str(include_str!(
        "../../../../packages/design-knowledge/extended.json"
    ))
    .unwrap();
    let palettes = library["entries"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(|item| item.get("palette"));
    let mut count = 0;
    for palette in palettes {
        let seeds: PaletteSeeds = serde_json::from_value(palette["values"].clone()).unwrap();
        assert!(verify(&seeds).get("extras").is_none());
        count += 1;
    }
    assert_eq!(count, 25);
}

#[test]
fn extreme_seeds_and_even_perceptual_steps() {
    for hex in [
        "#FFEE00", "#09090B", "#FFFFFF", "#000000", "#FF00FF", "#00FFFF", "#0000FF",
    ] {
        verify(&PaletteSeeds {
            primary: hex.into(),
            ..Default::default()
        });
        let ramp = oklch_scale(hex).unwrap();
        assert_eq!(
            ramp.each_ref().map(|x| x.0),
            [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950]
        );
        let light = ramp.map(|(_, c)| Oklch::parse(&c).unwrap().lightness);
        assert!(light.windows(2).all(|p| (p[0] - p[1] - 0.08).abs() < 0.005));
    }
}

fn render(extras: Value) -> Result<String, String> {
    let mut project = registry::orders();
    project["palette"]["preset"] = json!("sample");
    let mut palette = tokens::runtime().unwrap()["colors"]["presets"]["workbench-slate"].clone();
    palette["id"] = json!("sample");
    palette["kind"] = json!("palette");
    palette["extras"] = extras;
    tokens::css(&project, &[palette])
}

#[test]
fn extensions_are_sorted_paired_and_forced() {
    let output = render(json!({
        "light":{"chart-1":"#abcdef","accent":"#FE1234"},
        "dark":{"accent":"#012345","chart-1":"#FEDCBA"}
    }))
    .unwrap();
    for (accent, chart) in [
        ("#FE1234", "#abcdef"),
        ("#012345", "#FEDCBA"),
        ("CanvasText", "CanvasText"),
    ] {
        assert!(output.contains(&format!(
            "  --ui-accent: {accent};\n  --ui-chart-1: {chart};\n"
        )));
    }
    let mut seeds = PaletteSeeds {
        primary: "#ff0000".into(),
        ..Default::default()
    };
    for i in 0..16 {
        seeds.extras.insert(format!("chart-{i}"), "#123456".into());
    }
    assert!(render(verify(&seeds)["extras"].clone()).is_ok());
    seeds.extras.insert("more".into(), "#123456".into());
    assert!(synthesize_palette("sample", &seeds).is_err());
    assert!(render(json!({"light":seeds.extras,"dark":seeds.extras})).is_err());
}

#[test]
fn invalid_seeds_and_ids_fail_closed() {
    let seeds = PaletteSeeds {
        primary: "#abcdef".into(),
        ..Default::default()
    };
    for id in ["../path", "workbench-slate", "runtime-neutral", "Bad", ""] {
        assert!(synthesize_palette(id, &seeds).is_err());
    }
    assert!(oklch_scale("#fff").is_err());
    for field in ["primary", "secondary", "accent", "surface", "foreground"] {
        let mut raw = json!({"primary":"#ff0000"});
        raw[field] = json!("#ffaa00;");
        assert!(synthesize_palette("sample", &serde_json::from_value(raw).unwrap()).is_err());
    }
}

#[test]
fn reserved_and_unpaired_extensions_fail_closed() {
    for name in [
        "brand",
        "bg-canvas",
        "spring-xl",
        "font",
        "mono",
        "body",
        "leading",
        "heading",
        "caption",
        "gap",
        "A",
        "a;",
        "0bad",
        "a_b",
        &"a".repeat(33),
    ] {
        let mode = json!({name:"#234567"});
        let raw = json!({"primary":"#FFEE00","extras":mode});
        assert!(synthesize_palette("sample", &serde_json::from_value(raw).unwrap()).is_err());
        assert!(render(json!({"light":mode,"dark":mode})).is_err());
    }
    let ok = json!({"accent":"#123456"});
    for extras in [
        json!(null),
        json!([]),
        json!({"light":ok}),
        json!({"light":ok,"dark":{"other":"#123456"}}),
        json!({"light":ok,"dark":{"accent":"#123456;}"}}),
        json!({"dark":null}),
        json!({"day":ok}),
    ] {
        assert!(render(extras).is_err());
    }
}

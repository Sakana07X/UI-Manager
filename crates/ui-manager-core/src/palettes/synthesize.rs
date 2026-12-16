//! Theme synthesis in OKLCH. Contrast is measured after gamut mapping and quantization.
use crate::{
    color::{Oklch, contrast, validate_mode},
    registry, tokens,
};
use serde::Deserialize;
use serde_json::{Value, json};
use std::collections::BTreeMap;

#[derive(Debug, Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PaletteSeeds {
    pub primary: String,
    pub secondary: Option<String>,
    pub accent: Option<String>,
    #[serde(alias = "background")]
    pub surface: Option<String>,
    pub foreground: Option<String>,
    #[serde(default)]
    pub extras: BTreeMap<String, String>,
}

pub fn oklch_scale(hex: &str) -> Result<[(u16, String); 11], String> {
    let seed = Oklch::parse(hex)?;
    let stops = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950];
    let mut ramp = stops.map(|step| (step, String::new()));
    for (i, (_, color)) in ramp.iter_mut().enumerate() {
        *color = Oklch {
            lightness: 0.97 - 0.08 * i as f64,
            ..seed
        }
        .hex()?;
    }
    Ok(ramp)
}

struct Theme {
    dark: bool,
    surface: Oklch,
    ink: Oklch,
    primary: Oklch,
    secondary: Oklch,
    accent: Oklch,
}

fn muted(seed: Oklch, cap: f64) -> Oklch {
    Oklch {
        chroma: seed.chroma.min(cap),
        ..seed
    }
}

impl Theme {
    fn new(seeds: &PaletteSeeds, dark: bool) -> Result<Self, String> {
        let primary = Oklch::parse(&seeds.primary)?;
        let optional = |s: &Option<String>| s.as_deref().map(Oklch::parse).transpose();
        let surface = optional(&seeds.surface)?.unwrap_or(primary);
        Ok(Self {
            dark,
            primary,
            surface: muted(surface, 0.015),
            ink: muted(optional(&seeds.foreground)?.unwrap_or(surface), 0.03),
            secondary: optional(&seeds.secondary)?.unwrap_or(primary),
            accent: optional(&seeds.accent)?.unwrap_or(primary),
        })
    }

    fn tone(&self, seed: Oklch, light: f64, dark: f64) -> Result<String, String> {
        let lightness = if self.dark { dark } else { light };
        Oklch { lightness, ..seed }.hex()
    }

    fn readable(
        &self,
        seed: Oklch,
        start: f64,
        backgrounds: &[&str],
        min: f64,
    ) -> Result<String, String> {
        // Move away from the surfaces until every final sRGB pair passes.
        for i in 0..=100 {
            let l = (start - i as f64 / 100.).max(0.);
            let hex = self.tone(seed, l, 1. - l)?;
            let mut ratio = 21_f64;
            for bg in backgrounds {
                ratio = ratio.min(contrast(&hex, bg)?);
            }
            if ratio >= min {
                return Ok(hex);
            }
        }
        Err("cannot meet palette contrast".into())
    }

    fn mode(&self) -> Result<Value, String> {
        let mut mode = json!({
            "bg-canvas": self.tone(self.surface,0.975,0.16)?,
            "bg-surface": self.tone(self.surface,1.,0.20)?,
            "bg-elevated": self.tone(self.surface,0.99,0.26)?,
            "bg-subtle": self.tone(self.surface,0.94,0.235)?,
            "brand-subtle": self.tone(muted(self.primary,0.05),0.92,0.28)?,
            "border-subtle": self.tone(self.surface,0.86,0.35)?,
            "text-inverse": self.tone(self.surface,1.,0.12)?,
        });
        let surfaces = [
            "bg-canvas",
            "bg-surface",
            "bg-elevated",
            "bg-subtle",
            "brand-subtle",
            "text-inverse",
        ];
        let backgrounds = surfaces.map(|key| mode[key].as_str().unwrap());
        let colors = self.foregrounds(backgrounds)?;
        mode.as_object_mut().unwrap().extend(colors);
        Ok(mode)
    }

    fn brand(&self, backgrounds: &[&str]) -> Result<(String, String), String> {
        let distance = |l: f64| if self.dark { 1. - l } else { l };
        let start = distance(self.primary.lightness).clamp(0.34, 0.56);
        let brand = self.readable(self.primary, start, backgrounds, 4.5)?;
        let hover = distance(Oklch::parse(&brand)?.lightness) - 0.08;
        Ok((brand, self.readable(self.primary, hover, backgrounds, 4.5)?))
    }

    fn foregrounds(
        &self,
        backgrounds: [&str; 6],
    ) -> Result<serde_json::Map<String, Value>, String> {
        let mut colors = serde_json::Map::new();
        let (brand, hover) = self.brand(&backgrounds)?;
        colors.insert("brand".into(), brand.into());
        colors.insert("brand-hover".into(), hover.into());
        for (key, seed, l, ratio) in [
            ("text-primary", self.ink, 0.21, 4.5),
            ("text-secondary", self.ink, 0.38, 4.5),
            ("text-muted", self.ink, 0.56, 4.5),
            ("border-default", self.surface, 0.65, 3.),
            ("border-strong", self.accent, 0.50, 3.),
        ] {
            colors.insert(
                key.into(),
                self.readable(seed, l, &backgrounds, ratio)?.into(),
            );
        }
        for (role, seed) in [
            ("success", self.status(148.)),
            ("warning", self.status(75.)),
            ("danger", self.status(25.)),
            ("info", self.secondary),
        ] {
            let bg = self.tone(muted(seed, 0.05), 0.94, 0.27)?;
            let mut targets = backgrounds.to_vec();
            targets.push(&bg);
            colors.insert(
                role.into(),
                self.readable(seed, 0.56, &targets, 4.5)?.into(),
            );
            colors.insert(format!("{role}-subtle"), bg.into());
        }
        Ok(colors)
    }

    fn status(&self, hue: f64) -> Oklch {
        Oklch {
            hue,
            chroma: self.primary.chroma.clamp(0.12, 0.18),
            ..self.primary
        }
    }
}

fn local_asset(id: &str, engine: &Value) -> Value {
    let targets: Vec<_> = crate::targets::all()
        .iter()
        .filter(|t| t.supports_slots)
        .map(|t| t.id)
        .collect();
    json!({
        "schemaVersion":1,"kind":"palette","version":engine["version"],"id":id,
        "pack":"local","title":{"zh":id,"en":id},"tags":["palette"],
        "summary":{"zh":"基于 OKLCH 的双主题配色","en":"Dual-theme OKLCH palette"},
        "targets":targets,"dependencies":[],"fallback":"runtime-neutral",
        "provenance":[{"sourceId":"original","author":"Local project","license":null,
            "sourceUrl":null,"upstreamRef":null,"modifications":[]}]
    })
}

pub fn synthesize_palette(id: &str, seeds: &PaletteSeeds) -> Result<Value, String> {
    registry::slug(&Value::from(id))?;
    if super::is_builtin(id)? {
        return Err("reserved palette identifier".into());
    }
    let engine = tokens::runtime()?;
    let spec = &engine["colors"];
    let mut result = local_asset(id, engine);
    if !seeds.extras.is_empty() {
        let slots = registry::array(&spec["slots"])?
            .iter()
            .map(registry::slug)
            .collect::<Result<Vec<_>, _>>()?;
        super::names(Some(&json!(seeds.extras)), &slots)?;
    }
    for (name, dark) in [("light", false), ("dark", true)] {
        let theme = Theme::new(seeds, dark)?;
        let mode = theme.mode()?;
        validate_mode(&mode, spec, false)?;
        for (key, hex) in &seeds.extras {
            let seed = Oklch::parse(hex)?;
            result["extras"][name][key] = theme
                .tone(seed, seed.lightness, 1. - seed.lightness)?
                .into();
        }
        result["modes"][name] = mode;
    }
    Ok(result)
}

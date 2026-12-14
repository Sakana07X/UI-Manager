//! Display-referred sRGB; compare final 8-bit pairs, not rounded OKLCH estimates.
use crate::registry::{array, text};
use serde_json::{Value, json};
use std::collections::BTreeMap;

#[derive(Debug, Clone, Copy)]
pub struct Oklch {
    pub lightness: f64,
    pub chroma: f64,
    pub hue: f64,
}

fn rgb(hex: &str) -> Result<[f64; 3], String> {
    if hex.len() != 7
        || !hex.starts_with('#')
        || !hex.as_bytes()[1..].iter().all(u8::is_ascii_hexdigit)
    {
        return Err(format!("invalid sRGB colour: {hex}"));
    }
    Ok([1, 3, 5].map(|i| {
        let v = f64::from(u8::from_str_radix(&hex[i..i + 2], 16).unwrap()) / 255.;
        if v <= 0.04045 {
            v / 12.92
        } else {
            ((v + 0.055) / 1.055).powf(2.4)
        }
    }))
}

pub fn contrast(a: &str, b: &str) -> Result<f64, String> {
    let l = |[r, g, b]: [f64; 3]| 0.2126 * r + 0.7152 * g + 0.0722 * b;
    let (x, y) = (l(rgb(a)?), l(rgb(b)?));
    Ok((x.max(y) + 0.05) / (x.min(y) + 0.05))
}

impl Oklch {
    pub fn parse(hex: &str) -> Result<Self, String> {
        let [r, g, b] = rgb(hex)?;
        let l = (0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b).cbrt();
        let m = (0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b).cbrt();
        let s = (0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b).cbrt();
        let lightness = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
        let a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
        let b = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
        let c = a.hypot(b);
        let (chroma, hue) = if c < 1e-7 {
            (0., 0.)
        } else {
            (c, b.atan2(a).to_degrees().rem_euclid(360.))
        };
        Ok(Self {
            lightness,
            chroma,
            hue,
        })
    }
    fn channels(self, chroma: f64) -> [f64; 3] {
        let h = self.hue.to_radians();
        let (a, b) = (chroma * h.cos(), chroma * h.sin());
        let l = (self.lightness + 0.3963377774 * a + 0.2158037573 * b).powi(3);
        let m = (self.lightness - 0.1055613458 * a - 0.0638541728 * b).powi(3);
        let s = (self.lightness - 0.0894841775 * a - 1.291485548 * b).powi(3);
        [
            4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
            -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
            -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
        ]
    }
    /// Reduce chroma only, keeping lightness and hue fixed.
    pub fn hex(self) -> Result<String, String> {
        if !(0.0..=1.0).contains(&self.lightness)
            || !(0.0..=1.0).contains(&self.chroma)
            || !self.hue.is_finite()
        {
            return Err("invalid OKLCH colour".into());
        }
        let fits = |c: f64| {
            self.channels(c)
                .iter()
                .all(|x| (-1e-7..=1.0000001).contains(x))
        };
        let (mut low, mut high) = (0., self.chroma);
        if fits(high) {
            low = high;
        }
        while high - low > 0.0001 {
            let mid = (low + high) / 2.;
            if fits(mid) {
                low = mid;
            } else {
                high = mid;
            }
        }
        let [r, g, b] = self.channels(low).map(|x| {
            let v = if x <= 0.0031308 {
                12.92 * x
            } else {
                1.055 * x.powf(1. / 2.4) - 0.055
            };
            (255. * v.clamp(0., 1.)).round() as u8
        });
        Ok(format!("#{r:02X}{g:02X}{b:02X}"))
    }
}

const STEPS: [u16; 11] = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950];
const LIGHT: [f64; 11] = [
    0.975, 0.945, 0.885, 0.805, 0.705, 0.605, 0.515, 0.430, 0.350, 0.275, 0.195,
];

/// Return the nearest allowed brand anchor and a monotone eleven-stop ramp.
pub fn scale(seed: &str) -> Result<(u16, BTreeMap<u16, String>), String> {
    let c = Oklch::parse(seed)?;
    let distance = |i: usize| (LIGHT[i] - c.lightness).abs();
    let anchor = (3..=7)
        .min_by(|&i, &j| distance(i).total_cmp(&distance(j)))
        .unwrap();
    let mut ramp = BTreeMap::new();
    for (i, level) in STEPS.iter().enumerate() {
        let lightness = if i == anchor {
            c.lightness
                .clamp(LIGHT[i + 1] + 0.001, LIGHT[i - 1] - 0.001)
        } else {
            LIGHT[i]
        };
        ramp.insert(*level, Oklch { lightness, ..c }.hex()?);
    }
    Ok((STEPS[anchor], ramp))
}

/// Find the closest accessible foreground along the lightness axis; never move a fixed background.
pub fn adjust(
    foreground: &str,
    background: &str,
    minimum: f64,
    usage: &str,
) -> Result<Value, String> {
    if !(1.0..=21.0).contains(&minimum) {
        return Err("invalid contrast threshold".into());
    }
    let initial = Oklch::parse(foreground)?;
    let mut best = None;
    for end in [initial.lightness, 0., 1.] {
        let mut pass = end;
        let mut fail = initial.lightness;
        let at = |lightness| {
            Oklch {
                lightness,
                ..initial
            }
            .hex()
        };
        if contrast(&at(pass)?, background)? < minimum {
            continue;
        }
        while (pass - fail).abs() > 0.00001 {
            let mid = (pass + fail) / 2.;
            if contrast(&at(mid)?, background)? >= minimum {
                pass = mid;
            } else {
                fail = mid;
            }
        }
        let cost = (pass - initial.lightness).abs();
        if best.is_none_or(|(previous, _)| cost < previous) {
            best = Some((cost, pass));
        }
    }
    let (_, lightness) = best.ok_or("contrast conflict with fixed background")?;
    let result = Oklch {
        lightness,
        ..initial
    }
    .hex()?;
    Ok(
        json!({"original":foreground,"final":result,"background":background,"ratio":contrast(&result,background)?,"usage":usage}),
    )
}

pub fn validate_mode(mode: &Value, spec: &Value, achromatic: bool) -> Result<(), String> {
    let slots = array(&spec["slots"])?;
    if slots.len() != 22 || mode.as_object().is_none_or(|m| m.len() != 22) {
        return Err("expected 22 colour slots".into());
    }
    for slot in slots {
        let [r, g, b] = rgb(text(&mode[text(slot)?])?)?;
        if achromatic && (r != g || g != b) {
            return Err("non-neutral palette".into());
        }
    }
    let pair = |fg: &str, bg: &str, threshold: f64| -> Result<(), String> {
        if contrast(text(&mode[fg])?, text(&mode[bg])?)? < threshold {
            return Err(format!("insufficient contrast {fg} on {bg}"));
        }
        Ok(())
    };
    for bg in [
        "bg-canvas",
        "bg-surface",
        "bg-elevated",
        "bg-subtle",
        "brand-subtle",
    ] {
        for fg in ["text-primary", "text-secondary", "text-muted"] {
            pair(fg, bg, 4.5)?;
        }
        for fg in ["border-default", "border-strong"] {
            pair(fg, bg, 3.)?;
        }
    }
    for role in ["success", "warning", "danger", "info"] {
        pair(role, &format!("{role}-subtle"), 4.5)?;
    }
    pair("text-inverse", "brand", 4.5)?;
    pair("text-inverse", "brand-hover", 4.5)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn phase_one_reference_and_all_modes() {
        let engine: Value = serde_json::from_str(crate::tokens::ENGINE).unwrap();
        assert_eq!(engine["colors"]["slots"].as_array().unwrap().len(), 22);
        assert_eq!(STEPS.len(), LIGHT.len());
        for (a, b, expected) in [
            ("#2558A8", "#FFFFFF", 6.90793),
            ("#8AB8F0", "#0B111C", 9.17505),
            ("#111111", "#FFFFFF", 18.88306),
            ("#FAFAFA", "#0A0A0A", 18.96801),
        ] {
            assert!((contrast(a, b).unwrap() - expected).abs() < 0.00001);
        }
    }
    #[test]
    fn gamut_grayscale_and_rounding() {
        let red = Oklch::parse("#FF0000").unwrap();
        assert!((red.hue - 29.234).abs() < 0.001 && (red.lightness - 0.627955).abs() < 0.00001);
        let (anchor, ramp) = scale("#FF0000").unwrap();
        assert_eq!(anchor, 500);
        assert_eq!(ramp[&anchor], "#FF0000");
        assert_eq!(ramp.len(), 11);
        let (_, grey) = scale("#111111").unwrap();
        assert!(grey.values().all(|c| Oklch::parse(c).unwrap().chroma == 0.));
        assert!(contrast("#767776", "#FFFFFF").unwrap() < 4.5);
        let fixed = adjust("#767776", "#FFFFFF", 4.5, "text").unwrap();
        assert!(fixed["ratio"].as_f64().unwrap() >= 4.5);
        assert!(adjust("#888888", "#777777", 7., "label").is_err());
        assert!(scale("#GG00FF").is_err());
    }
}

use super::*;
pub(super) fn evidence(data: &Value, card: &Value, lang: &str) -> Result<Value> {
    let source = array(&data["sources"])
        .iter()
        .find(|s| s["id"] == card["sourceId"])
        .ok_or_else(|| invalid("No reviewed source"))?;
    let mut row = json!({"id":card["id"],"title":card["title"][lang],"source":card["sourceId"],
        "sourceKey":card["sourceKey"],"url":card["url"],"category":card["sourceCategory"],
        "applies":card["when"][lang],"avoid":card["counterexample"][lang],
        "license":source["license"],"ref":source["ref"]});
    if let Some(palette) = card.get("palette") {
        row["palette"] = json!({"sourceKey":palette["sourceKey"],"url":palette["url"]});
    }
    Ok(row)
}

pub(super) fn outline(data: &Value, card: &Value, text: &str, lang: &str) -> Result<Value> {
    let rows = array(&data["entries"]);
    let mut out = blank();
    let get = |id: &str| rows.iter().find(|v| v["id"] == id);
    let (Some(contrast), Some(guide), Some(widths)) = (
        get("uupm-ux-36"),
        get("mwg-contrast-color"),
        get("uupm-ux-65"),
    ) else {
        missing(
            &mut out,
            t(
                lang,
                "缺少可核对的对比度或断点依据。",
                "Missing contrast or breakpoint evidence.",
            ),
        );
        return Ok(out);
    };
    if !design(&mut out, card, lang)? {
        return Ok(out);
    }
    contrast_check(&mut out, card, lang)?;
    review(&mut out, card, contrast, guide, widths, lang)?;
    out["upstreamEvidence"] = Value::Array(
        [card, contrast, guide, widths]
            .into_iter()
            .map(|v| evidence(data, v, lang))
            .collect::<Result<Vec<_>>>()?,
    );
    conditions(&mut out, rows, card, lang);
    add_guide(&mut out, data, guide, text, lang)?;
    out["status"] = "ready".into();
    Ok(out)
}

fn design(out: &mut Value, card: &Value, lang: &str) -> Result<bool> {
    let p = &card["palette"]["values"];
    let d = &card["design"];
    if ["pattern", "style", "color", "typography", "effects"]
        .iter()
        .any(|k| !d[*k][lang].is_string())
        || ["primary", "secondary", "accent", "foreground", "background"]
            .iter()
            .any(|k| !p[*k].is_string())
    {
        missing(
            out,
            t(
                lang,
                "场景缺少可核对的布局或配色数据。",
                "Missing layout or palette evidence.",
            ),
        );
        return Ok(false);
    }
    out["scenarioId"] = card["id"].clone();
    out["scenario"] = card["title"][lang].clone();
    out["applicability"] = card["when"][lang].clone();
    out["layout"] = d["pattern"][lang].clone();
    out["style"] = d["style"][lang].clone();
    out["typography"] = d["typography"][lang].clone();
    out["interaction"] = d["effects"][lang].clone();
    out["color"] = palette(p, d, lang)?.into();
    Ok(true)
}
fn palette(p: &Value, d: &Value, lang: &str) -> Result<String> {
    Ok(format!(
        "{} · {} {} / {} / {} · {} {} / {}",
        required(&d["color"], lang)?,
        t(lang, "主色/次色/强调色", "primary/secondary/accent"),
        required(p, "primary")?,
        required(p, "secondary")?,
        required(p, "accent")?,
        t(lang, "前景/背景", "foreground/background"),
        required(p, "foreground")?,
        required(p, "background")?
    ))
}
fn contrast_check(out: &mut Value, card: &Value, lang: &str) -> Result<()> {
    let p = &card["palette"]["values"];
    let fg = required(&card["palette"], "onAccent")?;
    let accent = required(p, "accent")?;
    let ratio = crate::color::contrast(fg, accent).map_err(invalid)?;
    let pair = format!("{fg} / {accent} = {ratio:.2}:1");
    let verdict = if ratio < 4.5 {
        t(
            lang,
            "低于普通文字 4.5:1。保留强调色时应改用经核验的前景色。",
            "Below 4.5:1 for normal text. Keep the accent only with a verified foreground.",
        )
    } else {
        t(
            lang,
            "此配对达到普通文字 4.5:1；背景变化时重新核对。",
            "This pair meets 4.5:1 for normal text. Recheck when the background changes.",
        )
    };
    out["conflicts"] = json!([format!(
        "{} {pair} · {verdict}",
        t(
            lang,
            "上游强调色文字 / 强调底色：",
            "Catalog on-accent / accent:"
        )
    )]);
    Ok(())
}
fn review(
    out: &mut Value,
    card: &Value,
    contrast: &Value,
    guide: &Value,
    widths: &Value,
    lang: &str,
) -> Result<()> {
    let d = &card["design"];
    out["tradeoffs"] = json!([
        format!(
            "{} · {} {}",
            required(&d["pattern"], lang)?,
            t(lang, "避免：", "Avoid:"),
            required(&card["counterexample"], lang)?
        ),
        guide["recommendation"][lang]
    ]);
    out["risks"] = json!([card["counterexample"][lang], guide["counterexample"][lang]]);
    out["constraints"] = json!([
        contrast["recommendation"][lang],
        widths["recommendation"][lang]
    ]);
    Ok(())
}
fn conditions(out: &mut Value, rows: &[Value], card: &Value, lang: &str) {
    let Some(conditions) = card["conditions"].as_object() else {
        return;
    };
    for (condition, values) in conditions {
        for name in array(values)
            .iter()
            .filter_map(Value::as_str)
            .filter_map(|s| s.strip_prefix("style:"))
            .filter(|name| {
                let id = format!("uupm-style-{name}");
                !rows.iter().any(|row| row["id"] == id)
            })
        {
            out["risks"].as_array_mut().unwrap().push(json!(format!(
                "{condition} → {name}: {}",
                t(
                    lang,
                    "上游条件提示，未收录该风格详情。",
                    "Referenced condition only; this style is not in the catalog."
                )
            )));
        }
    }
}
fn add_guide(out: &mut Value, data: &Value, guide: &Value, text: &str, lang: &str) -> Result<()> {
    let rows = array(&data["entries"]);
    let request = text.to_lowercase();
    // Keep word boundaries, but let "dark-mode" and "dark mode" match the
    // same guide. Compare whole phrases, not one input token against a title.
    let words = |text: &str| {
        text.split(|c: char| !c.is_ascii_alphanumeric())
            .filter(|s| !s.is_empty())
            .collect::<Vec<_>>()
            .join(" ")
    };
    let normalized = words(&request);
    let chosen = rows
        .iter()
        .filter(|v| v["kind"] == "guide" && v["id"] != guide["id"])
        .filter(|v| {
            let en = v["id"]
                .as_str()
                .unwrap_or_default()
                .trim_start_matches("mwg-")
                .replace('-', " ");
            let zh = v["title"]["zh"].as_str().unwrap_or_default();
            let title = words(v["title"]["en"].as_str().unwrap_or_default());
            contains_term(&request, zh)
                || contains_term(&normalized, &en)
                || contains_term(&normalized, &title)
        })
        .max_by_key(|v| v["id"].as_str().map_or(0, str::len));
    if let Some(extra) = chosen {
        out["tradeoffs"]
            .as_array_mut()
            .unwrap()
            .push(extra["recommendation"][lang].clone());
        out["upstreamEvidence"]
            .as_array_mut()
            .unwrap()
            .push(evidence(data, extra, lang)?);
    }
    Ok(())
}

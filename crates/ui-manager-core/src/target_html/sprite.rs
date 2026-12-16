use super::*;
fn icon_refs(v: &Value, names: &mut BTreeSet<String>) -> Result<(), String> {
    match v {
        Value::Object(o) => object_refs(o, names)?,
        Value::Array(items) => {
            for item in items {
                icon_refs(item, names)?;
            }
        }
        _ => {}
    }
    Ok(())
}

fn object_refs(
    o: &serde_json::Map<String, Value>,
    names: &mut BTreeSet<String>,
) -> Result<(), String> {
    for (k, v) in o {
        if k == "icon" {
            names.insert(text(v)?.to_owned());
        } else {
            icon_refs(v, names)?;
        }
    }
    Ok(())
}
fn snapshot(prefix: &str) -> Result<(&'static [u8], &'static str), String> {
    // Overrides cannot borrow an official package's provenance for unrelated paths.
    macro_rules! snapshot {
        ($id:literal) => {
            (
                include_bytes!(concat!(
                    "../../../../registry/core/shared/icons/",
                    $id,
                    ".index.json"
                ))
                .as_slice(),
                include_str!(concat!(
                    "../../../../registry/core/shared/icons/licenses/",
                    $id,
                    ".txt"
                )),
            )
        };
    }
    let (bytes, license) = match prefix {
        "lucide" => snapshot!("lucide"),
        "ph" => snapshot!("ph"),
        "tabler" => snapshot!("tabler"),
        "heroicons" => snapshot!("heroicons"),
        _ => return Err("unlocked icon set".into()),
    };
    Ok((bytes, license))
}
fn previous_index(index: &Value) -> bool {
    let bytes = format!("{index:#}\n");
    let digest = crate::storage::hash(bytes.as_bytes());
    crate::registry::PREVIOUS_ICONS
        .iter()
        .any(|row| row.2 == digest)
}
fn notice(index: &Value) -> Result<String, String> {
    let (bytes, license) = snapshot(text(&index["prefix"])?)?;
    // Embed only reviewed public icon proofs.
    let lock: Value =
        serde_json::from_str(include_str!("../../../../registry/public-icons.lock.json"))
            .map_err(|e| e.to_string())?;
    let src = &index["source"];
    let row = array(&lock["entries"])?
        .iter()
        .find(|e| e["sourceId"] == src["sourceId"])
        .ok_or("missing icon lock")?;
    let canonical: Value = serde_json::from_slice(bytes).map_err(|e| e.to_string())?;
    if (&canonical != index && !previous_index(index))
        || row["status"] != "verified"
        || src["verification"] != "verified"
        || row["indexSha256"] != crate::storage::hash(bytes)
        || row["licenseSha256"] != crate::storage::hash(license.as_bytes())
        || [
            "upstreamRef",
            "licenseSha256",
            "version",
            "integrity",
            "licensePath",
        ]
        .iter()
        .any(|k| row[*k] != src[*k])
    {
        return Err("unverified icon index or license".into());
    }
    Ok(format!(
        "<metadata>{}\n{}</metadata>\n",
        esc(text(&src["upstreamRef"])?),
        esc(license)
    ))
}

pub(crate) fn icon_names(project: &Value) -> Result<BTreeSet<String>, String> {
    let config = &project["icons"];
    let mut names = BTreeSet::new();
    for item in config["candidates"].as_array().into_iter().flatten() {
        names.insert(text(item)?.to_owned());
    }
    icon_refs(&project["appShell"], &mut names)?;
    icon_refs(&project["pages"], &mut names)?;
    Ok(names)
}

#[cfg(test)]
pub(super) fn sprite(project: &Value, assets: &[Value]) -> Result<String, String> {
    sprite_with(project, assets, &BTreeMap::new())
}
pub(super) fn sprite_with(
    project: &Value,
    assets: &[Value],
    custom: &BTreeMap<String, String>,
) -> Result<String, String> {
    let names = icon_names(project)?;
    let config = &project["icons"];
    let mut svg = String::from("<svg xmlns=\"http://www.w3.org/2000/svg\">\n");
    if names.is_empty() {
        svg.push_str("</svg>\n");
        return Ok(svg);
    }
    let pack = slug(&config["pack"])?;
    let index = find(assets, "icon", pack)?;
    if config["demo"] == true {
        return Err("Unavailable project asset: icons/demo.json".into());
    }
    svg.push_str(&notice(index)?);
    let style = icon_style(config, index)?;
    let box_size = text(&index["viewBox"])?;
    for name in names {
        let (prefix, key) = name.split_once(':').ok_or("icon requires pack:name")?;
        if prefix == "custom" {
            custom_symbol(custom, &name, &mut svg)?;
            continue;
        }
        if prefix != pack {
            return Err(format!("icon outside selected pack: {name}"));
        }
        let d = glyph(index, key, &name)?;
        writeln!(
            svg,
            r#"<symbol id="{name}" viewBox="{box_size}" {style}><path d="{d}"/></symbol>"#
        )
        .unwrap();
    }
    svg.push_str("</svg>\n");
    Ok(svg)
}

fn icon_style(config: &Value, index: &Value) -> Result<String, String> {
    let width = if index["strokeWidth"] == 0 {
        0.
    } else {
        config
            .get("strokeWidth")
            .unwrap_or(&index["strokeWidth"])
            .as_f64()
            .ok_or("invalid stroke")?
    };
    if !(0.0..=6.0).contains(&width) {
        return Err("invalid stroke".into());
    }
    let style = if width == 0. {
        "fill=\"currentColor\" stroke=\"none\"".to_owned()
    } else {
        format!(
            r#"fill="none" stroke="currentColor" stroke-width="{width}" stroke-linejoin="round" stroke-linecap="round""#
        )
    };
    Ok(style)
}
fn glyph<'a>(index: &'a Value, key: &str, name: &str) -> Result<&'a str, String> {
    slug(&json!(key))?;
    let glyph = &index["icons"][key];
    let d = text(&glyph["d"]).map_err(|_| {
        format!(
            "missing offline icon {name} at {}; import locked icons.json",
            index["source"]["upstreamRef"]
        )
    })?;
    if !d
        .bytes()
        .all(|b| b"ACHLMQSTVZachlmqstvz0123456789 -+.,".contains(&b))
    {
        return Err("invalid glyph data".into());
    }
    Ok(d)
}

fn custom_symbol(
    custom: &BTreeMap<String, String>,
    name: &str,
    svg: &mut String,
) -> Result<(), String> {
    let raw = custom
        .get(name)
        .ok_or("Private SVG not present in project")?;
    writeln!(svg, "{}", html_icon::symbol(name, raw)?).unwrap();
    Ok(())
}

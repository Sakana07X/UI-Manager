use super::*;

pub(super) fn private_icons(root: &Path, b: &Value) -> Result<Files> {
    let mut icons = Files::new();
    let mut total = 0usize;
    for name in crate::target_html::icon_names(b).map_err(invalid)? {
        let Some(id) = name.strip_prefix("custom:") else {
            continue;
        };
        if !slug(id)
            || id.len() > 96
            || !id
                .bytes()
                .all(|v| v.is_ascii_lowercase() || v.is_ascii_digit() || v == b'-')
        {
            return Err(invalid("Invalid custom icon name"));
        }
        let raw = workspace::bounded(
            root,
            &format!(".ui-manager/overrides/icons/{id}.svg"),
            2097152,
        )?;
        total += raw.len();
        if total > 8_388_608 {
            return Err(invalid("Private icon budget exceeded"));
        }
        icons.insert(
            name,
            String::from_utf8(raw).map_err(|_| invalid("Invalid private SVG"))?,
        );
    }
    Ok(icons)
}

pub(super) fn selected(b: &Value, assets: &[Value], custom: &Files) -> Result<Value> {
    let mut ids = vec![("icon", required(&b["icons"], "pack")?)];
    let preset = required(&b["palette"], "preset")?;
    let engine = crate::tokens::runtime().map_err(invalid)?;
    if !crate::palettes::is_builtin(preset).map_err(invalid)? {
        ids.push(("palette", preset));
    }
    let mut inputs = vec![
        json!({"path":"runtime/engine.json","version":engine["version"],"sha256":sha(crate::tokens::ENGINE)}),
    ];
    for (name, data) in custom {
        let id = name
            .strip_prefix("custom:")
            .ok_or_else(|| invalid("Invalid private icon"))?;
        inputs.push(json!({"path":format!("overrides/icons/{id}.svg"),"version":"0.0.0-local","sha256":sha(data)}));
    }
    for (kind, id) in ids {
        let data = crate::registry::find(assets, kind, id).map_err(invalid)?;
        inputs.push(json!({"path":format!("{kind}/{id}"), "version":data["version"],"sha256":sha(data.to_string())}));
    }
    Ok(
        json!({"schemaVersion":1,"target":{"id":"@ui-manager/target-html","version":"0.1.0"},"assets":inputs}),
    )
}
pub fn lock(store: &Store, b: &Value) -> Result<Value> {
    let mut lock = selected(b, &assets(store, b)?, &private_icons(&store.root, b)?)?;
    if let Some((_, id)) = crate::update::registry(&store.root)? {
        lock["release"] = id.into()
    }
    Ok(lock)
}
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn built_in_palettes_share_the_engine_lock() {
        let mut project = crate::registry::orders();
        let assets = crate::registry::fixture();
        let lock = selected(&project, &assets, &Files::new()).unwrap();
        assert_eq!(
            lock["assets"][0]["version"],
            crate::tokens::runtime().unwrap()["version"]
        );
        assert_eq!(lock["assets"][0]["sha256"], sha(crate::tokens::ENGINE));
        project["palette"]["preset"] = "workbench-slate".into();
        assert_eq!(selected(&project, &assets, &Files::new()).unwrap(), lock);
        project["palette"]["preset"] = "unknown".into();
        assert!(selected(&project, &assets, &Files::new()).is_err());
    }

    #[test]
    fn custom_lock_tracks_the_palette_even_with_matching_icon_id() {
        let mut project = crate::registry::orders();
        let mut assets = crate::registry::fixture();
        let palette = json!({"id":"lucide","kind":"palette","version":"1"});
        project["palette"]["preset"] = "lucide".into();
        assets.push(palette.clone());
        let lock = selected(&project, &assets, &Files::new()).unwrap();
        assert_eq!(lock["assets"][2]["path"], "palette/lucide");
        assert_eq!(lock["assets"][2]["sha256"], sha(palette.to_string()));
        assets.push(palette);
        assert!(selected(&project, &assets, &Files::new()).is_err());
    }
}

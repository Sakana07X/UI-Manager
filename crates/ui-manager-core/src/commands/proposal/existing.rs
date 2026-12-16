use super::*;
pub(in crate::commands) fn existing(s: &Store, b: &Value, a: &Value) -> Result<Value> {
    let page_id = required(a, "pageId")?;
    let page = page(b, page_id)?;
    let lang = language(b, a);
    let rev = studio::revision(s, b)?;
    if a.get("base").is_some_and(|v| v != rev.as_str()) {
        return Err(studio::stale());
    }
    crate::compose::validate_pages(array(&b["pages"]), &b["routeTransitions"]).map_err(invalid)?;
    let retired = retired(&s.root)?;
    if let Some(priority) = a["priority"].as_str()
        && !array(&page["regions"]["main"])
            .iter()
            .flat_map(|r| array(&r["blocks"]))
            .any(|v| v["id"] == priority)
    {
        return Err(invalid("Select an existing block in main"));
    }
    let mut out = propose(a, lang, &b["motionLevel"], |out| {
        let mut proposed = page.clone();
        if let Some(priority) = a["priority"].as_str()
            && !retired
        {
            move_row(out, &mut proposed, b, priority, lang)?;
        }
        structure(out, &proposed)?;
        settings(out, b, lang)
    })?;
    layout(&mut out, page, a, b, lang, retired)?;
    out["revision"] = json!(rev);
    out["pageId"] = json!(page_id);
    if brief(&s.root)? != *b || studio::revision(s, b)? != rev {
        return Err(studio::stale());
    }
    Ok(out)
}

fn move_row(
    out: &mut Value,
    proposed: &mut Value,
    b: &Value,
    priority: &str,
    lang: &str,
) -> Result<()> {
    let bound = b["target"] == "vue3" && proposed["bindingPending"] != true;
    let rows = proposed["regions"]["main"]
        .as_array_mut()
        .ok_or_else(|| invalid("No main region"))?;
    let index = rows
        .iter()
        .position(|row| array(&row["blocks"]).iter().any(|v| v["id"] == priority))
        .ok_or_else(|| invalid("Select an existing block in main"))?;
    if index == 0 {
        return Ok(());
    }
    if !bound {
        let note = t(
            lang,
            "只读参考：需要已绑定业务槽位的 Vue 页面。",
            "Read only: use a Vue page with bound slots.",
        );
        missing(out, note);
    } else if rows.len() > 64 || serde_json::to_vec(rows)?.len() > 24 * 1024 {
        let note = t(
            lang,
            "页面内容过多，请手动调整顺序。",
            "Too many rows. Review manually.",
        );
        missing(out, note);
    } else {
        apply_move(out, rows, index, priority, lang);
    }
    Ok(())
}
fn apply_move(out: &mut Value, rows: &mut [Value], index: usize, priority: &str, lang: &str) {
    rows[..=index].rotate_right(1);
    out["patch"] = json!({"region":"main","rows":rows});
    out["constraints"]
        .as_array_mut()
        .unwrap()
        .push(json!(format!(
            "{} {priority}",
            t(
                lang,
                "仅按你的选择将此区块所在整行前移：",
                "Only move the entire row you selected to the top:"
            )
        )));
}
fn settings(out: &mut Value, b: &Value, lang: &str) -> Result<()> {
    if out["status"] == "ready" {
        let settings = format!(
            "{} {} · {} · {}",
            t(lang, "保留项目设置：", "Keep existing settings:"),
            required(&b["palette"], "preset")?,
            required(b, "density")?,
            required(b, "motionLevel")?
        );
        out["constraints"]
            .as_array_mut()
            .unwrap()
            .push(json!(settings));
        if b["motionLevel"] == "none" {
            out["conflicts"].as_array_mut().unwrap().push(json!(t(
                lang,
                "项目已关闭动效，优先遵循项目设置，不启用建议动画。",
                "Motion is off. Keep the project setting instead of enabling suggested animation."
            )));
        }
    }
    Ok(())
}
fn layout(
    out: &mut Value,
    page: &Value,
    a: &Value,
    b: &Value,
    lang: &str,
    retired: bool,
) -> Result<()> {
    if a.get("scenario").is_some()
        && a.get("priority").is_none()
        && !retired
        && b["target"] == "vue3"
        && page["bindingPending"] != true
        && serde_json::to_vec(&page["regions"]["main"])?.len() <= 24 * 1024
    {
        layout_option(out, page, lang, false)?;
    } else if a.get("layoutId").is_some() && out["status"] == "ready" {
        out["layoutNote"] = t(
            lang,
            "仅供参考：此页面不支持自动调整行序，未更改任何内容。",
            "Reference only: this page does not support automatic row changes. Nothing changed.",
        )
        .into();
    }
    Ok(())
}

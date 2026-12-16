use super::*;
pub(in crate::commands) fn structure(out: &mut Value, p: &Value) -> Result<()> {
    let mut links = Vec::new();
    let regions = p["regions"]
        .as_object()
        .ok_or_else(|| invalid("Missing regions"))?;
    for (name, rows) in regions {
        dependencies(&mut links, name, rows)?;
    }
    for overlay in array(&p["overlays"]) {
        links.push(format!("overlay: {}", required(overlay, "id")?))
    }
    out["dependencies"] = json!(links);
    for (name, width) in [("desktop", 1280), ("tablet", 768), ("mobile", 375)] {
        let mut groups = vec![];
        for (region, rows) in regions {
            let mut grid = vec![];
            array(rows)
                .iter()
                .try_for_each(|row| grid_row(&mut grid, row, width))?;
            groups.push(format!("{region}: {}", grid.join(" → ")));
        }
        out["responsive"][name] = format!("{width}px · {}", groups.join(" / ")).into();
    }
    Ok(())
}

fn dependencies(links: &mut Vec<String>, name: &str, rows: &Value) -> Result<()> {
    let mut ids = vec![];
    for block in array(rows).iter().flat_map(|row| array(&row["blocks"])) {
        let id = required(block, "id")?;
        ids.push(id);
        for action in array(&block["interactions"]) {
            links.push(format!(
                "{id} · {} → {}",
                required(action, "trigger")?,
                required(action, "target")?
            ));
        }
    }
    links.push(format!("{name}: {}", ids.join(", ")));
    Ok(())
}
fn grid_row(grid: &mut Vec<String>, row: &Value, width: u32) -> Result<()> {
    let spans = crate::compose::spans(row, width).map_err(invalid)?;
    let mut line = vec![];
    let mut total = 0;
    for (block, span) in array(&row["blocks"]).iter().zip(spans) {
        line.push(format!("{} {span}/12", required(block, "id")?));
        total += span;
        if total == 12 {
            grid.push(line.join(" + "));
            line.clear();
            total = 0;
        }
    }
    Ok(())
}
// Only project an admitted section sequence, after explicit scenario selection.
// Slot IDs come from stable source keys or the reviewed English section names.
// Never interpret body text as components, commands, or business logic.
pub(super) fn section_rows(entry: &Value) -> Option<Vec<Value>> {
    let parts = array(&entry["sections"]);
    if entry["kind"] != "layout" || !(2..=8).contains(&parts.len()) {
        return None;
    }
    if let Some(geometry) = entry.get("geometry") {
        let cells = geometry.as_array()?;
        if entry["sourceId"] != "meta-astryx" || cells.len() != parts.len() {
            return None;
        }
        if entry["id"] == "meta-astryx-dashboard" {
            return dashboard(cells);
        }
        return cells
            .iter()
            .map(|cell| {
                let id = crate::registry::slug(&cell["key"]).ok()?;
                Some(json!({"grid":"12","blocks":[{"id":id,"span":12}]}))
            })
            .collect();
    }
    if entry["sourceId"] != "ui-ux-pro-max" {
        return None;
    }
    parts
        .iter()
        .map(|part| {
            let id = part["en"]
                .as_str()?
                .split(|c: char| !c.is_ascii_alphanumeric())
                .filter(|s| !s.is_empty())
                .collect::<Vec<_>>()
                .join("-")
                .to_ascii_lowercase();
            crate::registry::slug(&json!(id)).ok()?;
            Some(json!({"grid":"12","blocks":[{"id":id,"span":12}]}))
        })
        .collect()
}

fn dashboard(cells: &[Value]) -> Option<Vec<Value>> {
    if cells.len() != 6 {
        return None;
    }
    // The project grid cannot span two rows. Keep the full-width activity
    // row and metric pairs, but lift the two-row trend above both pairs.
    let mut blocks = Vec::new();
    for (cell, (cols, rows)) in cells
        .iter()
        .zip([(2, 2), (1, 1), (1, 1), (1, 1), (1, 1), (4, 1)])
    {
        if cell["cols"] != cols || cell["rows"] != rows {
            return None;
        }
        let id = crate::registry::slug(&cell["key"]).ok()?;
        blocks.push(json!({"id":id,"span":if cols == 1 { 6 } else { 12 }}));
    }
    Some(vec![
        json!({"grid":"12","blocks":[blocks[0]]}),
        json!({"grid":"6+6","blocks":&blocks[1..3]}),
        json!({"grid":"6+6","blocks":&blocks[3..5]}),
        json!({"grid":"12","blocks":[blocks[5]]}),
    ])
}
// The alternative is never the main page/patch. An existing project may only
// permute *whole* matching rows; no insertion, grouping, guessing or rebinding.
pub(in crate::commands) fn layout_option(
    out: &mut Value,
    page: &Value,
    lang: &str,
    fresh: bool,
) -> Result<()> {
    if out["status"] != "ready" {
        return Ok(());
    }
    let Some(note) = array(&out["complements"])
        .iter()
        .find(|v| v["kind"] == "layout")
    else {
        return Ok(());
    };
    let data = details::catalog()?;
    let Some(entry) = array(&data["entries"])
        .iter()
        .find(|v| v["id"] == note["id"] && array(&v["appliesTo"]).contains(&out["scenarioId"]))
    else {
        return Ok(());
    };
    let Some(mut rows) = section_rows(entry) else {
        return Ok(());
    };
    if !fresh {
        let Some(ordered) = reorder(out, page, &rows, lang) else {
            return Ok(());
        };
        rows = ordered;
    }
    option(out, page, entry, rows, lang, fresh)
}
fn reorder(out: &mut Value, page: &Value, rows: &[Value], lang: &str) -> Option<Vec<Value>> {
    let actual = array(&page["regions"]["main"]);
    let same = |want: &Value, row: &Value| {
        ["grid", "tabletGrid", "mobileGrid"]
            .iter()
            .all(|k| want[*k] == row[*k])
            && array(&want["blocks"])
                .iter()
                .map(|b| &b["id"])
                .eq(array(&row["blocks"]).iter().map(|b| &b["id"]))
    };
    let compatible = rows
        .iter()
        .map(|want| actual.iter().find(|row| same(want, row)).cloned())
        .collect::<Option<Vec<_>>>();
    let Some(ordered) = compatible.filter(|v| v.len() == actual.len()) else {
        out["layoutNote"] = t(
            lang,
            "仅供参考：现有槽位或栅格与来源不一致，未替换页面内容。",
            "Reference only: the current slots or grid do not match. Nothing was replaced.",
        )
        .into();
        return None;
    };
    if ordered == actual {
        out["layoutNote"] = t(
            lang,
            "现有主区已按此结构排列，无需更改。",
            "The main section already matches this structure.",
        )
        .into();
        return None;
    }
    Some(ordered)
}
fn option(
    out: &mut Value,
    page: &Value,
    entry: &Value,
    rows: Vec<Value>,
    lang: &str,
    fresh: bool,
) -> Result<()> {
    let mut preview = page.clone();
    preview["regions"]["main"] = rows.into();
    let adaptation = adaptation(entry, lang);
    let mut option = json!({"id":entry["id"],"rows":preview["regions"]["main"],
    "requiresChoice":true,"adaptation":adaptation,
    "impact":if fresh {
        t(lang, "仅规划结构，仍需绑定视图和路由。","Structure only. Bind the view and route separately.")
    } else {
        t(lang, "仅调整匹配行的顺序。","Reorder existing matching rows only.")
    }});
    if !fresh {
        out["impact"] = t(
            lang,
            "默认保留当前顺序，可另行选用来源结构。",
            "Keep the current order unless the user selects the alternative.",
        )
        .into();
    }
    structure(&mut option, &preview)?;
    out["layoutOption"] = option;
    Ok(())
}

fn adaptation(entry: &Value, lang: &str) -> &'static str {
    if entry["id"] == "meta-astryx-dashboard" {
        t(
            lang,
            "按项目栅格适配：不支持跨行。趋势独占一行，指标两两并排，近期动态独占末行；手机按顺序堆叠。",
            "Project grid adaptation: no row spans. Full-width trend, paired metrics, then full-width activity. Stack on phones.",
        )
    } else {
        t(
            lang,
            "沿用区块顺序，每行一个命名槽。",
            "Preserve section order with one named slot per row.",
        )
    }
}

//! Read-only adaptation of reviewed catalog entries. For existing pages,
//! propose only permutations of whole rows, never a project edit.
use super::*;

fn t<'a>(lang: &str, zh: &'a str, en: &'a str) -> &'a str {
    if lang == "zh" { zh } else { en }
}

pub(super) fn validate(a: &Value) -> Result<()> {
    let text = required(a, "brief")?;
    let valid_scenario = |id: &str| {
        id.strip_prefix("uupm-scenario-")
            .is_some_and(|n| !n.is_empty() && n.len() <= 4 && n.bytes().all(|b| b.is_ascii_digit()))
    };
    if a.get("lang").is_some_and(|v| !v.is_string())
        || text.trim().is_empty()
        || text.len() > 1024
        || text.chars().any(char::is_control)
        || a.get("scenario")
            .is_some_and(|v| !v.as_str().is_some_and(valid_scenario))
        || a.get("priority")
            .is_some_and(|v| crate::registry::slug(v).is_err())
        || a.get("base").is_some_and(|v| {
            !v.as_str()
                .is_some_and(|s| s.len() == 64 && s.bytes().all(|c| c.is_ascii_hexdigit()))
        })
        || !matches!(a["lang"].as_str(), None | Some("zh" | "en"))
    {
        return Err(invalid("Invalid design brief, scenario, priority or base"));
    }
    // A layout is an explicit choice within the selected catalog scenario,
    // never a query term, a filesystem path or a substitute for a row move.
    if let Some(layout) = a.get("layoutId")
        && (a.get("priority").is_some()
            || !a["scenario"].is_string()
            || crate::registry::slug(layout).is_err()
            || !array(&details::catalog()?["entries"]).iter().any(|entry| {
                entry["id"] == *layout
                    && array(&entry["appliesTo"]).contains(&a["scenario"])
                    && section_rows(entry).is_some()
            }))
    {
        return Err(invalid(
            "Select a reviewed layout for this scenario without priority",
        ));
    }
    if ["query", "assetId", "since", "limit", "cursor"]
        .iter()
        .any(|k| a.get(*k).is_some())
    {
        return Err(invalid(
            "Use brief without query, assetId, since or pagination",
        ));
    }
    Ok(())
}

fn blank() -> Value {
    json!({"status":"needs-input","scenarioId":"","scenario":"","layout":"","style":"","color":"",
           "typography":"","interaction":"","applicability":"","tradeoffs":[],"risks":[],
           "constraints":[],"missing":[],"upstreamEvidence":[],"conflicts":[],"dependencies":[],
           "responsive":{"desktop":"","tablet":"","mobile":""},"patch":null})
}

fn missing(out: &mut Value, message: &str) {
    out["status"] = "needs-input".into();
    out["patch"] = Value::Null;
    out["missing"] = json!([message]);
}

fn contains_term(input: &str, tag: &str) -> bool {
    let tag = tag.trim().to_lowercase();
    if tag.chars().count() < 2 {
        return false;
    }
    if tag.is_ascii() {
        input.match_indices(&tag).any(|(p, _)| {
            !input[..p].ends_with(|c: char| c.is_ascii_alphanumeric())
                && !input[p + tag.len()..].starts_with(|c: char| c.is_ascii_alphanumeric())
        })
    } else {
        input.contains(&tag)
    }
}

// Order literal source names ahead of title fragments and tags. Never use
// common words from the guidance body to infer a product scenario.
fn matches_for<'a>(rows: &'a [Value], brief: &str) -> Vec<&'a Value> {
    let choices = rows
        .iter()
        .filter(|s| s["kind"] == "scenario" && s["sourceId"] == "ui-ux-pro-max");
    let input = brief.trim().to_lowercase();
    let matches = |tag: &str| contains_term(&input, tag);
    let mut hits = vec![];
    for s in choices {
        let en = s["title"]["en"].as_str().unwrap_or_default();
        let zh = s["title"]["zh"].as_str().unwrap_or_default();
        let title = matches(en) || matches(zh);
        let fragment = en
            .split(['/', '&', '('])
            .map(str::trim)
            .filter(|v| v.len() >= 4)
            .any(matches)
            || zh
                .split('与')
                .filter(|v| v.chars().count() >= 3)
                .any(matches);
        let tag = array(&s["tags"])
            .iter()
            .any(|v| v.as_str().is_some_and(matches));
        if title || fragment || tag {
            hits.push((!title, !fragment, s));
        }
    }
    // Do not infer a financial dashboard just because the complete title
    // 数据分析看板 also contains its more general shared tag 数据.
    let mut remaining = input.clone();
    for (weak, _, card) in &hits {
        if !weak {
            for lang in ["zh", "en"] {
                if let Some(title) = card["title"][lang].as_str() {
                    remaining = remaining.replace(&title.to_lowercase(), " ");
                }
            }
        }
    }
    hits.retain(|(weak, fragment, card)| {
        !weak
            || !fragment
            || array(&card["tags"])
                .iter()
                .filter_map(Value::as_str)
                .any(|k| remaining.contains(&k.to_lowercase()))
    });
    hits.sort_by_key(|(weak, tag, _)| (*weak, *tag));
    hits.into_iter().map(|(_, _, s)| s).take(3).collect()
}

// Keep the source projection separate from editable project data. A tag can
// improve a match, but never grants a source a new scenario or permission.
fn complements(
    data: &Value,
    scenario: &Value,
    text: &str,
    lang: &str,
    motion: bool,
    layout: Option<&Value>,
) -> Result<Value> {
    let request = text.to_lowercase();
    let mut ranked = Vec::new();
    for row in array(&data["entries"]) {
        let scope = array(&row["appliesTo"]);
        // These two behavior notes also describe an animated trigger, despite their non-motion category.
        if !scope.contains(scenario)
            || (!motion
                && (row["kind"] == "motion"
                    || matches!(
                        row["id"].as_str(),
                        Some("kubai-icons-vue-trigger" | "sakuga-vfx-switch-origin")
                    )))
        {
            continue;
        }
        let hits = array(&row["tags"])
            .iter()
            .filter_map(Value::as_str)
            .filter(|tag| contains_term(&request, tag))
            .count();
        let primary = row["kind"] == "layout";
        // Prefer a concrete match and then a narrower mapping. Preserve
        // catalog order for ties; these are alternatives, not confidence scores.
        ranked.push((std::cmp::Reverse(hits), !primary, scope.len(), row));
    }
    ranked.sort_by_key(|(score, other, breadth, _)| (*score, *other, *breadth));
    if let Some(layout) = layout {
        // Reserve the one layout spot before deduplication and truncation.
        // Fail closed if the selected entry ever becomes ineligible.
        let index = ranked
            .iter()
            .position(|(_, _, _, row)| row["id"] == *layout && row["kind"] == "layout")
            .ok_or_else(|| invalid("Selected layout is unavailable"))?;
        ranked[..=index].rotate_right(1);
    }
    let mut chosen: Vec<Value> = vec![];
    for (_, _, _, row) in ranked {
        if chosen
            .iter()
            .any(|v| v["source"] == row["sourceId"] || v["kind"] == row["kind"])
        {
            continue;
        }
        let mut note = evidence(data, row, lang)?;
        note["kind"] = row["kind"].clone();
        let obj = note
            .as_object_mut()
            .ok_or_else(|| invalid("Invalid source projection"))?;
        for (key, alias) in [("applies", "when"), ("avoid", "counterexample")] {
            if let Some(value) = obj.remove(key) {
                obj.insert(alias.to_owned(), value);
            }
        }
        note["recommendation"] = row["recommendation"][lang].clone();
        if let Some(sections) = row["sections"].as_array() {
            note["sections"] = Value::Array(sections.iter().map(|v| v[lang].clone()).collect());
        }
        for field in ["geometry", "timing"] {
            if let Some(value) = row.get(field) {
                note[field] = value.clone();
            }
        }
        chosen.push(note);
        if chosen.len() == 4 {
            break;
        }
    }
    Ok(Value::Array(chosen))
}

// The same projection serves comparison and explicit selection. Discovery
// never returns an insertable page or row patch, even for one exact match.
pub(super) fn propose(
    a: &Value,
    lang: &str,
    motion_level: &Value,
    adapt: impl Fn(&mut Value) -> Result<()>,
) -> Result<Value> {
    validate(a)?;
    let data = details::catalog()?;
    let rows = array(&data["entries"]);
    let text = required(a, "brief")?;
    let selected = a["scenario"].as_str();
    let mut out = blank();
    out["previewable"] = false.into();
    out["impact"] = "".into();
    let cards = if let Some(key) = selected {
        rows.iter()
            .filter(|v| {
                v["kind"] == "scenario" && v["sourceId"] == "ui-ux-pro-max" && v["id"] == key
            })
            .collect()
    } else {
        matches_for(rows, text)
    };
    let mut candidates = vec![];
    for card in cards {
        let mut choice = outline(data, card, text, lang)?;
        if choice["status"] == "ready" {
            adapt(&mut choice)?;
        }
        if choice["status"] == "ready" {
            let motion = motion_level
                .as_str()
                .is_some_and(|s| matches!(s, "subtle" | "expressive"));
            if !motion {
                choice["interaction"] = t(
                    lang,
                    "遵循项目设置：不启用动效。",
                    "Respect the project setting: motion is off.",
                )
                .into();
            }
            choice["complements"] =
                complements(data, &card["id"], text, lang, motion, a.get("layoutId"))?;
        }
        let new_page = choice["page"].is_object();
        let moving = choice["patch"].is_object();
        choice["previewable"] = (new_page || moving).into();
        choice["impact"] = if new_page {
            t(
                lang,
                "仅新增布局草稿；还需创建业务视图并绑定槽位。",
                "New layout draft only. A business view and slot bindings are still required.",
            )
        } else if moving {
            t(
                lang,
                "仅将所选区块所在行前移，不改业务和主题。",
                "Move the selected row only. Keep business logic and theme.",
            )
        } else {
            t(
                lang,
                "只读建议，不改变当前布局。",
                "Guidance only. No layout change.",
            )
        }
        .into();
        if selected.is_some() {
            return Ok(choice);
        }
        choice["patch"] = Value::Null;
        choice["page"] = Value::Null;
        candidates.push(choice);
    }
    let prompt = match candidates.len() {
        0 => t(
            lang,
            "没有匹配证据，请补充场景或手动选择一个已收录的场景。",
            "No match. Describe the use case or select a catalog scenario.",
        ),
        1 => t(
            lang,
            "匹配到一个场景，请确认是否采用。",
            "One match. Choose it to continue.",
        ),
        _ => t(
            lang,
            "请比较匹配场景并选择其一，或交给 Agent 评估。",
            "Compare the matches and choose one, or ask your agent to evaluate them.",
        ),
    };
    missing(&mut out, prompt);
    out["candidates"] = Value::Array(candidates);
    Ok(out)
}

fn evidence(data: &Value, card: &Value, lang: &str) -> Result<Value> {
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

fn outline(data: &Value, card: &Value, text: &str, lang: &str) -> Result<Value> {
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
            &mut out,
            t(
                lang,
                "场景缺少可核对的布局或配色数据。",
                "Missing layout or palette evidence.",
            ),
        );
        return Ok(out);
    }
    out["scenarioId"] = card["id"].clone();
    out["scenario"] = card["title"][lang].clone();
    out["applicability"] = card["when"][lang].clone();
    out["layout"] = d["pattern"][lang].clone();
    out["style"] = d["style"][lang].clone();
    out["typography"] = d["typography"][lang].clone();
    out["interaction"] = d["effects"][lang].clone();
    out["color"] = format!(
        "{} · {} {} / {} / {} · {} {} / {}",
        required(&d["color"], lang)?,
        t(lang, "主色/次色/强调色", "primary/secondary/accent"),
        required(p, "primary")?,
        required(p, "secondary")?,
        required(p, "accent")?,
        t(lang, "前景/背景", "foreground/background"),
        required(p, "foreground")?,
        required(p, "background")?
    )
    .into();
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
    out["conflicts"] = json!([format!(
        "{} {pair} · {verdict}",
        t(
            lang,
            "上游强调色文字 / 强调底色：",
            "Catalog on-accent / accent:"
        )
    )]);
    out["upstreamEvidence"] = Value::Array(
        [card, contrast, guide, widths]
            .into_iter()
            .map(|v| evidence(data, v, lang))
            .collect::<Result<Vec<_>>>()?,
    );
    if let Some(conditions) = card["conditions"].as_object() {
        for (condition, values) in conditions {
            for name in array(values)
                .iter()
                .filter_map(Value::as_str)
                .filter_map(|s| s.strip_prefix("style:"))
            {
                if get(&format!("uupm-style-{name}")).is_none() {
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
    }
    // A concrete interaction goal can add one relevant guide, never the whole library.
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
    out["status"] = "ready".into();
    Ok(out)
}

pub(super) fn structure(out: &mut Value, p: &Value) -> Result<()> {
    let mut links = Vec::new();
    let regions = p["regions"]
        .as_object()
        .ok_or_else(|| invalid("Missing regions"))?;
    for (name, rows) in regions {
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
    }
    for overlay in array(&p["overlays"]) {
        links.push(format!("overlay: {}", required(overlay, "id")?))
    }
    out["dependencies"] = json!(links);
    for (name, width) in [("desktop", 1280), ("tablet", 768), ("mobile", 375)] {
        let mut groups = vec![];
        for (region, rows) in regions {
            let mut grid = vec![];
            for row in array(rows) {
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
            }
            groups.push(format!("{region}: {}", grid.join(" → ")));
        }
        out["responsive"][name] = format!("{width}px · {}", groups.join(" / ")).into();
    }
    Ok(())
}

// Only project an admitted section sequence, after explicit scenario selection.
// Slot IDs come from stable source keys or the reviewed English section names.
// Never interpret body text as components, commands, or business logic.
fn section_rows(entry: &Value) -> Option<Vec<Value>> {
    let parts = array(&entry["sections"]);
    if entry["kind"] != "layout" || !(2..=8).contains(&parts.len()) {
        return None;
    }
    if let Some(geometry) = entry.get("geometry") {
        // The project grid cannot span two rows. Keep the full-width activity
        // row and metric pairs, but lift the two-row trend above both pairs.
        let cells = geometry.as_array()?;
        if entry["id"] != "meta-astryx-dashboard"
            || entry["sourceId"] != "meta-astryx"
            || parts.len() != 6
            || cells.len() != 6
        {
            return None;
        }
        let mut blocks = Vec::new();
        for (cell, (cols, rows)) in
            cells
                .iter()
                .zip([(2, 2), (1, 1), (1, 1), (1, 1), (1, 1), (4, 1)])
        {
            if cell["cols"] != cols || cell["rows"] != rows {
                return None;
            }
            let id = crate::registry::slug(&cell["key"]).ok()?;
            blocks.push(json!({"id":id,"span":if cols == 1 { 6 } else { 12 }}));
        }
        return Some(vec![
            json!({"grid":"12","blocks":[blocks[0]]}),
            json!({"grid":"6+6","blocks":&blocks[1..3]}),
            json!({"grid":"6+6","blocks":&blocks[3..5]}),
            json!({"grid":"12","blocks":[blocks[5]]}),
        ]);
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

// The alternative is never the main page/patch. An existing project may only
// permute *whole* matching rows; no insertion, grouping, guessing or rebinding.
pub(super) fn layout_option(out: &mut Value, page: &Value, lang: &str, fresh: bool) -> Result<()> {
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
            return Ok(());
        };
        if ordered == actual {
            out["layoutNote"] = t(
                lang,
                "现有主区已按此结构排列，无需更改。",
                "The main section already matches this structure.",
            )
            .into();
            return Ok(());
        }
        rows = ordered;
    }
    let mut preview = page.clone();
    preview["regions"]["main"] = rows.into();
    let adaptation = if entry.get("geometry").is_some() {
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
    };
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

pub(super) fn existing(s: &Store, b: &Value, a: &Value) -> Result<Value> {
    let page_id = required(a, "pageId")?;
    let page = page(b, page_id)?;
    let lang = language(b, a);
    let rev = studio::revision(s, b)?;
    if a.get("base").is_some_and(|v| v != rev.as_str()) {
        return Err(studio::stale());
    }
    crate::compose::validate_pages(array(&b["pages"]), &b["routeTransitions"]).map_err(invalid)?;
    let retired = super::retired(&s.root)?;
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
        if let Some(priority) = a["priority"].as_str() {
            let rows = proposed["regions"]["main"]
                .as_array_mut()
                .ok_or_else(|| invalid("No main region"))?;
            let index = rows
                .iter()
                .position(|row| array(&row["blocks"]).iter().any(|v| v["id"] == priority))
                .ok_or_else(|| invalid("Select an existing block in main"))?;
            if out["status"] == "ready" && index > 0 && !retired {
                if b["target"] != "vue3" || page["bindingPending"] == true {
                    missing(
                        out,
                        t(
                            lang,
                            "只读参考：需要已绑定业务槽位的 Vue 页面。",
                            "Read only: use a Vue page with bound slots.",
                        ),
                    );
                } else if rows.len() > 64 || serde_json::to_vec(rows)?.len() > 24 * 1024 {
                    missing(
                        out,
                        t(
                            lang,
                            "页面内容过多，请手动调整顺序。",
                            "Too many rows. Review the order manually.",
                        ),
                    );
                } else {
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
            }
        }
        structure(out, &proposed)?;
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
    })?;
    if a.get("scenario").is_some()
        && a.get("priority").is_none()
        && !retired
        && b["target"] == "vue3"
        && page["bindingPending"] != true
        && serde_json::to_vec(&page["regions"]["main"])?.len() <= 24 * 1024
    {
        layout_option(&mut out, page, lang, false)?;
    } else if a.get("layoutId").is_some() && out["status"] == "ready" {
        out["layoutNote"] = t(
            lang,
            "仅供参考：此页面不支持自动调整行序，未更改任何内容。",
            "Reference only: this page does not support automatic row changes. Nothing changed.",
        )
        .into();
    }
    out["revision"] = json!(rev);
    out["pageId"] = json!(page_id);
    if brief(&s.root)? != *b || studio::revision(s, b)? != rev {
        return Err(studio::stale());
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mapped_layout_sections_form_valid_distinct_slots() {
        let data = details::catalog().unwrap();
        let layouts = array(&data["entries"])
            .iter()
            .filter(|v| v["kind"] == "layout" && !array(&v["appliesTo"]).is_empty());
        let mut ids = std::collections::BTreeSet::new();
        let mut scenarios = std::collections::BTreeSet::new();
        for entry in layouts {
            let rows = section_rows(entry).unwrap();
            assert!(ids.insert(entry["id"].as_str().unwrap()));
            let page = json!({"id":"test","route":"/test","view":"src/views/Test.vue",
                "regions":{"main":rows},"overlays":[]});
            crate::compose::validate_page(&page).unwrap();
            assert_eq!(
                rows.iter()
                    .map(|r| array(&r["blocks"]).len())
                    .sum::<usize>(),
                array(&entry["sections"]).len()
            );
            for scenario in array(&entry["appliesTo"]) {
                scenarios.insert(scenario.as_str().unwrap());
                let pick = json!({"brief":"xqz","scenario":scenario,"layoutId":entry["id"]});
                validate(&pick).unwrap();
                let notes =
                    complements(data, scenario, "xqz", "en", false, pick.get("layoutId")).unwrap();
                assert_eq!(notes[0]["id"], entry["id"]);
                let mut out = json!({"status":"ready","scenarioId":scenario,
                    "complements":[{"id":entry["id"],"kind":"layout"}]});
                layout_option(&mut out, &page, "en", true).unwrap();
                let option = &out["layoutOption"];
                assert_eq!(option["rows"], json!(rows));
                assert_eq!(option["requiresChoice"], true);
                assert!(option["adaptation"].is_string() && option["impact"].is_string());
                for width in ["desktop", "tablet", "mobile"] {
                    assert!(option["responsive"][width].is_string());
                }
            }
        }
        assert_eq!(ids.len(), 16);
        assert_eq!(scenarios.len(), 24);
    }

    #[test]
    fn project_scope_and_brief_bound_credited_alternatives() {
        let data = details::catalog().unwrap();
        let lookup = |scenario: &str, goal: &str, motion: bool| {
            complements(data, &json!(scenario), goal, "en", motion, None).unwrap()
        };
        let dashboard = lookup("uupm-scenario-7", "weekly trend, hover", true);
        let rows = array(&dashboard);
        let grid = rows.iter().find(|r| r["source"] == "meta-astryx").unwrap();
        assert_eq!(grid["geometry"][0]["cols"], 2);
        assert_eq!(grid["geometry"][5]["cols"], 4);
        assert_eq!(array(&grid["sections"]).len(), 6);
        assert!(
            rows.iter()
                .any(|r| r["id"] == "uupm-motion-2" && r["timing"]["trigger"] == "hover")
        );
        assert!(
            rows.iter()
                .any(|r| r["source"] == "unslop" && r["license"] == "CC-BY-4.0")
        );
        let docs = lookup("uupm-scenario-30", "FAQ accordion and dashboard", false);
        assert!(array(&docs).iter().any(|r| r["id"] == "mwg-accordion"));
        assert!(array(&docs).iter().any(|r| r["id"] == "uupm-layout-16"));
        assert!(!array(&docs).iter().any(|r| r["source"] == "meta-astryx"));
        let form = lookup(
            "uupm-scenario-189",
            "Keyboard combobox and drag handle",
            true,
        );
        assert!(array(&form).iter().any(|r| r["id"] == "reka-ui-keyboard"));
        assert!(array(&form).iter().any(|r| r["id"] == "motion-v-handle"));
        assert!(array(&lookup("uupm-scenario-9999", "dashboard", true)).is_empty());
    }

    #[test]
    fn comparison_never_enables_motion_or_invents_unmapped_sources() {
        for level in ["none", "unregistered"] {
            let result = propose(
                &json!({"brief":"Design System switch", "scenario":"uupm-scenario-17"}),
                "en",
                &json!(level),
                |_| Ok(()),
            )
            .unwrap();
            assert_eq!(result["status"], "ready");
            assert!(
                result["interaction"]
                    .as_str()
                    .unwrap()
                    .contains("motion is off")
            );
            assert!(
                !array(&result["complements"])
                    .iter()
                    .any(|v| v["kind"] == "motion" || v["id"] == "sakuga-vfx-switch-origin")
            );
        }
        for lang in ["zh", "en"] {
            let value = propose(
                &json!({"brief":"Analytics Dashboard and Knowledge Base hover glass"}),
                lang,
                &json!("none"),
                |_| Ok(()),
            )
            .unwrap();
            assert_eq!(array(&value["candidates"]).len(), 2);
            for choice in array(&value["candidates"]) {
                let matches = array(&choice["complements"]);
                assert!((1..=4).contains(&matches.len()));
                for row in matches {
                    assert_ne!(row["kind"], "motion");
                    assert_ne!(row["source"], "bilal-liquid-glass");
                    assert!(row.get("timing").is_none());
                    assert!(
                        required(row, "url")
                            .unwrap()
                            .contains(required(row, "ref").unwrap())
                    );
                    assert!(required(row, "license").is_ok());
                }
                assert!(choice["patch"].is_null() && choice["page"].is_null());
            }
        }
    }
}

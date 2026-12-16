use super::*;
pub(super) fn contains_term(input: &str, tag: &str) -> bool {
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
pub(super) fn matches_for<'a>(rows: &'a [Value], brief: &str) -> Vec<&'a Value> {
    let choices = rows
        .iter()
        .filter(|s| s["kind"] == "scenario" && s["sourceId"] == "ui-ux-pro-max");
    let input = brief.trim().to_lowercase();
    let matches = |tag: &str| contains_term(&input, tag);
    let mut hits: Vec<_> = choices.filter_map(|s| score(s, matches)).collect();
    // Do not infer a financial dashboard just because the complete title
    // 数据分析看板 also contains its more general shared tag 数据.
    let mut remaining = input.clone();
    for (_, _, card) in hits.iter().filter(|(weak, _, _)| !weak) {
        for title in ["zh", "en"]
            .into_iter()
            .filter_map(|lang| card["title"][lang].as_str())
        {
            remaining = remaining.replace(&title.to_lowercase(), " ");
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

fn score(s: &Value, matches: impl Fn(&str) -> bool + Copy) -> Option<(bool, bool, &Value)> {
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
    (title || fragment || tag).then_some((!title, !fragment, s))
}
// Keep the source projection separate from editable project data. A tag can
// improve a match, but never grants a source a new scenario or permission.
pub(super) fn complements(
    data: &Value,
    scenario: &Value,
    text: &str,
    lang: &str,
    motion: bool,
    layout: Option<&Value>,
) -> Result<Value> {
    let mut ranked = ranked(data, scenario, text, motion);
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
        chosen.push(note(data, row, lang)?);
        if chosen.len() == 4 {
            break;
        }
    }
    Ok(Value::Array(chosen))
}

fn ranked<'a>(
    data: &'a Value,
    scenario: &Value,
    text: &str,
    motion: bool,
) -> Vec<(std::cmp::Reverse<usize>, bool, usize, &'a Value)> {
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
    ranked
}
fn note(data: &Value, row: &Value, lang: &str) -> Result<Value> {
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
    Ok(note)
}

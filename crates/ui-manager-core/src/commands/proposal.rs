//! Read-only adaptation of reviewed catalog entries. For existing pages,
//! propose only permutations of whole rows, never a project edit.
use super::*;

mod existing;
mod layout;
mod outline;
mod rank;
#[cfg(test)]
mod tests;
pub(super) use existing::existing;
use layout::section_rows;
pub(super) use layout::{layout_option, structure};
use outline::{evidence, outline};
use rank::{complements, contains_term, matches_for};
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
    validate_layout(a)?;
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

fn validate_layout(a: &Value) -> Result<()> {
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
            supplement(&mut choice, data, a, lang, motion_level)?;
        }
        impact(&mut choice, lang);
        if selected.is_some() {
            return Ok(choice);
        }
        choice["patch"] = Value::Null;
        choice["page"] = Value::Null;
        candidates.push(choice);
    }
    comparison(candidates, text, lang)
}
fn comparison(candidates: Vec<Value>, text: &str, lang: &str) -> Result<Value> {
    let mut out = blank();
    out["previewable"] = false.into();
    out["impact"] = "".into();
    if candidates.is_empty() {
        out["relatedGuidance"] = details::related(text, lang)?;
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

fn supplement(
    choice: &mut Value,
    data: &Value,
    a: &Value,
    lang: &str,
    motion_level: &Value,
) -> Result<()> {
    let text = required(a, "brief")?;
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
    choice["complements"] = complements(
        data,
        &choice["scenarioId"],
        text,
        lang,
        motion,
        a.get("layoutId"),
    )?;
    Ok(())
}
fn impact(choice: &mut Value, lang: &str) {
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
}

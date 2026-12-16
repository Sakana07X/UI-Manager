use super::*;
// A literal field name is evidence only if the phrase appears there. Cross-field
// terms and synonym matches retain the less specific FTS5 attribution.
fn matched_by(card: &Value, query: &str) -> &'static str {
    fn contains(v: &Value, needle: &str) -> bool {
        match v {
            Value::String(s) => s.to_lowercase().contains(needle),
            Value::Array(items) => items.iter().any(|x| contains(x, needle)),
            Value::Object(fields) => fields.values().any(|x| contains(x, needle)),
            _ => false,
        }
    }
    let needle = query.trim().to_lowercase();
    [
        "id",
        "tags",
        "title",
        "when",
        "recommendation",
        "counterexample",
        "design",
        "sections",
        "timing",
        "sourceId",
    ]
    .into_iter()
    .find(|key| contains(&card[*key], &needle))
    .unwrap_or("fts5")
}

fn document(entry: &Value) -> Value {
    json!({
        "kind":"knowledge","id":entry["id"],"pack":entry["sourceId"],"title":entry["title"],
        "summary":entry["when"],"tags":[entry["tags"],entry["sourceId"],entry["sourceCategory"],entry["sourceCategoryLabel"]],
        "body":[entry["design"],entry["recommendation"],entry["counterexample"],entry["sections"],entry["timing"]]
    })
}
fn ranked(entries: &[&'static Value], query: &str) -> Result<Vec<&'static Value>> {
    let docs: Vec<_> = entries.iter().map(|entry| document(entry)).collect();
    let index = SearchIndex::memory(&docs).map_err(invalid)?;
    let mut rows = lookup(&index, entries, query)?;
    // SearchIndex caps a single response at 256. Exhaust remaining entries only on saturation.
    if rows.len() == 256 && entries.len() > 256 {
        let rest = entries
            .iter()
            .copied()
            .filter(|v| !rows.iter().any(|r| r["id"] == v["id"]))
            .collect::<Vec<_>>();
        rows.extend(ranked(&rest, query)?);
    }
    if let Some(at) = rows.iter().position(|v| v["id"] == query) {
        rows[..=at].rotate_right(1);
    }
    Ok(rows)
}
fn lookup(
    index: &SearchIndex,
    entries: &[&'static Value],
    query: &str,
) -> Result<Vec<&'static Value>> {
    index
        .query(query, Some("knowledge"), entries.len())
        .map_err(invalid)?
        .iter()
        .map(|hit| {
            entries
                .iter()
                .copied()
                .find(|v| v["id"] == hit["id"])
                .ok_or_else(|| invalid("Missing knowledge entry"))
        })
        .collect()
}
fn summary(item: &Value, query: &str, lang: &str) -> Value {
    json!({"id":item["id"],"kind":item["kind"],"title":item["title"][lang],
    "when":item["when"][lang],"source":item["sourceId"],"category":item["sourceCategory"],"categoryType":"topic",
    "matchedBy":matched_by(item,query)})
}
pub fn decisions(store: &Store, brief: &Value, a: &Value) -> Result<Value> {
    let query = required(a, "query")?;
    let lang = language(brief, a);
    let entries = array(&catalog()?["entries"]);
    let rows = ranked(&entries.iter().collect::<Vec<_>>(), query)?
        .iter()
        .map(|v| summary(v, query, lang))
        .collect::<Vec<_>>();
    let scope = json!([
        "knowledge",
        store.id,
        a["pageId"],
        brief["target"],
        lang,
        query
    ]);
    paginate(a, &rows, &scope, 2)
}

pub(super) fn framework(item: &Value) -> &'static str {
    let source = item["sourceId"].as_str().unwrap_or_default();
    if matches!(source, "reka-ui" | "motion-v") {
        return "vue";
    }
    source
        .split('-')
        .find_map(|word| match word {
            "vue" => Some("vue"),
            "react" => Some("react"),
            "svelte" => Some("svelte"),
            _ => None,
        })
        .unwrap_or("web")
}
fn supports(item: &Value, fw: &str) -> bool {
    if fw == "css" {
        return matches!(
            item["kind"].as_str(),
            Some("style" | "material" | "motion" | "layout")
        ) || ["tags", "title", "recommendation", "sourceKey"]
            .iter()
            .any(|k| item[*k].to_string().to_lowercase().contains("css"));
    }
    let target = framework(item);
    target == "web" || target == fw
}
fn validate_search(entries: &[Value], a: &Value, query: &str) -> Result<()> {
    if query.len() > 256 || query.chars().any(char::is_control) {
        return Err(invalid(
            "Expected a single-line query up to 256 UTF-8 bytes",
        ));
    }
    if a["limit"].as_u64().is_some_and(|n| n > 20) {
        return Err(invalid("Expected limit 1–20"));
    }
    if a["framework"]
        .as_str()
        .is_some_and(|v| !matches!(v, "web" | "vue" | "react" | "svelte" | "css"))
    {
        return Err(invalid(
            "Unknown framework. Use web, vue, react, svelte or css",
        ));
    }
    for (key, field) in [("source", "sourceId"), ("kind", "kind")] {
        if a.get(key)
            .is_some_and(|v| !entries.iter().any(|row| row[field] == *v))
        {
            return Err(invalid(format!("Unknown knowledge {key}")));
        }
    }
    Ok(())
}
pub(super) fn knowledge_search(workspace: &Path, lang: &str, a: &Value) -> Result<Value> {
    let entries = array(&catalog()?["entries"]);
    let query = required(a, "query")?;
    validate_search(entries, a, query)?;
    let selected = entries
        .iter()
        .filter(|v| a.get("source").is_none_or(|s| v["sourceId"] == *s))
        .filter(|v| a.get("kind").is_none_or(|k| v["kind"] == *k))
        .filter(|v| a["framework"].as_str().is_none_or(|fw| supports(v, fw)))
        .collect::<Vec<_>>();
    let mut rows = Vec::new();
    for item in ranked(&selected, query)? {
        let mut row = summary(item, query, lang);
        row["frameworks"] = json!([framework(item)]);
        row["recommendation"] = item["recommendation"][lang].clone();
        row["url"] = item["url"].clone();
        row["license"] = source(item)?["license"].clone();
        rows.push(row);
    }
    let scope = json!([
        "knowledge search",
        workspace.to_string_lossy(),
        lang,
        query,
        a["source"],
        a["kind"],
        a["framework"]
    ]);
    paginate(a, &rows, &scope, 5)
}
pub(in crate::commands) fn related(text: &str, lang: &str) -> Result<Value> {
    let keywords = terms(text);
    if keywords.is_empty() && !text.chars().any(|c| !c.is_ascii() && c.is_alphanumeric()) {
        return Ok(json!([]));
    }
    let entries = array(&catalog()?["entries"]).iter().collect::<Vec<_>>();
    let docs = entries.iter().map(|v| document(v)).collect::<Vec<_>>();
    let index = SearchIndex::memory(&docs).map_err(invalid)?;
    let mut hits = lookup(&index, &entries, text)?;
    if hits.is_empty() {
        hits = partial_matches(&index, &entries, keywords)?;
    }
    let mut seen = std::collections::BTreeSet::new();
    let notes = hits
        .into_iter()
        .filter(|v| seen.insert(v["sourceId"].as_str()))
        .take(5)
        .map(|v| {
            json!({"id":v["id"],"kind":v["kind"],"source":v["sourceId"],
                "title":v["title"][lang],"recommendation":v["recommendation"][lang]})
        })
        .collect();
    Ok(Value::Array(notes))
}
// The full brief is ANDed. Prefer literal tags and titles when only parts match.
fn partial_matches(
    index: &SearchIndex,
    entries: &[&'static Value],
    keywords: Vec<String>,
) -> Result<Vec<&'static Value>> {
    let mut matches = Vec::new();
    for term in keywords {
        let hits = lookup(index, entries, &term)?;
        for item in hits.iter().take(8) {
            let exact = matches!(matched_by(item, &term), "id" | "tags" | "title");
            matches.push((!exact, hits.len(), *item));
        }
    }
    matches.sort_by_key(|(weak, count, _)| (*weak, *count));
    Ok(matches.into_iter().map(|(_, _, v)| v).collect())
}
fn terms(text: &str) -> Vec<String> {
    const STOP_WORDS: &str = "a an the and or of to in on for with by at from as is are be this that it
        am was were been being these those its but if so not into over under about between
        do does did have has had can could would should will i we you he she they my our your their";
    let mut terms = vec![];
    for word in text
        .split(|c: char| !c.is_alphanumeric())
        .filter(|s| s.chars().count() > 1)
        .filter(|s| {
            !STOP_WORDS
                .split_whitespace()
                .any(|w| w.eq_ignore_ascii_case(s))
        })
    {
        if word.is_ascii() {
            terms.push(word.to_lowercase());
        } else {
            terms.extend(
                word.chars()
                    .collect::<Vec<_>>()
                    .windows(2)
                    .map(|pair| pair.iter().collect::<String>()),
            );
        }
    }
    terms.dedup();
    terms.truncate(24);
    terms
}

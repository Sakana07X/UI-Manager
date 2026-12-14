//! SQLite FTS5 over visible assets. Store the searchable text separately from the compact hit.
use crate::registry::text;
use rusqlite::{Connection, TransactionBehavior, params};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{collections::BTreeSet, path::Path};

pub struct SearchIndex(Connection);

fn words(input: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut word = String::new();
    let mut han = None;
    let mut lower = false;
    for ch in input.chars().chain([' ']) {
        let cjk = matches!(ch,'\u{3400}'..='\u{9fff}'|'\u{20000}'..='\u{2fa1f}');
        if (cjk || !ch.is_alphanumeric() || (ch.is_uppercase() && lower)) && !word.is_empty() {
            out.push(std::mem::take(&mut word));
        }
        if cjk {
            if let Some(prev) = han {
                out.push(format!("{prev}{ch}"));
            }
            out.push(ch.to_string());
            han = Some(ch);
        } else {
            han = None;
            if ch.is_alphanumeric() {
                word.extend(ch.to_lowercase());
            }
        }
        lower = ch.is_lowercase();
    }
    out
}

fn flatten(v: &Value) -> String {
    match v {
        Value::String(s) => s.clone(),
        Value::Array(a) => a.iter().map(flatten).collect::<Vec<_>>().join(" "),
        Value::Object(o) => o.values().map(flatten).collect::<Vec<_>>().join(" "),
        _ => String::new(),
    }
}

// Expand at index time. Query terms are still ANDed, so an unrelated Chinese character cannot
// turn a specific query into a hit just because another character matched.
fn expand(terms: &str) -> String {
    let mut set: BTreeSet<_> = words(terms).into_iter().collect();
    for group in [
        "search find lookup 搜索 查找 检索",
        "orders order 订单",
        "list 列表",
        "filter 筛选",
        "slide horizontal 水平 滑动 推进",
        "fade 淡入 淡出 淡化",
        "transition 切换 转场",
        "motion animation 动效 动画",
        "settings preferences 设置",
        "dashboard analytics 仪表盘 总览",
        "auth login 登录",
        "form 表单",
        "documentation docs 文档",
        "landing 落地",
        "create add plus 新建 新增 添加",
        "trash delete remove 删除",
        "back 返回",
    ] {
        let tokens = words(group);
        if tokens
            .iter()
            .any(|key| key.chars().count() > 1 && set.contains(key))
        {
            set.extend(tokens);
        }
    }
    set.into_iter().collect::<Vec<_>>().join(" ")
}

fn documents(asset: &Value) -> Result<Vec<Value>, String> {
    let kind = text(&asset["kind"])?;
    let id = text(&asset["id"])?;
    let mut doc = json!({"id":id,"kind":kind,"pack":asset["pack"],"title":asset["title"],
        "summary":asset["summary"],"tags":asset["tags"],"version":asset["version"]});
    if kind != "icon" {
        return Ok(vec![doc]);
    }
    if asset["prefix"] == "demo" {
        return Ok(vec![]);
    }
    let mut docs = Vec::new();
    for (name, icon) in asset["icons"].as_object().ok_or("missing glyph map")? {
        doc["id"] = json!(format!("{id}:{name}"));
        doc["aliases"] = icon["aliases"].clone();
        doc["prefix"] = json!(id);
        docs.push(doc.clone());
    }
    Ok(docs)
}

impl SearchIndex {
    pub fn memory(assets: &[Value]) -> Result<Self, String> {
        let mut index = Self(Connection::open_in_memory().map_err(|e| e.to_string())?);
        index.refresh(assets)?;
        Ok(index)
    }
    pub fn open(path: &Path, assets: &[Value]) -> Result<Self, String> {
        let mut index = Self(Connection::open(path).map_err(|e| e.to_string())?);
        index
            .0
            .execute_batch("PRAGMA busy_timeout=3000; PRAGMA journal_mode=WAL;")
            .map_err(|e| e.to_string())?;
        index.refresh(assets)?;
        Ok(index)
    }
    /// Readers keep seeing the previous complete generation until both data and digest commit.
    pub fn refresh(&mut self, assets: &[Value]) -> Result<(), String> {
        let bytes = serde_json::to_vec(assets).map_err(|e| e.to_string())?;
        let digest = format!("v1:{:x}", Sha256::digest(bytes));
        let tx = self
            .0
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|e| e.to_string())?;
        tx.execute_batch("CREATE TABLE IF NOT EXISTS search_revision (revision TEXT PRIMARY KEY);
            CREATE VIRTUAL TABLE IF NOT EXISTS asset_terms USING fts5(
            tags, title, summary, body, kind UNINDEXED, id UNINDEXED, hit UNINDEXED, tokenize='unicode61');")
            .map_err(|e|format!("SQLite FTS5 unavailable: {e}"))?;
        let current: bool = tx
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM search_revision WHERE revision=?1)",
                [&digest],
                |r| r.get(0),
            )
            .map_err(|e| e.to_string())?;
        if !current {
            tx.execute_batch("DELETE FROM asset_terms; DELETE FROM search_revision;")
                .map_err(|e| e.to_string())?;
            let mut insert = tx
                .prepare("INSERT INTO asset_terms VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)")
                .map_err(|e| e.to_string())?;
            for asset in assets {
                for doc in documents(asset)? {
                    let kind = text(&doc["kind"])?;
                    let id = text(&doc["id"])?;
                    let tags = format!(
                        "{} {} {kind} {id}",
                        flatten(&doc["tags"]),
                        flatten(&doc["aliases"])
                    );
                    let mut body = String::new();
                    for field in [
                        "recommendation",
                        "counterexample",
                        "pages",
                        "levels",
                        "checks",
                        "entry",
                        "usage",
                        "body",
                        "content",
                    ] {
                        body.push(' ');
                        body.push_str(&flatten(&asset[field]));
                    }
                    insert
                        .execute(params![
                            expand(&tags),
                            expand(&flatten(&doc["title"])),
                            expand(&flatten(&doc["summary"])),
                            expand(&body),
                            kind,
                            id,
                            doc.to_string()
                        ])
                        .map_err(|e| e.to_string())?;
                }
            }
            tx.execute("INSERT INTO search_revision VALUES (?1)", [digest])
                .map_err(|e| e.to_string())?;
        }
        tx.commit().map_err(|e| e.to_string())
    }
    pub fn query(
        &self,
        query: &str,
        kind: Option<&str>,
        limit: usize,
    ) -> Result<Vec<Value>, String> {
        if query.len() > 1024 {
            return Err("query exceeds 1024 bytes".into());
        }
        let terms = words(query);
        if terms.is_empty() || limit == 0 {
            return Ok(Vec::new());
        }
        let query = terms
            .into_iter()
            .map(|term| {
                // Across a word boundary, e.g. 订单|筛选, the middle bigram may not be present.
                // Keep its BM25 bonus where available but never require it to cross fields.
                let mut chars = term.chars();
                if let (
                    Some(a @ '\u{3400}'..='\u{9fff}'),
                    Some(b @ '\u{3400}'..='\u{9fff}'),
                    None,
                ) = (chars.next(), chars.next(), chars.next())
                {
                    format!("(\"{term}\" OR (\"{a}\" AND \"{b}\"))")
                } else {
                    format!("\"{term}\"")
                }
            })
            .collect::<Vec<_>>()
            .join(" AND ");
        let mut stmt=self.0.prepare("SELECT hit FROM asset_terms WHERE asset_terms MATCH ?1
            AND (?2 IS NULL OR kind=?2) ORDER BY bm25(asset_terms, 12.0, 8.0, 4.0, 1.0), id, rowid LIMIT ?3")
            .map_err(|e|e.to_string())?;
        let rows = stmt
            .query_map(params![query, kind, limit.min(256)], |r| {
                r.get::<_, String>(0)
            })
            .map_err(|e| e.to_string())?;
        rows.map(|row| {
            serde_json::from_str(&row.map_err(|e| e.to_string())?).map_err(|e| e.to_string())
        })
        .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn actual_fts_unicode_aliases_and_separate_kinds() {
        let mut assets = crate::registry::fixture();
        assets.push(
            json!({"kind":"component","pack":"core","id":"ui-input","title":{"en":"FilterInput"}}),
        );
        // Synthetic FTS records are not part of the shipping registry.
        assets.extend([
            json!({"kind":"recipe","id":"fixture-orders","title":{"zh":"订单筛选","en":"Filter orders"}}),
            json!({"kind":"transition","id":"fixture-slide","tags":["水平滑动","slide-x"]}),
            json!({"kind":"motion","id":"fixture-spring","tags":["springs"]}),
            json!({"kind":"knowledge","id":"fixture-table","title":{"en":"Responsive table"}}),
        ]);
        let index = SearchIndex::memory(&assets).unwrap();
        for (q, kind, id) in [
            ("订单筛选", "recipe", "fixture-orders"),
            ("filterOrders", "recipe", "fixture-orders"),
            ("水平滑动", "transition", "fixture-slide"),
            ("slide-x", "transition", "fixture-slide"),
            ("查找", "icon", "lucide:search"),
            ("lucide search", "icon", "lucide:search"),
            ("filter-input", "component", "ui-input"),
            ("springs", "motion", "fixture-spring"),
            ("responsive table", "knowledge", "fixture-table"),
        ] {
            let hits = index.query(q, Some(kind), 50).unwrap();
            assert!(hits.iter().any(|a| a["id"] == id), "{q}: {hits:?}");
        }
        assert!(index.query("\"*()", None, 10).unwrap().is_empty());
        assert!(
            index
                .query("订单不存在", Some("recipe"), 10)
                .unwrap()
                .is_empty()
        );
    }
    #[test]
    fn wal_refresh_rolls_back_and_reopens() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("test.sqlite");
        let assets = [json!({"id":"a","kind":"recipe","title":{"en":"Alpha"}})];
        let mut index = SearchIndex::open(&path, &assets).unwrap();
        let mode: String = index
            .0
            .query_row("PRAGMA journal_mode", [], |r| r.get(0))
            .unwrap();
        assert_eq!(mode, "wal");
        assert!(
            index
                .refresh(&[json!({"kind":"recipe","id":"b"}), Value::Null])
                .is_err()
        );
        assert_eq!(index.query("alpha", None, 1).unwrap().len(), 1);
        drop(index);
        let index = SearchIndex::open(&path, &[]).unwrap();
        assert!(index.query("alpha", None, 1).unwrap().is_empty());
    }
}

//! Real CLI, isolated projects and task records. No user registry or external sources.
use serde_json::{Value, json};
use std::{fs, path::Path};
use tempfile::TempDir;

const EXE: &str = env!("CARGO_BIN_EXE_ui-manager");
struct Project(TempDir);
impl Project {
    fn new(target: &str) -> Self {
        let temp = tempfile::Builder::new()
            .prefix("knowledge-")
            .tempdir_in(Path::new(EXE).parent().unwrap())
            .unwrap();
        fs::create_dir(temp.path().join("app")).unwrap();
        let p = Self(temp);
        p.call(&["new", "--target", target], 0);
        p
    }
    fn context(&self, task: &str, lang: &str, extra: &[&str]) -> Value {
        let mut args = vec!["context", "--task", task, "--lang", lang];
        args.extend_from_slice(extra);
        self.call(&args, 0)
    }
    fn call(&self, args: &[&str], status: i32) -> Value {
        let out = ui_manager_core::captured_command(EXE)
            .args(args)
            .arg("--json")
            .current_dir(self.0.path().join("app"))
            .env("UI_MANAGER_HOME", self.0.path().join("state"))
            .output()
            .unwrap();
        assert_eq!(out.status.code(), Some(status), "{args:?}: {out:?}");
        let bytes = if status == 0 {
            assert!(out.stderr.is_empty());
            out.stdout
        } else {
            assert!(out.stdout.is_empty());
            out.stderr
        };
        let text = String::from_utf8(bytes).unwrap();
        for private in [
            "sourceUrl",
            "upstreamRef",
            "private.invalid",
            "sources.yaml",
            "sync-lock.json",
        ] {
            assert!(!text.contains(private), "{args:?}: {text}");
        }
        serde_json::from_str(&text).unwrap()
    }
}
#[test]
fn search_to_detail_is_on_demand_and_scoped() {
    for (target, lang, query, expected) in [
        ("html", "zh", "表格 手机", "手机表格"),
        ("vue3", "en", "responsive table", "Table Handling"),
    ] {
        let p = Project::new(target);
        let base = p.call(&["context", "--page", "home", "--lang", lang], 0);
        let task = base["task"].as_str().unwrap();
        let stats = || p.call(&["stats", "--task", task, "--lang", lang], 0);
        let before = stats();
        assert!(base.get("items").is_none() && base.get("source").is_none());
        let hits = p.context(task, lang, &["--query", query]);
        let row = &hits["items"][0];
        assert_eq!(row["id"], "uupm-ux-71");
        assert_eq!(row["title"], expected);
        assert_eq!(row["source"], "ui-ux-pro-max");
        assert!(row["matchedBy"].is_string());
        let id = row["id"].as_str().unwrap();
        let detail = p.context(task, lang, &["--asset", id]);
        assert_eq!(detail["source"], "ui-ux-pro-max");
        assert!(detail["when"].is_string());
        assert_eq!(detail["when"], row["when"]);
        let fields = "recommendation license counterexample url ref sourceKey";
        for k in fields.split_whitespace() {
            assert!(detail[k].is_string());
        }
        let after = stats();
        assert_eq!(before["context"], after["context"]);
        assert!(after["results"].as_u64().unwrap() > before["results"].as_u64().unwrap());
        let rev = base["rev"].as_str().unwrap();
        assert_eq!(
            p.context(task, lang, &["--since", rev])["mode"],
            "unchanged"
        );
    }
}
#[test]
fn search_validates_parameters_and_cursor() {
    let p = Project::new("html");
    for extra in [
        &["--asset", "responsive-table"][..],
        &["--since", "r0"],
        &["--limit", "6"],
    ] {
        let mut args = vec!["context", "--page", "home", "--query", "表格"];
        args.extend_from_slice(extra);
        assert_eq!(p.call(&args, 1)["code"], "INVALID_ARGUMENT");
    }
    assert_eq!(
        p.call(&["context", "--page", "no-page", "--query", "表格"], 1)["code"],
        "INVALID_ARGUMENT"
    );
    let first = p.call(
        &[
            "context", "--page", "home", "--query", "导航", "--limit", "1",
        ],
        0,
    );
    let task = first["task"].as_str().unwrap();
    let cursor = first["cursor"].as_str().unwrap();
    let next = |query, status| {
        let args = [
            "context", "--task", task, "--query", query, "--cursor", cursor, "--limit", "1",
        ];
        p.call(&args, status)
    };
    assert_ne!(first["items"][0]["id"], next("导航", 0)["items"][0]["id"]);
    assert_eq!(next("表格", 2)["code"], "STALE_CURSOR");
    let direct = p.call(&["context", "--page", "home", "--query", "表格"], 0);
    assert_eq!(direct["items"][0]["matchedBy"], "tags");
    for query in ["unknown-topic-314159", "not-found-test-217"] {
        let replies = p.call(&["context", "--page", "home", "--query", query], 0);
        assert_eq!(replies["items"], json!([]));
        assert_eq!(replies["complete"], true);
    }
}
#[test]
fn removed_ids_never_supply_upstream_guidance() {
    let p = Project::new("html");
    let ids = "bottom-tabs confirm-action disclosure empty-results field-help interrupt-motion
        metric-wrap missing-values partial-failure press-state reading-width responsive-table
        return-to-list row-menu save-feedback search-select side-editor step-navigation
        submit-once tab-indicator unsaved-edits validation";
    for id in ids.split_whitespace() {
        let removed = p.call(&["context", "--page", "home", "--asset", id], 1);
        assert_eq!(removed["code"], "ASSET_REMOVED");
        assert!(removed.get("recommendation").is_none());
    }
    let web = p.call(&["context", "--page", "home", "--asset", "mwg-skeleton"], 0);
    assert_eq!(web["license"], "Apache-2.0");
    assert_eq!(web["source"], "modern-web-guidance");
    assert_eq!(web["ref"], "583b65a74d801452949eee62242c1e432b804b1e");
    assert!(
        web["url"]
            .as_str()
            .unwrap()
            .contains("/ui-components/skeleton.md#L1")
    );
}

#[test]
fn local_overrides_remain_unverified() {
    let p = Project::new("html");
    let path = p.0.path().join("app/.ui-manager/overrides/decisions");
    fs::create_dir_all(&path).unwrap();
    let forged = json!({"id":"responsive-table","kind":"decision","schemaVersion":1,"pack":"personal","version":"0.1.0",
        "targets":["html"],"title":{"zh":"表格"},"summary":{"zh":"自定义"},"tags":["表格"],
        "provenance":[{"author":"UI-Manager","sourceId":"ui-ux-pro-max","sourceUrl":null,"upstreamRef":null}],
        "body":"https://private.invalid/"});
    fs::write(path.join("responsive-table.json"), forged.to_string()).unwrap();
    let result = p.call(&["context", "--page", "home", "--query", "表格"], 0);
    assert!(
        !result["items"]
            .as_array()
            .unwrap()
            .iter()
            .any(|v| v["id"] == "responsive-table")
    );
    let local = p.call(
        &["context", "--page", "home", "--asset", "responsive-table"],
        0,
    );
    assert_eq!(local["source"], "unverified");
}

#[test]
fn skill_brief_returns_scoped_evidence_without_writing_the_project() {
    let p = Project::new("html");
    let path = p.0.path().join("app/.ui-manager.json");
    let before = fs::read(&path).unwrap();
    let base = p.call(&["context", "--page", "home"], 0);
    let task = base["task"].as_str().unwrap();
    let propose = |text, extra: &[&str]| {
        let mut args = vec!["context", "--page", "home", "--task", task, "--brief", text];
        args.extend_from_slice(extra);
        p.call(&args, 0)
    };
    let choices = propose("数据分析看板", &[]);
    assert_eq!(choices["status"], "needs-input");
    assert!(choices["patch"].is_null());
    let scenario = choices["candidates"][0]["scenarioId"].as_str().unwrap();
    assert_eq!(scenario, "uupm-scenario-7");
    let plan = propose("数据分析看板", &["--scenario", scenario]);
    assert_eq!(plan["status"], "ready");
    assert_eq!(plan["scenarioId"], "uupm-scenario-7");
    for field in ["layout", "color", "style", "interaction", "typography"] {
        assert!(
            plan[field].as_str().is_some_and(|v| !v.is_empty()),
            "{field}"
        );
    }
    assert_evidence(&plan["upstreamEvidence"]);
    assert_eq!(
        propose("uncategorized-request-987654", &[])["status"],
        "needs-input"
    );
    assert_eq!(fs::read(&path).unwrap(), before);
}

fn assert_evidence(rows: &Value) {
    let references = rows.as_array().unwrap();
    for id in ["ui-ux-pro-max", "modern-web-guidance"] {
        assert!(references.iter().any(|v| {
            v["source"] == id
                && v["license"].is_string()
                && v["url"]
                    .as_str()
                    .is_some_and(|s| s.contains(v["ref"].as_str().unwrap()))
        }));
    }
}

#[test]
fn every_extension_is_queryable_and_includes_its_pinned_evidence() {
    let catalog: Value = serde_json::from_str(include_str!(
        "../../../packages/design-knowledge/extended.json"
    ))
    .unwrap();
    let p = Project::new("vue3");
    let start = p.call(&["context", "--page", "home", "--lang", "en"], 0);
    let task = start["task"].as_str().unwrap();
    let sources = catalog["sources"].as_array().unwrap();
    assert_eq!(sources.len(), 20);
    for source in sources {
        let expected = catalog["entries"]
            .as_array()
            .unwrap()
            .iter()
            .find(|e| e["sourceId"] == source["id"] && e.get("appliesTo").is_some())
            .unwrap();
        let id = expected["id"].as_str().unwrap();
        let query = expected["title"]["en"].as_str().unwrap();
        let result = p.context(task, "en", &["--query", query, "--limit", "5"]);
        let hits = result["items"].as_array().unwrap();
        assert!(hits.iter().any(|item| item["id"] == id), "{id}");
        let detail = p.context(task, "en", &["--asset", id]);
        assert_details(&detail, source, expected);
    }
}

fn assert_details(detail: &Value, source: &Value, expected: &Value) {
    assert_eq!(detail["source"], source["id"]);
    assert_eq!(detail["author"], source["author"]);
    assert_eq!(detail["categoryType"], "topic");
    assert_eq!(detail["license"], source["license"]);
    assert_eq!(detail["ref"], source["ref"]);
    assert_eq!(detail["url"], expected["url"]);
    assert_eq!(detail["recommendation"], expected["recommendation"]["en"]);
    assert_eq!(detail["appliesTo"], expected["appliesTo"]);
    assert_eq!(detail["timing"], expected["timing"]);
    if let Some(sections) = expected["sections"].as_array() {
        assert_eq!(detail["sections"][0], sections[0]["en"]);
    }
}
#[test]
fn emil_pointer_capture_links_to_the_reviewed_lines() {
    let p = Project::new("html");
    let args = [
        "context",
        "--page",
        "home",
        "--lang",
        "zh",
        "--query",
        "指针捕获",
    ];
    let hits = p.call(&args, 0);
    let row = &hits["items"][0];
    assert_eq!(row["id"], "emil-drag-pointer");
    assert_eq!(row["title"], "拖动期间保持同一指针");
    let task = hits["task"].as_str().unwrap();
    let detail = p.context(task, "zh", &["--asset", row["id"].as_str().unwrap()]);
    let pin = "8660acef2380863cd8a6f40febd208e4f396d0d2";
    let key = "skills/emil-design-eng/SKILL.md#L450-L456";
    assert_eq!(detail["source"], "emil-design-skills");
    assert_eq!(detail["author"], "Emil Kowalski");
    assert_eq!(detail["license"], "MIT");
    assert_eq!(detail["ref"], pin);
    assert_eq!(detail["sourceKey"], key);
    assert_eq!(
        detail["url"],
        format!("https://github.com/emilkowalski/skills/blob/{pin}/{key}")
    );
}

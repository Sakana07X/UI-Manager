use super::*;

pub(super) fn assert_source(p: &Project, source: &Value, expected: &Value) {
    let id = expected["id"].as_str().unwrap();
    let source_id = source["id"].as_str().unwrap();
    let result = p.call(
        &[
            "knowledge",
            "search",
            id,
            "--source",
            source_id,
            "--lang",
            "en",
        ],
        0,
    );
    let row = &result["items"][0];
    assert_eq!(row["id"], id);
    assert_eq!(row["matchedBy"], "id");
    assert_eq!(row["source"], source_id);
    let detail = p.call(&["knowledge", "get", id, "--lang", "en"], 0);
    assert_details(&detail, source, expected);
    for field in [
        "kind",
        "frameworks",
        "title",
        "when",
        "recommendation",
        "url",
        "license",
    ] {
        assert_eq!(row[field], detail[field]);
    }
}

#[test]
fn offline_search_supports_pagination_and_does_not_initialize_state() {
    let p = Project::empty();
    let search = |args: &[&str], status| {
        let mut command = vec!["knowledge", "search", "knowledge"];
        command.extend_from_slice(args);
        p.call(&command, status)
    };
    let first = search(&[], 0);
    assert_eq!(first["items"].as_array().unwrap().len(), 5);
    assert_eq!(first["remaining"], 315);
    let cursor = first["cursor"].as_str().unwrap();
    let next = search(&["--cursor", cursor], 0);
    assert_ne!(first["items"][0]["id"], next["items"][0]["id"]);
    assert_eq!(
        search(&["--cursor", cursor, "--kind", "layout"], 2)["code"],
        "STALE_CURSOR"
    );
    let detail = p.call(&["knowledge", "get", "uupm-scenario-7"], 0);
    assert!(detail["palette"]["values"]["accent"].is_string());
    assert_eq!(detail["title"], "数据分析看板");
    let grid = p.call(&["knowledge", "get", "meta-astryx-dashboard"], 0);
    assert_eq!(grid["geometry"][0]["cols"], 2);
    assert_eq!(fs::read_dir(p.0.path().join("app")).unwrap().count(), 0);
    assert!(!p.0.path().join("state").exists());
}
#[test]
fn framework_and_kind_are_exact_filters() {
    let p = Project::empty();
    let search = |fw, source| {
        p.call(
            &[
                "knowledge",
                "search",
                source,
                "--framework",
                fw,
                "--source",
                source,
                "--limit",
                "20",
            ],
            0,
        )
    };
    for fw in ["web", "react", "svelte", "vue"] {
        assert_eq!(
            search(fw, "modern-web-guidance")["items"][0]["frameworks"],
            json!(["web"])
        );
        for src in ["reka-ui", "motion-v", "kubai-icons-vue"] {
            let hits = search(fw, src);
            assert_eq!(!hits["items"].as_array().unwrap().is_empty(), fw == "vue");
        }
    }
    let css = search("css", "bilal-liquid-glass");
    assert_eq!(css["items"].as_array().unwrap().len(), 7);
}
#[test]
fn layout_filter_is_applied_before_pagination() {
    let p = Project::empty();
    let rows = p.call(
        &[
            "knowledge",
            "search",
            "knowledge",
            "--kind",
            "layout",
            "--limit",
            "20",
        ],
        0,
    );
    let items = rows["items"].as_array().unwrap();
    assert_eq!(items.len(), 20);
    assert!(items.iter().all(|r| r["kind"] == "layout"));
}
#[test]
fn invalid_search_arguments_and_missing_entry() {
    let p = Project::empty();
    for (name, value) in [
        ("--kind", "unknown"),
        ("--source", "unknown"),
        ("--framework", "angular"),
        ("--limit", "0"),
        ("--limit", "21"),
        ("--lang", "fr"),
    ] {
        assert_eq!(
            p.call(&["knowledge", "search", "web", name, value], 1)["code"],
            "INVALID_ARGUMENT"
        );
    }
    assert_eq!(
        p.call(&["knowledge", "search", &"表".repeat(86)], 1)["code"],
        "INVALID_ARGUMENT"
    );
    assert_eq!(
        p.call(&["knowledge", "get", "unknown"], 1)["code"],
        "NOT_FOUND"
    );
}
#[test]
fn explicit_workspace_language_and_related_guidance() {
    let p = Project::new("html");
    let path = p.0.path().join("app/.ui-manager.json");
    let mut brief: Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
    brief["lang"] = json!("en");
    fs::write(&path, brief.to_string()).unwrap();
    let entry = p.call(
        &[
            "knowledge",
            "get",
            "uupm-scenario-7",
            "--workspace-dir",
            ".",
        ],
        0,
    );
    assert_eq!(entry["title"], "Analytics Dashboard");
    let reply = p.call(&["context", "--page", "home", "--brief", "glass"], 0);
    assert_eq!(reply["status"], "needs-input");
    assert_eq!(reply["candidates"], json!([]));
    assert!(reply["missing"][0].is_string());
    let notes = reply["relatedGuidance"].as_array().unwrap();
    assert!((2..=5).contains(&notes.len()));
    let mut sources = std::collections::BTreeSet::new();
    for item in notes {
        assert!(sources.insert(item["source"].as_str().unwrap()));
        for key in ["id", "kind", "title", "recommendation"] {
            assert!(item[key].is_string());
        }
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

#[test]
fn english_function_words_alone_cannot_supply_guidance() {
    let p = Project::new("html");
    for brief in [
        "the aurora",
        "THE",
        "anD it IS",
        "x a 2",
        "with aurora in the",
    ] {
        let reply = p.call(&["context", "--page", "home", "--brief", brief], 0);
        assert_eq!(reply["status"], "needs-input");
        assert_eq!(reply["relatedGuidance"], json!([]), "{brief}");
    }
}
#[test]
fn glass_guidance_survives_noisy_briefs() {
    let p = Project::new("html");
    for brief in [
        "glass",
        "liquid glass",
        "the aurora with glass",
        "希望有玻璃质感并保留清晰边缘",
    ] {
        let reply = p.call(&["context", "--page", "home", "--brief", brief], 0);
        assert_eq!(reply["status"], "needs-input");
        let notes = reply["relatedGuidance"].as_array().unwrap();
        assert!(
            notes
                .iter()
                .any(|v| v["source"] == "glisse" || v["source"] == "bilal-liquid-glass"),
            "{brief}"
        );
    }
}

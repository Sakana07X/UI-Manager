use super::*;
fn context(f: &Fixture, version: &str, project: &str, mut args: Value, failed: bool) -> Value {
    args["workspaceDir"] = json!(f.0.join(project));
    args["pageId"] = json!("orders-list");
    let call = rpc(1, "tools/call", json!({"name":"context","arguments":args}));
    let responses = batch(f, &[init(version), ready(), call]);
    let result = &responses[1]["result"];
    assert_eq!(result["isError"], failed, "{responses:?}");
    if version < "2025-06-18" {
        assert!(result.get("structuredContent").is_none());
        serde_json::from_str(result["content"][0]["text"].as_str().unwrap()).unwrap()
    } else {
        result["structuredContent"].clone()
    }
}

#[test]
fn stdio_design_search_is_explicit_and_continuations_are_scoped() {
    let f = Fixture::new();
    let project = f.0.join("one");
    let managed = project.join(".ui-manager");
    fs::create_dir(&managed).unwrap();
    let lock = include_bytes!("../../../../packages/target-vue3/example/.ui-manager/lock.json");
    fs::write(managed.join("lock.json"), lock).unwrap();
    let read = |args| context(&f, VERSION, "one", args, false);
    let base = read(json!({}));
    assert_eq!(base["mode"], "full");
    assert!(base.get("items").is_none() && base.get("source").is_none());
    let task = &base["task"];
    check_proposal(&f, task);
    check_search(&f, task, &base);
    // A retired built-in name must not erase a user's independently supplied asset.
    let folder = managed.join("overrides/decisions");
    fs::create_dir_all(&folder).unwrap();
    let local = json!({"id":"responsive-table","kind":"decision","pack":"local","private":true,
        "schemaVersion":1,"version":"1.0.0","title":{"zh":"本地约定"},"summary":{"zh":"项目自用"}});
    fs::write(folder.join("local.json"), local.to_string()).unwrap();
    let local = read(json!({"assetId":"responsive-table"}));
    assert_eq!(local["title"], "本地约定");
    assert_ne!(local["source"], "ui-ux-pro-max");
    assert!(
        !read(json!({"query":"本地约定"}))
            .to_string()
            .contains("本地约定")
    );
    assert_eq!(fs::read(managed.join("lock.json")).unwrap(), lock);
    assert!(!project.join("src").exists());
}

fn check_proposal(f: &Fixture, task: &Value) {
    let read = |args| context(f, VERSION, "one", args, false);
    let proposals = read(json!({"task":task,"brief":"数据分析看板与知识库"}));
    let matches = proposals["candidates"].as_array().unwrap();
    assert_eq!(matches.len(), 2);
    assert!(
        matches
            .iter()
            .all(|m| m["patch"].is_null() && m["page"].is_null())
    );
    let selected = read(
        json!({"task":task,"brief":"数据分析看板与知识库","scenario":matches[0]["scenarioId"]}),
    );
    assert_eq!(selected["upstreamEvidence"], matches[0]["upstreamEvidence"]);
    assert!(selected["patch"].is_null());
    assert_eq!(selected["scenarioId"], "uupm-scenario-7");
    assert!(selected["layoutNote"].is_string() && selected.get("layoutOption").is_none());
    let ordered = read(
        json!({"task":task, "brief":"数据分析看板", "scenario":"uupm-scenario-7",
        "priority":"orders-count"}),
    );
    let rows = ordered["patch"]["rows"].as_array().unwrap();
    assert_eq!(rows[0]["blocks"][0]["id"], "orders-count");
    assert_eq!(rows[1]["blocks"][0]["id"], "toolbar");
    assert_eq!(
        rows[1]["blocks"][0]["interactions"][0]["target"],
        "overlay:create-order"
    );
    assert_eq!(rows[2]["blocks"][0]["mobileFallback"], "card-stack");
    assert!(ordered.get("layoutOption").is_none());
}
fn check_search(f: &Fixture, task: &Value, base: &Value) {
    let read = |args| context(f, VERSION, "one", args, false);
    let mut args = json!({"task":task,"query":"导航","limit":1});
    let hits = read(args.clone());
    assert_eq!(hits["items"].as_array().unwrap().len(), 1);
    let item = &hits["items"][0];
    assert_eq!(item["source"], "ui-ux-pro-max");
    assert!(item["category"].is_string() && item.get("recommendation").is_none());
    let detail = read(json!({"task":task,"assetId":item["id"]}));
    for field in ["id", "title", "when", "category", "source"] {
        assert!(item[field].is_string());
        assert_eq!(item[field], detail[field]);
    }
    assert!(detail["recommendation"].is_string());
    assert!(hits["cursor"].is_string());
    args["cursor"] = hits["cursor"].clone();
    assert_ne!(read(args.clone())["items"][0]["id"], item["id"]);
    assert_eq!(
        context(f, VERSION, "two", args.clone(), true)["code"],
        "UNKNOWN_TASK"
    );
    args["query"] = json!("skeleton");
    assert_eq!(
        context(f, VERSION, "one", args, true)["code"],
        "STALE_CURSOR"
    );
    assert_eq!(
        read(json!({"query":"no-match-314159265"}))["items"],
        json!([])
    );
    assert_eq!(
        read(json!({"task":task,"since":base["rev"]}))["mode"],
        "unchanged"
    );
}
#[test]
fn stdio_design_text_clients_and_removed_assets() {
    let f = Fixture::new();
    for version in ["2024-11-05", VERSION] {
        let args = json!({"lang":"en","query":"skeleton","limit":5});
        let hits = context(&f, version, "one", args, false);
        let row = hits["items"]
            .as_array()
            .unwrap()
            .iter()
            .find(|row| row["id"] == "mwg-skeleton")
            .unwrap();
        assert_eq!(row["source"], "modern-web-guidance");
        let detail = context(
            &f,
            version,
            "one",
            json!({"lang":"en","assetId":row["id"]}),
            false,
        );
        assert_eq!(detail["title"], row["title"]);
        assert_eq!(detail["category"], row["category"]);
        let gone = context(
            &f,
            version,
            "one",
            json!({"assetId":"responsive-table"}),
            true,
        );
        assert_eq!(gone["code"], "ASSET_REMOVED");
        assert!(!gone.to_string().contains("recommendation"));
    }
    invalid_context(&f);
}
fn invalid_context(f: &Fixture) {
    for invalid in [
        json!({"query":"design","assetId":"ui-button"}),
        json!({"query":"design","since":"rev"}),
        json!({"query":"design","limit":6}),
        json!({"query":"表".repeat(86)}),
    ] {
        assert_eq!(
            context(f, VERSION, "one", invalid, true)["code"],
            "INVALID_ARGUMENT"
        );
    }
}

#[test]
fn explicit_layout_is_scoped_to_context_and_matched_scenario() {
    let f = Fixture::new();
    let project = f.0.join("one");
    let managed = project.join(".ui-manager");
    fs::create_dir(&managed).unwrap();
    let lock = include_bytes!("../../../../packages/target-vue3/example/.ui-manager/lock.json");
    fs::write(managed.join("lock.json"), lock).unwrap();
    let original = fs::read(project.join(".ui-manager.json")).unwrap();
    let read = |args, failed| context(&f, VERSION, "one", args, failed);
    let mut args = json!({"brief":"xqz","scenario":"uupm-scenario-3"});
    let default = read(args.clone(), false);
    let layout = |value: &Value| {
        value["complements"]
            .as_array()
            .unwrap()
            .iter()
            .find(|v| v["kind"] == "layout")
            .unwrap()["id"]
            .clone()
    };
    assert_eq!(layout(&default), "uupm-layout-19");
    args["layoutId"] = "uupm-layout-31".into();
    let chosen = read(args.clone(), false);
    assert_eq!(layout(&chosen), "uupm-layout-31");
    assert!(
        chosen["patch"].is_null()
            && chosen.get("layoutOption").is_none()
            && chosen["layoutNote"].is_string()
    );
    layout_arguments(&f);
    assert_eq!(fs::read(managed.join("lock.json")).unwrap(), lock);
    assert_eq!(
        fs::read(project.join(".ui-manager.json")).unwrap(),
        original
    );
    assert!(!project.join("src").exists());
}
fn layout_arguments(f: &Fixture) {
    let read = |args, failed| context(f, VERSION, "one", args, failed);
    let listed = batch(
        f,
        &[init(VERSION), ready(), rpc(1, "tools/list", json!({}))],
    );
    for tool in listed[1]["result"]["tools"].as_array().unwrap() {
        assert_eq!(
            tool["inputSchema"]["properties"]["layoutId"]["pattern"].is_string(),
            tool["name"] == "context"
        );
    }
    for invalid in [
        json!({"layoutId":"uupm-layout-31"}),
        json!({"brief":"xqz","layoutId":"uupm-layout-31"}),
        json!({"brief":"xqz","scenario":"uupm-scenario-7","layoutId":"uupm-layout-31"}),
        json!({"brief":"xqz","scenario":"uupm-scenario-3","layoutId":"uupm-ux-36"}),
        json!({"brief":"xqz","scenario":"uupm-scenario-3","layoutId":"../uupm-layout-31"}),
        json!({"brief":"xqz","scenario":"uupm-scenario-3","layoutId":"uupm-layout-31","priority":"orders-count"}),
    ] {
        read(invalid, true);
    }
}

#[test]
fn invalid_context_queries() {
    let f = Fixture::new();
    let one = f.0.join("one");
    for args in [
        json!({"query":" "}),
        json!({"query":"x".repeat(257)}),
        json!({"query":"design","file":"data.json"}),
        json!({"query":"design","url":"https://example.invalid"}),
    ] {
        let mut args = args;
        args["workspaceDir"] = json!(one);
        args["pageId"] = json!("orders-list");
        let failed = batch(&f, &[init(VERSION), ready(), call(1, "context", args)]);
        assert_eq!(failed[1]["error"]["code"], -32602);
    }
}

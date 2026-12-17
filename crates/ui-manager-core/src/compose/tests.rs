use super::*;

#[test]
fn layout_mode_and_block_label_are_optional_and_checked() {
    let mut page = crate::registry::orders()["pages"][0].clone();
    validate_page(&page).unwrap();
    for mode in ["workbench", "document"] {
        page["layoutMode"] = json!(mode);
        page["regions"]["main"][0]["blocks"][0]["label"] = json!("订单 🧭");
        validate_page(&page).unwrap();
    }
    for bad in [json!(null), json!(false), json!("full")] {
        page["layoutMode"] = bad;
        assert!(validate_page(&page).unwrap_err().contains("layoutMode"));
    }
    page["layoutMode"] = json!("document");
    page["regions"]["main"][0]["blocks"][0]["label"] = json!("  ");
    assert!(validate_page(&page).unwrap_err().contains("label"));
}
#[test]
fn reject_dangling_references_and_cycles() {
    let p = crate::registry::orders();
    let mut pages = array(&p["pages"]).unwrap().to_vec();
    let check = |nodes: &[Value]| validate_pages(nodes, &p["routeTransitions"]);
    assert!(check(&pages).is_ok());
    assert!(check(&pages[0..1]).is_err());
    pages[0]["parentPageId"] = json!("order-detail");
    assert!(check(&pages).is_err());
    pages[0] = p["pages"][0].clone();
    pages[0]["overlays"] = json!([]);
    assert!(check(&pages).is_err());
    pages[0] = p["pages"][0].clone();
    pages[0]["regions"]["main"][2]["blocks"][0]["interactions"][0]["params"] = json!({});
    assert!(check(&pages).is_err());
}

#[test]
fn draft_requires_correlated_evidence_and_unoccupied_id() {
    let b = crate::registry::orders();
    let original = b.clone();
    let catalog: Value = serde_json::from_str(include_str!(
        "../../../../packages/design-knowledge/extended.json"
    ))
    .unwrap();
    let mut count = 0;
    for c in array(&catalog["entries"])
        .unwrap()
        .iter()
        .filter(|c| c["kind"] == "scenario" && c["sourceId"] == "ui-ux-pro-max")
    {
        let mut d = json!({"scenarioId":c["id"],"layout":c["design"]["pattern"]["zh"],"status":"ready",
            "upstreamEvidence":[{"id":c["id"],"source":c["sourceId"],"sourceKey":c["sourceKey"],"url":c["url"]}]});
        let page = propose(&b, "fresh", "Test", &d, "zh").unwrap();
        assert!(page.get("view").is_none() && page.get("route").is_none());
        assert!(propose(&b, "orders-list", "Test", &d, "zh").is_err());
        assert!(propose(&b, "../fresh", "Test", &d, "zh").is_err());
        if c["id"] == "uupm-scenario-1" {
            assert_eq!(page["regions"]["main"][0]["blocks"][0]["id"], "hero");
            assert_eq!(page["regions"]["main"][2]["blocks"][0]["id"], "cta");
        }
        d["upstreamEvidence"] = json!([]);
        assert!(propose(&b, "fresh", "Test", &d, "zh").is_err());
        count += 1;
    }
    assert!(count > 0);
    assert_eq!(b, original);
}

fn recipe_fixture() -> Vec<Value> {
    let mut assets = crate::registry::fixture();
    let fixture = crate::registry::orders();
    let mut transitions = fixture["routeTransitions"].clone();
    transitions["overrides"] = json!([{"from":"orders-list","to":"order-detail","preset":"none"}]);
    assets.push(json!({"id":"fixture-orders","pack":"core","kind":"recipe",
            "targets":["vue3","html"],"pages":fixture["pages"],"appShell":fixture["appShell"],
            "routeTransitions":transitions,"title":{"zh":"订单筛选","en":"Orders"},
            "views":{"html":{"orders-list":"src/views/Orders.html","order-detail":"src/views/Order.html"}}}));
    assets
}
#[test]
fn precedence_and_constrained_fallback() {
    let assets = recipe_fixture();
    let idx = SearchIndex::memory(&assets).unwrap();
    let mut p = crate::registry::orders();
    let original = p.clone();
    let preview = |p: &Value, id: &str, recipe: Option<&str>, q: &str| {
        resolve(p, id, recipe, q, &idx, &assets).unwrap()
    };
    assert_eq!(
        preview(&p, "orders-list", Some("auth"), "")["page"],
        p["pages"][0]
    );
    assert_eq!(p, original);
    p["target"] = json!("html");
    for recipe in assets.iter().filter(|a| a["kind"] == "recipe") {
        let result = preview(&p, "new-page", recipe["id"].as_str(), "orders");
        assert_eq!(result["source"], "recipe");
        assert!(result["page"]["view"].as_str().unwrap().ends_with(".html"));
    }
    let result = preview(&p, "new-page", None, "订单筛选");
    assert_eq!(result["source"], "search");
    assert_eq!(result["pages"][1]["parentPageId"], "new-page");
    assert_eq!(
        result["routeTransitions"]["overrides"][0]["from"],
        "new-page"
    );
    p["enabledPacks"] = json!([]);
    assert!(resolve(&p, "new-page", Some("auth"), "", &idx, &assets).is_err());
    let mut result = preview(&p, "new-page", None, "galactic");
    assert_eq!(result["source"], "fallback");
    validate_page(&result["page"]).unwrap();
    result["page"]["regions"]["main"][0]["blocks"][0]["span"] = json!(4);
    assert!(validate_page(&result["page"]).is_err());
}

#[test]
fn grammar_quotes_every_supported_grid_once() {
    let listed = GRAMMAR
        .split("grid ")
        .nth(1)
        .and_then(|tail| tail.split(',').next())
        .unwrap();
    assert_eq!(listed, crate::SUPPORTED_GRIDS.join("|"));
}

#[test]
fn only_safe_matching_tracks() {
    let mut row = json!({"grid":"3+6+3","columns":["240px","minmax(0,1fr)","17.5rem"],"blocks":[{"span":3},{"span":6},{"span":3}]});
    assert_eq!(spans(&row, 768).unwrap(), [6, 6, 12]);
    for bad in [
        "url(x)",
        "1fr;",
        "fr",
        "minmax(0,fr)",
        "0fr",
        "-2px",
        "1fr\n",
        "minmax(0,2fr)",
        "1fr{}",
        "４px",
    ] {
        row["columns"][0] = json!(bad);
        assert!(spans(&row, 1280).is_err(), "{bad}");
    }
    for bad in [json!([]), json!(null), json!(["1fr"]), json!([1, 2, 3])] {
        row["columns"] = bad;
        assert!(spans(&row, 1280).is_err());
    }
}

#[test]
fn nine_three_row_spans_follow_responsive_defaults() {
    let row = json!({"grid":"9+3","blocks":[{"span":9},{"span":3}]});
    assert_eq!(spans(&row, 1280).unwrap(), [9, 3]);
    assert_eq!(spans(&row, 1024).unwrap(), [9, 3]);
    assert_eq!(spans(&row, 768).unwrap(), [12, 12]);
    assert_eq!(spans(&row, 375).unwrap(), [12, 12]);
}

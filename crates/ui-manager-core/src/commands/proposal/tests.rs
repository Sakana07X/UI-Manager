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
            check_layout(data, entry, scenario, &page, &rows);
        }
    }
    assert_eq!(ids.len(), 28);
    assert_eq!(scenarios.len(), 25);
}
fn check_layout(data: &Value, entry: &Value, scenario: &Value, page: &Value, rows: &[Value]) {
    let pick = json!({"brief":"xqz","scenario":scenario,"layoutId":entry["id"]});
    validate(&pick).unwrap();
    let notes = complements(data, scenario, "xqz", "en", false, pick.get("layoutId")).unwrap();
    assert_eq!(notes[0]["id"], entry["id"]);
    let mut out = json!({"status":"ready","scenarioId":scenario,
                    "complements":[{"id":entry["id"],"kind":"layout"}]});
    layout_option(&mut out, page, "en", true).unwrap();
    let option = &out["layoutOption"];
    assert_eq!(option["rows"], json!(rows));
    assert_eq!(option["requiresChoice"], true);
    assert!(option["adaptation"].is_string() && option["impact"].is_string());
    for width in ["desktop", "tablet", "mobile"] {
        assert!(option["responsive"][width].is_string());
    }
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
}
#[test]
fn comparison_preserves_evidence() {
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
            check_choice(choice);
        }
    }
}
fn check_choice(choice: &Value) {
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

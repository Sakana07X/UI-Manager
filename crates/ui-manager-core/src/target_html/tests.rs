use super::sprite::sprite;
use super::*;
fn project() -> Value {
    let mut p = crate::registry::orders();
    p["target"] = json!("html");
    for page in p["pages"].as_array_mut().unwrap() {
        page["view"] = json!(page["view"].as_str().unwrap().replace(".vue", ".html"));
    }
    p["icons"]["candidates"] = json!([
        "lucide:plus",
        "lucide:search",
        "lucide:arrow-left",
        "lucide:search"
    ]);
    p
}
fn attributes<'a>(markup: &'a str, attr: &str) -> Vec<&'a str> {
    markup
        .split(attr)
        .skip(1)
        .map(|s| s.split('"').next().unwrap())
        .collect()
}
#[test]
fn vue_fixture_slots_widths_and_sprite() {
    let p = project();
    let assets = crate::registry::fixture();
    let files = compile(&p, &assets).unwrap();
    assert_eq!(compile(&p, &assets).unwrap(), files);
    compare_layouts(&files);
    let vue = include_str!("../../../../packages/target-vue3/example/src/ui-gen/icons-sprite.svg");
    assert_eq!(
        files["icons-sprite.svg"].trim(),
        vue.split_once('\n').unwrap().1.trim()
    );
}
fn compare_layouts(files: &BTreeMap<String, String>) {
    for (id, vue) in [
        (
            "orders-list",
            include_str!(
                "../../../../packages/target-vue3/example/src/ui-gen/orders-list.layout.vue"
            ),
        ),
        (
            "order-detail",
            include_str!(
                "../../../../packages/target-vue3/example/src/ui-gen/order-detail.layout.vue"
            ),
        ),
        (
            "app-shell",
            include_str!(
                "../../../../packages/target-vue3/example/src/ui-gen/app-shell.layout.vue"
            ),
        ),
    ] {
        let script = &files[&format!("{id}.layout.js")];
        assert!(script.contains("attachShadow"));
        for attr in [
            "<slot name=\"",
            "data-overlay=\"",
            "data-slot=\"",
            "style=\"--desk:",
            "data-page=\"",
        ] {
            assert_eq!(
                attributes(script, attr),
                attributes(vue, attr),
                "{id}: {attr}"
            );
        }
    }
}
#[test]
fn all_offline_glyphs_and_notice_integrity() {
    let mut assets = crate::registry::fixture();
    let mut p = project();
    for prefix in ["lucide", "heroicons", "tabler", "ph"] {
        let index = find(&assets, "icon", prefix).unwrap();
        let names = index["icons"]
            .as_object()
            .unwrap()
            .keys()
            .map(|name| format!("{prefix}:{name}"))
            .collect::<Vec<_>>();
        p["icons"]["pack"] = json!(prefix);
        p["icons"]["candidates"] = json!(names);
        let svg = sprite(&p, &assets).unwrap();
        assert_eq!(svg.matches("<symbol ").count(), 60);
        assert!(svg.contains("Copyright"));
        assert_eq!(
            svg.contains("fill=\"currentColor\" stroke=\"none\""),
            prefix == "ph"
        );
    }
    let index = assets.iter_mut().find(|a| a["id"] == "ph").unwrap();
    index["icons"]["plus"]["d"] = json!("M1 1");
    assert!(sprite(&p, &assets).is_err());
}
#[test]
fn all_recipes_render_without_external_runtime() {
    let assets = crate::registry::fixture();
    let index = crate::search::SearchIndex::memory(&assets).unwrap();
    let mut project = project();
    for asset in assets.iter().filter(|a| a["kind"] == "recipe") {
        project["pages"] = json!([]);
        let preview = crate::compose::resolve(
            &project,
            "preview",
            asset["id"].as_str(),
            "",
            &index,
            &assets,
        )
        .unwrap();
        for key in ["pages", "appShell", "routeTransitions"] {
            project[key] = preview[key].clone();
        }
        let files = compile(&project, &assets).unwrap();
        assert!(files["index.html"].contains("<ui-preview-layout>"));
        assert!(!files["index.html"].contains("https://"));
    }
}
#[test]
fn invalid_layout_and_missing_glyph_do_not_emit_partial_files() {
    let mut p = project();
    let assets = crate::registry::fixture();
    p["icons"]["candidates"] = json!(["lucide:not-available"]);
    assert!(compile(&p, &assets).unwrap_err().contains("not-available"));
    p["icons"]["candidates"] = json!([]);
    p["pages"][0]["overlays"][0]["id"] = json!("toolbar");
    assert!(compile(&p, &assets).is_err());
}

#[test]
fn tracks_and_regions_preserve_declaration_order() {
    let mut p = project();
    let page = &mut p["pages"][0];
    assert!(!page_markup(page).unwrap().0.contains("ui-region"));
    page["regions"] = json!({
 "header":[{"grid":"12","blocks":[{"id":"top","span":12}]}],
 "main":[{"grid":"3+6+3","columns":["240px","1fr","300px"],"blocks":[
 {"id":"left","span":3},{"id":"center","span":6},{"id":"right","span":3}]}],
 "aside":[{"grid":"12","blocks":[{"id":"info","span":12}]}]});
    page["overlays"] = json!([{"id":"popup"}]);
    let (markup, slots) = page_markup(page).unwrap();
    assert_eq!(slots, ["top", "left", "center", "right", "info", "popup"]);
    assert_eq!(
        attributes(&markup, "data-region=\""),
        ["header", "main", "aside"]
    );
    assert!(
        markup.contains(r#"<div class="ui-row ui-row--tracks" style="--ui-cols:240px 1fr 300px">"#)
    );
    assert!(markup.contains("--desk:3;--tablet:12;--phone:12"));
    let output = component("demo", &markup, "");
    assert!(output.contains(TRACKS) && output.contains(REGION));
    page["regions"]["main"][0]["columns"][1] = json!("2fr");
    assert!(
        page_markup(page)
            .unwrap()
            .0
            .contains("--ui-cols:240px 2fr 300px")
    );
    page["regions"]["main"][0]["columns"][1] = json!("fr");
    assert!(page_markup(page).is_err());
    page["regions"]["main"][0]["columns"][1] = json!("1fr;display:none");
    assert!(page_markup(page).is_err());
}

#[test]
fn nine_three_grid_emits_desktop_tracks_and_tablet_fallback() {
    let mut p = project();
    let page = &mut p["pages"][0];
    page["regions"] = json!({
        "main":[{"grid":"9+3","blocks":[
            {"id":"wide","span":9},{"id":"side","span":3}]}]
    });
    let (markup, slots) = page_markup(page).unwrap();
    assert_eq!(slots, ["wide", "side", "create-order"]);
    assert!(markup.contains("--desk:9;--tablet:12;--phone:12"));
    assert!(markup.contains("--desk:3;--tablet:12;--phone:12"));
}

#[test]
fn only_workbench_pages_receive_viewport_styles() {
    let mut p = project();
    let assets = crate::registry::fixture();
    let original = compile(&p, &assets).unwrap();
    assert!(!original["app-shell.layout.js"].contains("ui-nav-group"));
    assert!(!original["orders-list.layout.js"].contains("data-layout-mode"));
    p["pages"][0]["layoutMode"] = json!("document");
    p["pages"][0]["regions"]["main"][0]["blocks"][0]["label"] = json!("订单");
    assert_eq!(compile(&p, &assets).unwrap(), original);
    p["pages"][0]["layoutMode"] = json!("workbench");
    let files = compile(&p, &assets).unwrap();
    let page = &files["orders-list.layout.js"];
    assert!(page.contains(r#"data-page="orders-list" data-layout-mode="workbench""#));
    assert!(page.contains("overscroll-behavior:contain"));
    assert!(files["index.html"].contains("active.dataset.layoutMode"));
    assert!(files["layout.css"].contains("max-width:none"));
    assert!(files["app-shell.layout.js"].contains("data-shell-mode"));
    assert_eq!(
        files["order-detail.layout.js"],
        original["order-detail.layout.js"]
    );
}

#[test]
fn navigation_groups_are_escaped_and_keep_first_occurrence_order() {
    let mut p = project();
    let group = "A & \"B\" 'C'";
    p["appShell"]["navigation"] = json!([
        {"label":"First","route":"/orders","group":group},
        {"label":"Loose","route":"/orders"},
        {"label":"Last","route":"/orders","group":"Other"},
        {"label":"Second","route":"/orders","group":group}
    ]);
    let files = compile(&p, &crate::registry::fixture()).unwrap();
    let shell = &files["app-shell.layout.js"];
    let escaped = "A &amp; &quot;B&quot; &#39;C&#39;";
    assert_eq!(attributes(shell, "data-nav-group=\""), [escaped, "Other"]);
    assert!(shell.contains(&format!(">{escaped}</span>")));
    let positions = ["First", "Second", "Loose", "Last"].map(|s| shell.find(s).unwrap());
    assert!(positions.is_sorted());
    p["appShell"]["navigation"][0]["group"] = json!("a\u{7f}b");
    assert!(shell_markup(&p["appShell"], p["pages"].as_array().unwrap()).is_err());
}

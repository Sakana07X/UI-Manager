use super::bind::bindings;
use super::*;

#[test]
fn html_text_and_slot_entities() {
    let page = json!({"id":"home","regions":{},"overlays":[{"id":"main"}]});
    let check = |attrs: &str| {
        let html = format!("<ui-home-layout><p {attrs}>R&D & more</p></ui-home-layout>");
        bindings(&page, &html)
    };
    check("slot='ma&#105;n' data-ui-slot='a&amp;b'").unwrap();
    for attrs in [
        "slot='main' data-ui-slot='ok' data-ui-slot='&'",
        "slot='main' data-ui-slot='ok' data-ui-slot='ok'",
        "slot='main' slot='main'",
        "data-ui-slot='main'",
        "slot='&bogus;'",
        "slot='&'",
        "slot='main' data-ui-slot='&bogus;'",
        "slot='main' data-ui-slot='&'",
    ] {
        let error = check(attrs).unwrap_err();
        assert_eq!(error.message, "Invalid HTML view bindings: home", "{attrs}");
    }
    let error = check("slot='a&amp;b'").unwrap_err();
    assert!(error.message.contains(r#"bound ["a&b"]"#));
}

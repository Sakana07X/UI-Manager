use super::*;

#[test]
fn new_page_preserves_mode_and_limits_labels_to_blocks() {
    let project = crate::registry::orders();
    let items = crate::registry::fixture();
    let mut draft = editable(&project);
    let page = json!({
        "id":"workspace","title":"Workspace","layoutMode":"workbench","overlays":[],
        "regions":{"main":[{"grid":"12","blocks":[{"id":"pane","span":12,"label":"Notes"}]}]}
    });
    draft["pages"].as_array_mut().unwrap().push(page.clone());
    let next = candidate(&project, &draft, &items).unwrap();
    assert_eq!(editable_page(&next["pages"][2]), page);
    draft["pages"][2]["overlays"] = json!([{"id":"popup","label":"Notes"}]);
    assert!(candidate(&project, &draft, &items).is_err());
}

#[test]
fn draft_preserves_layout_mode_and_updates_it_without_changing_identity() {
    let mut project = crate::registry::orders();
    project["pages"][0]["layoutMode"] = json!("workbench");
    let mut draft = editable(&project);
    let items = crate::registry::fixture();
    let apply = |d: &Value| candidate(&project, d, &items);
    assert_eq!(draft["pages"][0]["layoutMode"], "workbench");
    draft["pages"][0]
        .as_object_mut()
        .unwrap()
        .remove("layoutMode");
    assert_eq!(
        apply(&draft).unwrap()["pages"][0]["layoutMode"],
        "workbench"
    );
    draft["pages"][0]["layoutMode"] = json!("document");
    draft["pages"][0]["regions"]["main"][0]["blocks"][0]["label"] = json!("工具栏");
    let result = apply(&draft).unwrap();
    assert_eq!(editable_page(&result["pages"][0]), draft["pages"][0]);
    draft["pages"][0]["layoutMode"] = json!(null);
    assert!(apply(&draft).is_err());
    draft["pages"][0]["layoutMode"] = json!("workbench");
    draft["pages"][0]["title"] = json!("Changed");
    assert!(apply(&draft).is_err());
    draft = editable(&project);
    draft["pages"][0]["regions"]["main"][0]["blocks"][0]["label"] = json!("{}");
    assert!(apply(&draft).is_err());
}

//! Disposable test inputs only. These are never installed or used for a new project.
use serde_json::{Value, json};
use std::{fs, path::Path};

pub fn seed_orders(home: &Path) {
    let source: Value = serde_json::from_str(include_str!(
        "../../../../packages/target-vue3/example/.ui-manager.json"
    ))
    .unwrap();
    assert_eq!(source["palette"]["preset"], "runtime-neutral");
    assert_eq!(source["routeTransitions"]["defaults"]["sibling"], "none");
    let path = home.join("user-registry");
    fs::create_dir_all(&path).unwrap();
    let input = json!({"schemaVersion":1,"version":"1","pack":"core","private":true,
        "kind":"recipe","id":"fixture-orders","title":{"zh":"订单筛选","en":"Filter orders"},
        "targets":["vue3","html"],"pages":source["pages"],"appShell":source["appShell"],
        "views":{"html":{"orders-list":"src/views/OrdersView.html","order-detail":"src/views/OrderDetailView.html"}},
        "routeTransitions":source["routeTransitions"]});
    fs::write(path.join("input.json"), input.to_string()).unwrap();
}

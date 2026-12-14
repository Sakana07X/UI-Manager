//! CLI integration in a fresh, non-recipe project. No installed clients.
use serde_json::{Value, json};
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
    process::Stdio,
};
use tempfile::TempDir;

const CLI: &str = env!("CARGO_BIN_EXE_ui-manager");
struct Project {
    dir: TempDir,
    root: PathBuf,
}
impl Project {
    fn new() -> Self {
        let dir = tempfile::Builder::new()
            .prefix("proposal-")
            .tempdir_in(Path::new(CLI).parent().unwrap())
            .unwrap();
        let root = dir.path().join("app");
        fs::create_dir(&root).unwrap();
        let p = Self { dir, root };
        p.invoke(&["new", "--target", "vue3"], None, true);
        p
    }
    fn invoke(&self, args: &[&str], payload: Option<Value>, success: bool) -> Value {
        let mut cmd = ui_manager_core::captured_command(CLI);
        cmd.current_dir(&self.root)
            .env("UI_MANAGER_HOME", self.dir.path().join("state"))
            .args(args)
            .arg("--json")
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        if payload.is_some() {
            cmd.arg("--stdin").stdin(Stdio::piped());
        }
        let mut child = cmd.spawn().unwrap();
        if let Some(data) = payload {
            write!(child.stdin.take().unwrap(), "{data}").unwrap();
        }
        let out = child.wait_with_output().unwrap();
        assert_eq!(out.status.success(), success, "{args:?}: {out:?}");
        serde_json::from_slice(if success { &out.stdout } else { &out.stderr }).unwrap()
    }
    fn read(&self) -> Value {
        self.invoke(&["studio", "read"], Some(json!({})), true)
    }
    fn input(&self) -> Value {
        serde_json::from_slice(&fs::read(self.root.join(".ui-manager.json")).unwrap()).unwrap()
    }
    fn snapshot(&self) -> Vec<(String, Vec<u8>)> {
        fn collect(root: &Path, dir: &Path, out: &mut Vec<(String, Vec<u8>)>) {
            for e in fs::read_dir(dir).unwrap() {
                let f = e.unwrap().path();
                if f.is_dir() {
                    collect(root, &f, out)
                } else {
                    out.push((
                        f.strip_prefix(root).unwrap().display().to_string(),
                        fs::read(&f).unwrap(),
                    ))
                }
            }
        }
        let mut files = vec![];
        collect(&self.root, &self.root, &mut files);
        files.sort();
        files
    }
}

#[test]
fn compare_only_until_selected_and_reorder_whole_existing_rows() {
    let p = Project::new();
    let mut doc = p.input();
    let page = &mut doc["pages"][0];
    page["regions"]["main"] = json!([
       {"grid":"6+6","blocks":[{"id":"filter","span":6},{"id":"metrics","span":6}]},
       {"grid":"12","blocks":[{"id":"content","span":12,"interactions":[{"trigger":"click","target":"overlay:details"}]}]}
    ]);
    page["overlays"] = json!([{"id":"details"}]);
    fs::write(p.root.join(".ui-manager.json"), doc.to_string()).unwrap();
    let before = p.snapshot();
    let studio = p.read();
    let base = studio["revision"].as_str().unwrap();
    let request = |brief: &str, extra: &[&str], ok| {
        let mut args = vec![
            "context", "--page", "home", "--brief", brief, "--base", base,
        ];
        args.extend_from_slice(extra);
        p.invoke(&args, None, ok)
    };
    let both = "数据分析看板与知识库";
    let auto = request(both, &["--priority", "content"], true);
    assert_eq!(auto["status"], "needs-input");
    let choices = auto["candidates"].as_array().unwrap();
    assert_eq!(choices.len(), 2);
    assert_ne!(choices[0]["layout"], choices[1]["layout"]);
    assert_ne!(choices[0]["tradeoffs"], choices[1]["tradeoffs"]);
    for candidate in choices {
        assert!(candidate["patch"].is_null() && candidate["page"].is_null());
        assert_eq!(candidate["previewable"], true);
        let evidence = candidate["upstreamEvidence"].as_array().unwrap();
        for source in ["ui-ux-pro-max", "modern-web-guidance"] {
            assert!(evidence.iter().any(|e| {
                e["source"] == source
                    && e["url"]
                        .as_str()
                        .unwrap()
                        .contains(e["ref"].as_str().unwrap())
            }));
        }
    }
    for (text, count) in [("SaaS", 1), ("unmatched314159", 0)] {
        let v = request(text, &["--priority", "content"], true);
        assert_eq!(v["candidates"].as_array().unwrap().len(), count);
        assert!(v["patch"].is_null() && v["missing"][0].is_string());
    }
    let explicit = ["--scenario", "uupm-scenario-7"];
    assert!(request(both, &explicit, true)["patch"].is_null());
    let v = request(
        both,
        &["--priority", "content", "--scenario", "uupm-scenario-7"],
        true,
    );
    assert_eq!(v["revision"], base);
    assert_eq!(v["patch"]["rows"][0], doc["pages"][0]["regions"]["main"][1]);
    assert_eq!(v["patch"]["rows"][1], doc["pages"][0]["regions"]["main"][0]);
    assert!(v["dependencies"].to_string().contains("overlay:details"));
    for (device, span) in [("desktop", "6/12"), ("tablet", "6/12"), ("mobile", "12/12")] {
        assert!(
            v["responsive"][device]
                .as_str()
                .unwrap()
                .contains(&format!("filter {span}"))
        );
    }
    assert!(
        request("电商", &["--scenario", "uupm-scenario-3"], true)["risks"]
            .to_string()
            .contains("liquid-glass")
    );
    for args in [
        ["--priority", "missing"],
        ["--query", "menu"],
        ["--asset", "mwg-menu"],
        ["--limit", "2"],
    ] {
        assert_eq!(request(both, &args, false)["code"], "INVALID_ARGUMENT");
    }
    assert_eq!(before, p.snapshot());
    fs::write(p.root.join("src/views/HomeView.vue"), "external").unwrap();
    assert_eq!(request(both, &explicit, false)["code"], "STALE_REVISION");
}

#[test]
fn interaction_guides_match_whole_english_phrases_and_chinese_titles() {
    let p = Project::new();
    let before = p.snapshot();
    for (brief, expected) in [
        ("Open a CONTEXT menu", Some("mwg-context-menu")),
        ("Try dark-mode", Some("mwg-dark-mode")),
        (
            "Single-line text overflow",
            Some("mwg-single-line-overflow"),
        ),
        ("自定义选择器布局", Some("mwg-custom-select-picker-layouts")),
        ("A menu", Some("mwg-menu")),
        ("dark model and menuitem", None),
    ] {
        let out = p.invoke(
            &[
                "context",
                "--page",
                "home",
                "--scenario",
                "uupm-scenario-7",
                "--brief",
                brief,
            ],
            None,
            true,
        );
        let guides = out["upstreamEvidence"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|v| v["id"].as_str())
            .filter(|id| id.starts_with("mwg-") && *id != "mwg-contrast-color")
            .collect::<Vec<_>>();
        assert_eq!(guides, expected.into_iter().collect::<Vec<_>>(), "{brief}");
        assert!(out["patch"].is_null());
    }
    assert_eq!(before, p.snapshot());
}

#[test]
fn proposed_new_page_needs_separate_preview_and_confirmation() {
    let p = Project::new();
    let studio = p.read();
    let before = p.snapshot();
    let mut proposal = json!({"base":studio["revision"],"pageId":"reports","title":"Reports","brief":"Analytics Dashboard and Knowledge Base","lang":"en"});
    let propose = |args: Value, ok| p.invoke(&["studio", "propose"], Some(args), ok);
    let options = propose(proposal.clone(), true);
    assert!(options["page"].is_null());
    assert_eq!(options["candidates"].as_array().unwrap().len(), 2);
    proposal["scenario"] = "uupm-scenario-7".into();
    let selected = propose(proposal.clone(), true);
    assert_eq!(selected["view"], "src/views/reports.vue");
    assert_eq!(selected["requiresBinding"], true);
    assert_eq!(selected["page"]["id"], "reports");
    assert_eq!(
        selected["page"]["regions"]["main"][0]["blocks"][0]["id"],
        "data-dense"
    );
    for key in ["home", "../reports", "app-shell"] {
        let mut invalid = proposal.clone();
        invalid["pageId"] = key.into();
        assert_eq!(propose(invalid, false)["code"], "INVALID_ARGUMENT");
    }
    let mut draft = studio["draft"].clone();
    draft["pages"]
        .as_array_mut()
        .unwrap()
        .push(selected["page"].clone());
    let mut args = json!({"base":studio["revision"],"draft":draft});
    let review = p.invoke(&["studio", "preview"], Some(args.clone()), true);
    let citations = |rows: &Value| {
        rows.as_array()
            .unwrap()
            .iter()
            .map(|v| json!({"id":v["id"],"ref":v["ref"]}))
            .collect::<Vec<_>>()
    };
    let mut local = args.clone();
    local["kind"] = "draft".into();
    p.invoke(&["studio", "save"], Some(local.clone()), true);
    assert!(p.read().get("savedEvidence").is_none());
    let evidence = json!({"pageId":"reports","basis":citations(&selected["upstreamEvidence"]),
        "related":citations(&selected["complements"])});
    local["evidence"] = evidence.clone();
    p.invoke(&["studio", "save"], Some(local.clone()), true);
    let restored = p.read();
    assert_eq!(restored["savedEvidence"], evidence);
    assert_eq!(restored["saved"], draft);
    for field in ["id", "ref", "text"] {
        let mut bad = local.clone();
        bad["evidence"]["basis"][0][field] = "unreviewed".into();
        p.invoke(&["studio", "save"], Some(bad), false);
    }
    let mut injected = args.clone();
    injected["evidence"] = evidence.clone();
    p.invoke(&["studio", "preview"], Some(injected), false);
    assert_eq!(p.read()["savedEvidence"], evidence);
    assert_eq!(
        p.invoke(&["studio", "preview"], Some(args.clone()), true)["review"],
        review["review"]
    );
    assert!(
        review["changes"]
            .as_array()
            .unwrap()
            .iter()
            .any(|v| v["key"] == "reports")
    );
    assert_eq!(p.snapshot(), before);
    args["review"] = review["review"].clone();
    p.invoke(&["studio", "apply"], Some(args.clone()), false);
    assert_eq!(p.snapshot(), before);
    args["approved"] = true.into();
    let mut injected = args.clone();
    injected["evidence"] = evidence;
    p.invoke(&["studio", "apply"], Some(injected), false);
    assert_eq!(p.snapshot(), before);
    p.invoke(&["studio", "apply"], Some(args), true);
    assert!(!p.input().to_string().contains("uupm-scenario"));
    assert!(p.read().get("savedEvidence").is_none());
    assert_eq!(p.input()["pages"][1]["id"], "reports");
    assert!(!p.root.join("src/views/reports.vue").exists());
    assert_eq!(propose(proposal, false)["code"], "STALE_REVISION");
}

#[test]
fn layout_alternative_is_scoped_to_the_selected_source_and_matching_rows() {
    let p = Project::new();
    let before = p.snapshot();
    let state = p.read();
    let args = json!({"base":state["revision"],"pageId":"reports","title":"Reports","brief":"Analytics Dashboard","lang":"en"});
    let discovery = p.invoke(&["studio", "propose"], Some(args.clone()), true);
    assert!(discovery["page"].is_null());
    assert!(discovery["candidates"][0].get("layoutOption").is_none());
    let mut args = args;
    args["scenario"] = "uupm-scenario-7".into();
    let proposal = p.invoke(&["studio", "propose"], Some(args.clone()), true);
    let alternative = &proposal["layoutOption"];
    assert_eq!(alternative["id"], "meta-astryx-dashboard");
    assert_eq!(
        proposal["page"]["regions"]["main"][0]["blocks"][0]["id"],
        "data-dense"
    );
    let rows = alternative["rows"].as_array().unwrap();
    assert_eq!(rows.len(), 4);
    assert_eq!(rows[0]["blocks"][0]["id"], "traffic");
    assert_eq!(rows[3]["blocks"][0]["id"], "activity");
    for (device, span) in [("desktop", "6/12"), ("tablet", "6/12"), ("mobile", "12/12")] {
        assert!(
            alternative["responsive"][device]
                .as_str()
                .unwrap()
                .contains(&format!("revenue {span}"))
        );
    }
    let mut draft = state["draft"].clone();
    let mut added = proposal["page"].clone();
    added["regions"]["main"] = alternative["rows"].clone();
    draft["pages"].as_array_mut().unwrap().push(added);
    let preview = json!({"base":state["revision"],"draft":draft});
    let review = p.invoke(&["studio", "preview"], Some(preview), true);
    assert!(
        review["pending"]
            .as_array()
            .unwrap()
            .contains(&proposal["view"])
    );
    let citations = |v: &Value| {
        v.as_array()
            .unwrap()
            .iter()
            .map(|e| json!({"id":e["id"],"ref":e["ref"]}))
            .collect::<Vec<_>>()
    };
    let trace = json!({"pageId":"reports","basis":citations(&proposal["upstreamEvidence"]),
        "related":citations(&proposal["complements"]),"layoutId":alternative["id"]});
    let mut local = json!({"base":state["revision"],"kind":"draft","draft":draft,"evidence":trace});
    p.invoke(&["studio", "save"], Some(local.clone()), true);
    assert_eq!(p.read()["savedEvidence"], trace);
    for invalid in ["unslop-comparison", "uupm-layout-16", "unknown"] {
        local["evidence"]["layoutId"] = invalid.into();
        p.invoke(&["studio", "save"], Some(local.clone()), false);
    }
    assert_eq!(p.read()["savedEvidence"], trace);
    args["lang"] = "zh".into();
    let zh = p.invoke(&["studio", "propose"], Some(args.clone()), true);
    assert_eq!(zh["layoutOption"]["rows"], alternative["rows"]);
    args["scenario"] = "uupm-scenario-30".into();
    args["brief"] = "Knowledge Base FAQ".into();
    let docs = p.invoke(&["studio", "propose"], Some(args), true);
    assert_eq!(docs["layoutOption"]["id"], "uupm-layout-16");
    assert_eq!(
        docs["layoutOption"]["rows"][2]["blocks"][0]["id"],
        "faq-accordion"
    );
    assert!(
        docs["layoutOption"]["rows"][2]["blocks"][0]
            .get("component")
            .is_none()
    );
    assert_eq!(before, p.snapshot());

    // Existing slots: preserve entire rows, including the action and overlay.
    let context = [
        "context",
        "--page",
        "home",
        "--brief",
        "Analytics Dashboard",
        "--scenario",
        "uupm-scenario-7",
    ];
    let mismatch = p.invoke(&context, None, true);
    assert!(mismatch["layoutNote"].is_string() && mismatch.get("layoutOption").is_none());
    let mut doc = p.input();
    let mut same = rows.clone();
    same[1]["blocks"][0]["interactions"] = json!([{"trigger":"click","target":"overlay:details"}]);
    let mut reversed = same.clone();
    reversed.reverse();
    doc["pages"][0]["regions"]["main"] = json!(reversed);
    doc["pages"][0]["overlays"] = json!([{"id":"details"}]);
    fs::write(p.root.join(".ui-manager.json"), doc.to_string()).unwrap();
    let before = p.snapshot();
    let matched = p.invoke(&context, None, true);
    assert!(matched["patch"].is_null());
    assert_eq!(matched["layoutOption"]["rows"], json!(same));
    assert!(
        matched["layoutOption"]["dependencies"]
            .to_string()
            .contains("overlay:details")
    );
    let mut priority = context.to_vec();
    priority.extend(["--priority", "revenue"]);
    let explicit = p.invoke(&priority, None, true);
    assert!(explicit.get("layoutOption").is_none() && explicit["patch"].is_object());
    assert_eq!(before, p.snapshot());
}

#[test]
fn retired_lock_blocks_project_mutation_but_not_reads() {
    let p = Project::new();
    let path = p.root.join(".ui-manager/lock.json");
    let mut lock: Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
    lock["assets"].as_array_mut().unwrap().push(
        json!({"path":"palettes/old.palette.json","version":"1.0.0","sha256":"1".repeat(64)}),
    );
    fs::write(&path, lock.to_string()).unwrap();
    let before = p.snapshot();
    p.invoke(&["context", "--page", "home"], None, true);
    let base = p.read()["revision"].clone();
    for cmd in [
        &["build", "--refresh"][..],
        &["history", "undo"],
        &["check", "--fix"],
    ] {
        assert_eq!(p.invoke(cmd, None, false)["code"], "ASSET_REMOVED");
    }
    for op in ["apply", "undo"] {
        let args = json!({"base":base,"review":"stale","approved":true});
        assert_eq!(
            p.invoke(&["studio", op], Some(args), false)["code"],
            "ASSET_REMOVED"
        );
    }
    assert_eq!(before, p.snapshot());
}

#[test]
fn explicit_layout_requires_matching_evidence_and_keeps_default_intact() {
    let p = Project::new();
    let before = p.snapshot();
    let state = p.read();
    let studio = |args, ok| p.invoke(&["studio", "propose"], Some(args), ok);
    let mut args = json!({"base":state["revision"], "pageId":"landing","title":"Landing",
      "brief":"xqz", "lang":"en","scenario":"uupm-scenario-3"});
    let implicit = studio(args.clone(), true);
    assert_eq!(implicit["layoutOption"]["id"], "uupm-layout-19");
    args["layoutId"] = "uupm-layout-31".into();
    let picked = studio(args.clone(), true);
    assert_eq!(picked["page"], implicit["page"]);
    assert_eq!(picked["upstreamEvidence"], implicit["upstreamEvidence"]);
    let alt = &picked["layoutOption"];
    assert_eq!(alt["id"], "uupm-layout-31");
    assert_eq!(alt["requiresChoice"], true);
    let slots: Vec<_> = alt["rows"]
        .as_array()
        .unwrap()
        .iter()
        .map(|row| row["blocks"][0]["id"].as_str().unwrap())
        .collect();
    assert_eq!(
        slots,
        [
            "hero-value-prop",
            "feature-grid-cards-4-6",
            "use-cases-or-benefits",
            "social-proof-or-logos",
            "cta"
        ]
    );
    args["lang"] = "zh".into();
    assert_eq!(
        studio(args.clone(), true)["layoutOption"]["rows"],
        alt["rows"]
    );
    for bad in [
        "uupm-layout-4",
        "uupm-layout-999",
        "meta-astryx-dashboard",
        "uupm-ux-36",
        "../uupm-layout-31",
    ] {
        let mut invalid = args.clone();
        invalid["layoutId"] = bad.into();
        studio(invalid, false);
    }
    args.as_object_mut().unwrap().remove("scenario");
    studio(args, false);

    let existing = |extra: &[&str], ok| {
        let mut cmd = vec![
            "context",
            "--page",
            "home",
            "--brief",
            "xqz",
            "--layout",
            "uupm-layout-31",
        ];
        cmd.extend_from_slice(extra);
        p.invoke(&cmd, None, ok)
    };
    let page = existing(&["--scenario", "uupm-scenario-3"], true);
    assert!(
        page["patch"].is_null()
            && page.get("layoutOption").is_none()
            && page["layoutNote"].is_string()
    );
    let layouts: Vec<_> = page["complements"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|v| v["kind"] == "layout")
        .map(|v| &v["id"])
        .collect();
    assert_eq!(layouts, [&alt["id"]]);
    existing(&[], false);
    existing(&["--scenario", "uupm-scenario-7"], false);
    existing(
        &["--scenario", "uupm-scenario-3", "--priority", "content"],
        false,
    );
    assert_eq!(before, p.snapshot());
}

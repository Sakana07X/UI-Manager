use serde_json::{Value, json};
use std::{fs, io::Write, path::Path, process::Stdio};
use tempfile::TempDir;

const CLI: &str = env!("CARGO_BIN_EXE_ui-manager");
const COLORS: [&str; 10] = [
    "--primary",
    "#2563EB",
    "--secondary",
    "#3B82F6",
    "--cta",
    "#F97316",
    "--background",
    "#F8FAFC",
    "--text",
    "#1E293B",
];

struct Workspace(TempDir);

impl Workspace {
    fn new() -> Self {
        let dir = tempfile::tempdir_in(Path::new(CLI).parent().unwrap()).unwrap();
        fs::create_dir(dir.path().join("app")).unwrap();
        Self(dir)
    }

    fn call(&self, args: &[&str], input: Option<&Value>, exit: i32) -> Value {
        let mut command = ui_manager_core::captured_command(CLI);
        command
            .current_dir(self.0.path().join("app"))
            .env("UI_MANAGER_HOME", self.0.path().join("home"))
            .args(args)
            .arg("--json")
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        if input.is_some() {
            command.arg("--stdin").stdin(Stdio::piped());
        }
        let mut child = command.spawn().unwrap();
        if let Some(data) = input {
            write!(child.stdin.take().unwrap(), "{data}").unwrap();
        }
        let output = child.wait_with_output().unwrap();
        assert_eq!(output.status.code(), Some(exit), "{args:?}: {output:?}");
        serde_json::from_slice(if exit == 0 {
            &output.stdout
        } else {
            &output.stderr
        })
        .unwrap()
    }

    fn synthesize(&self, seeds: &[&str], options: &[&str], exit: i32) -> Value {
        let args = [&["palette", "synthesize"][..], seeds, options].concat();
        self.call(&args, None, exit)
    }

    fn studio(&self, op: &str, payload: &Value, exit: i32) -> Value {
        self.call(&["studio", op], Some(payload), exit)
    }

    fn saved(&self) -> std::path::PathBuf {
        self.0
            .path()
            .join("home/user-registry/palettes/local-demo.palette.json")
    }
}

fn request() -> Value {
    json!({"id":"local-demo","title":"Ocean",
        "seeds":{"primary":COLORS[1],"secondary":COLORS[3],"cta":COLORS[5],
            "background":COLORS[7],"text":COLORS[9]},
        "extras":{"light":{"chart-1":"#123456"},"dark":{"chart-1":"#ABCDEF"}}})
}

#[test]
fn standalone_palette_has_two_modes_and_eleven_steps() {
    let w = Workspace::new();
    let result = w.synthesize(&COLORS, &[], 0);
    assert_eq!(result["id"], "local-synthesized");
    assert!(result["palette"].get("extras").is_none());
    assert_eq!(result["wcagVerified"], true);
    for theme in ["light", "dark"] {
        let mode = &result["palette"]["modes"][theme];
        assert_eq!(mode.as_object().unwrap().len(), 22);
    }
    let scale = result["scale"].as_array().unwrap();
    let levels: Vec<_> = scale.iter().map(|v| v[0].as_u64().unwrap()).collect();
    assert_eq!(
        levels,
        [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950]
    );
}

#[test]
fn offline_synthesis_matches_studio() {
    let w = Workspace::new();
    let body = request();
    let extras = body["extras"].to_string();
    let id = body["id"].as_str().unwrap();
    let args = ["--id", id, "--title", "Ocean", "--extras-json", &extras];
    let cli = w.synthesize(&COLORS, &args, 0);
    assert_eq!(cli["palette"]["extras"], body["extras"]);
    assert_eq!(cli["palette"]["title"]["en"], "Ocean");
    assert_eq!(cli, w.studio("synthesize", &body, 0));
    assert!(!w.0.path().join("home").exists());
    let mut app = fs::read_dir(w.0.path().join("app")).unwrap();
    assert!(app.next().is_none());
}

#[test]
fn malformed_seeds_options_and_unpaired_colors_fail_closed() {
    let w = Workspace::new();
    for i in [1, 3, 5, 7, 9] {
        let mut seeds = COLORS;
        seeds[i] = "#fff";
        assert_eq!(w.synthesize(&seeds, &[], 1)["code"], "INVALID_ARGUMENT");
    }
    assert_eq!(
        w.synthesize(&COLORS[..8], &[], 1)["code"],
        "INVALID_ARGUMENT"
    );
    for opts in [
        ["--extras-json", "{"],
        ["--extras-json", "[]"],
        ["--id", "other"],
        ["--id", "local-"],
        ["--unknown", "value"],
        ["--title", " "],
        ["--title", "a\nb"],
        ["--title", &"a".repeat(81)],
        ["--extras-json", r##"{"light":{"chart":"#112233"}}"##],
        [
            "--extras-json",
            r##"{"light":{"brand":"#123456"},"dark":{"brand":"#123456"}}"##,
        ],
        [
            "--extras-json",
            r##"{"light":{"gap":"#123456"},"dark":{"gap":"#123456"}}"##,
        ],
    ] {
        assert_eq!(w.synthesize(&COLORS, &opts, 1)["code"], "INVALID_ARGUMENT");
    }
    let mut payload = request();
    payload["seeds"]["extra"] = true.into();
    assert_eq!(
        w.studio("synthesize", &payload, 1)["code"],
        "INVALID_ARGUMENT"
    );
    assert!(!w.0.path().join("home").exists());
}

fn save(w: &Workspace) -> Value {
    let mut payload = request();
    let preview = w.studio("synthesize", &payload, 0);
    payload["kind"] = "palette".into();
    payload["base"] = "stale".into();
    assert_eq!(w.studio("save", &payload, 2)["code"], "STALE_REVISION");
    payload["base"] = w.studio("read", &json!({}), 0)["revision"].clone();
    let mut forged = payload.clone();
    forged["modes"] = preview["palette"]["modes"].clone();
    assert_eq!(w.studio("save", &forged, 1)["code"], "INVALID_ARGUMENT");
    let mut invalid = payload.clone();
    invalid["extras"]["light"]["chart-1"] = "#123456;}".into();
    assert_eq!(w.studio("save", &invalid, 1)["code"], "INVALID_ARGUMENT");
    assert!(!w.saved().exists());
    let result = w.studio("save", &payload, 0);
    assert_eq!(
        result,
        json!({"saved":"palette","id":"local-demo","palette":preview["palette"]})
    );
    let bytes = fs::read(w.saved()).unwrap();
    assert_eq!(
        serde_json::from_slice::<Value>(&bytes).unwrap(),
        result["palette"]
    );
    payload["title"] = "overwrite".into();
    assert_eq!(w.studio("save", &payload, 1)["code"], "INVALID_ARGUMENT");
    assert_eq!(bytes, fs::read(w.saved()).unwrap());
    result["palette"].clone()
}

#[test]
fn studio_rejects_changed_palette_before_pinning_it() {
    let w = Workspace::new();
    w.call(&["new", "--target", "vue3"], None, 0);
    let mut palette = save(&w);
    let doc = w.studio("read", &json!({}), 0);
    let mut input = json!({"base":doc["revision"],"draft":doc["draft"]});
    input["draft"]["palette"] = palette["id"].clone();
    let original = w.0.path().join("app/.ui-manager.json");
    let before = fs::read(&original).unwrap();
    palette["unexpected"] = "private data".into();
    fs::write(w.saved(), palette.to_string()).unwrap();
    assert_eq!(w.studio("preview", &input, 1)["code"], "INVALID_ARGUMENT");
    palette.as_object_mut().unwrap().remove("unexpected");
    let light = &mut palette["modes"]["light"];
    light["text-primary"] = light["bg-canvas"].clone();
    fs::write(w.saved(), palette.to_string()).unwrap();
    assert_eq!(w.studio("preview", &input, 1)["code"], "INVALID_ARGUMENT");
    assert_eq!(fs::read(original).unwrap(), before);
}

#[test]
fn approved_palette_preview_apply_and_rebuild_share_the_same_bytes() {
    let w = Workspace::new();
    w.call(&["new", "--target", "vue3"], None, 0);
    let palette = save(&w);
    let doc = w.studio("read", &json!({}), 0);
    let entry = &doc["library"]["palettes"][0];
    assert_eq!(entry["extras"], palette["extras"]);
    let mut input = json!({"base":doc["revision"],"draft":doc["draft"]});
    input["draft"]["palette"] = entry["id"].clone();
    let root = w.0.path().join("app");
    let file = root.join(".ui-manager.json");
    let before = fs::read(&file).unwrap();
    let report = w.studio("preview", &input, 0);
    assert_eq!(report["lockChanged"], true);
    assert_eq!(fs::read(&file).unwrap(), before);
    let tokens = report["tokens"].as_str().unwrap();
    for mode in ["light", "dark"] {
        for (key, hex) in palette["modes"][mode].as_object().unwrap() {
            assert!(tokens.contains(&format!("--ui-{key}: {};", hex.as_str().unwrap())));
        }
    }
    assert!(tokens.contains("--ui-chart-1: #123456;"));
    assert!(tokens.contains("--ui-chart-1: #ABCDEF;"));
    assert!(tokens.contains("@media (forced-colors: active)"));
    input["review"] = report["review"].clone();
    input["approved"] = true.into();
    w.studio("apply", &input, 0);
    let project: Value = serde_json::from_slice(&fs::read(file).unwrap()).unwrap();
    assert_eq!(project["assetOverrides"][0], palette);
    fs::remove_file(w.saved()).unwrap();
    assert_eq!(w.call(&["build"], None, 0)["changed"], json!([]));
    assert_eq!(
        fs::read_to_string(root.join("src/ui-gen/tokens.css")).unwrap(),
        tokens
    );
    let neutral = change(&w, Some("runtime-neutral"));
    assert!(neutral.get("assetOverrides").is_none());
}

fn change(w: &Workspace, preset: Option<&str>) -> Value {
    let doc = w.studio("read", &json!({}), 0);
    let mut input = json!({"base":doc["revision"]});
    let op = if let Some(name) = preset {
        input["draft"] = doc["draft"].clone();
        input["draft"]["palette"] = name.into();
        "apply"
    } else {
        input["undo"] = true.into();
        "undo"
    };
    let preview = w.studio("preview", &input, 0);
    input.as_object_mut().unwrap().remove("undo");
    input["review"] = preview["review"].clone();
    input["approved"] = true.into();
    w.studio(op, &input, 0);
    assert_eq!(w.call(&["build"], None, 0)["changed"], json!([]));
    let file = w.0.path().join("app/.ui-manager.json");
    let project: Value = serde_json::from_slice(&fs::read(file).unwrap()).unwrap();
    if let Some(name) = preset {
        assert_eq!(project["palette"]["preset"], name);
    }
    project
}

#[test]
fn switching_and_undo_preserve_manual_overrides_and_only_the_selected_pin() {
    let w = Workspace::new();
    w.call(&["new", "--target", "vue3"], None, 0);
    let file = w.0.path().join("app/.ui-manager.json");
    let mut project: Value = serde_json::from_slice(&fs::read(&file).unwrap()).unwrap();
    let mut manual = w.synthesize(&COLORS, &["--id", "local-manual"], 0)["palette"].take();
    manual["tags"] = json!(["palette"]);
    project["assetOverrides"] = json!([manual]);
    fs::write(&file, project.to_string()).unwrap();
    let demo = save(&w);
    let pinned = change(&w, Some("local-demo"));
    assert_eq!(pinned["assetOverrides"], json!([manual, demo]));
    let slate = change(&w, Some("workbench-slate"));
    assert_eq!(slate["assetOverrides"], json!([manual]));
    assert_eq!(change(&w, None), pinned);
    let mut payload = request();
    payload["base"] = w.studio("read", &json!({}), 0)["revision"].clone();
    payload["kind"] = "palette".into();
    payload["id"] = "local-second".into();
    payload["seeds"]["primary"] = "#FFEE00".into();
    let second = w.studio("save", &payload, 0);
    let next = change(&w, Some("local-second"));
    assert_eq!(next["assetOverrides"], json!([manual, second["palette"]]));
    let neutral = change(&w, Some("runtime-neutral"));
    assert_eq!(neutral["assetOverrides"], json!([manual]));
    change(&w, Some("local-manual"));
    let slate = change(&w, Some("workbench-slate"));
    assert_eq!(slate["assetOverrides"], json!([manual]));
}

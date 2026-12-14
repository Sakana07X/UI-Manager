use super::*;
use crate::{hooks, rules};

fn hashes(root: &Path, b: &Value) -> Result<(Value, Value)> {
    let mut sources = vec![];
    collect(root, "src", &mut sources)?;
    workspace::outside_views(root, b, &mut sources)?;
    collect(root, ".ui-manager/overrides", &mut sources)?;
    for key in [
        ".ui-manager.json",
        ".ui-manager/lock.json",
        ".ui-manager/generated.json",
        "tsconfig.json",
        "package.json",
        "package-lock.json",
        "yarn.lock",
        "pnpm-lock.yaml",
        "index.html",
    ] {
        if under(root, key)?.is_file() {
            sources.push(key.to_string())
        }
    }
    sources.sort();
    let (mut files, mut outputs) = (json!({}), json!({}));
    for key in sources {
        let hash = sha(fs::read(under(root, &key)?)?);
        if key.starts_with("src/ui-gen/") {
            outputs[key] = hash.into()
        } else {
            files[key] = hash.into()
        }
    }
    Ok((files, outputs))
}
pub fn snapshot(s: &Store, b: &Value, a: &Value) -> Result<Value> {
    snapshot_for(&s.root, &s.id, b, a)
}
pub(super) fn snapshot_for(root: &Path, id: &str, b: &Value, a: &Value) -> Result<Value> {
    let (files, outputs) = hashes(root, b)?;
    let digest = sha(json!([files, outputs]).to_string());
    let rev = sha(b.to_string());
    let all = a["all"] == true || b["gateLevel"] == "L3" || a.get("pageId").is_none();
    let scope = if all { "all" } else { required(a, "pageId")? };
    let via = match a["entry"].as_str() {
        Some("mcp") => "mcp",
        Some("desktop") => "local",
        _ => "cli",
    };
    Ok(
        json!({"project":id,"worktree":id,"scope":scope,"all":all,"target":b["target"],
        "targetVersion":"0.1.0","gate":b["gateLevel"],"rev":rev,"snapshotKind":"workspace",
        "via":via,"snapshot":digest,"files":files,"outputs":outputs,"diagnostics":[],"skipped":[]}),
    )
}
fn icon_names(s: &Store, b: &Value) -> Result<Vec<String>> {
    let pack = required(&b["icons"], "pack")?;
    let assets = assets(s, b)?;
    let index = crate::registry::find(&assets, "icon", pack).map_err(invalid)?;
    let map = index["icons"]
        .as_object()
        .ok_or_else(|| invalid("Invalid icon map"))?;
    let mut icons = map
        .keys()
        .map(|name| format!("{pack}:{name}"))
        .collect::<Vec<_>>();
    let mut overrides = vec![];
    collect(&s.root, ".ui-manager/overrides/icons", &mut overrides)?;
    for name in overrides {
        if let Some(id) = name
            .strip_prefix(".ui-manager/overrides/icons/")
            .and_then(|s| s.strip_suffix(".svg"))
            && slug(id)
        {
            icons.push(format!("custom:{id}"))
        }
    }
    Ok(icons)
}
fn shared_styles(root: &Path, allowed: &[String]) -> Result<String> {
    let imports = regex::Regex::new(r#"(?m)^\s*import\s*['"]\./([\w./-]+\.css)['"]"#).unwrap();
    let mut paths = std::collections::BTreeSet::new();
    for entry in ["src/main.ts", "src/main.js", "src/App.vue"] {
        let source = under(root, entry)?;
        if !source.is_file() {
            continue;
        }
        let body = fs::read_to_string(source)?;
        for capture in imports.captures_iter(&body) {
            paths.insert(format!("src/{}", &capture[1]));
        }
    }
    for path in allowed {
        if under(root, path)?.is_file() {
            paths.insert(path.clone());
        }
    }
    let mut css = String::new();
    for key in paths {
        css.push_str(&fs::read_to_string(under(root, &key)?)?);
        css.push('\n')
    }
    Ok(css)
}
fn inspect(s: &Store, b: &Value, request: &mut Value, only: Option<&str>) -> Result<()> {
    let icons = icon_names(s, b)?;
    let mut files = Vec::new();
    collect(&s.root, "src", &mut files)?;
    workspace::outside_views(&s.root, b, &mut files)?;
    files.sort();
    let allowed = rules::shared_paths(b).map_err(invalid)?;
    let css = shared_styles(&s.root, &allowed)?;
    let mut diagnostics = vec![];
    for path in files
        .iter()
        .filter(|p| !p.starts_with("src/ui-gen/") && only.is_none_or(|f| f == *p))
    {
        let extension = path.rsplit('.').next().unwrap_or_default();
        if !matches!(
            extension,
            "vue" | "html" | "css" | "scss" | "less" | "js" | "ts" | "jsx" | "tsx"
        ) {
            continue;
        }
        let body = fs::read_to_string(under(&s.root, path)?)?;
        let findings = rules::scan_with_options(path, &body, &icons, &css, &allowed);
        diagnostics.extend(findings.into_iter().map(|d| json!(d)));
    }
    request["general"] = true.into();
    request["diagnostics"] = Value::Array(diagnostics);
    Ok(())
}
fn run(s: &Store, b: &Value, req: &mut Value, only: Option<&str>) -> Result<()> {
    inspect(s, b, req, only)?;
    if b["target"] == "vue3" {
        let out = bridge::vue(&s.root, "check", None)?;
        let findings = array(&out["findings"])
            .iter()
            .filter(|d| only.is_none_or(|p| d["filename"] == p));
        req["diagnostics"]
            .as_array_mut()
            .unwrap()
            .extend(findings.cloned());
        req["vueAst"] = true.into();
    } else {
        web::compile(s, b, true)?;
    }
    req["compiled"] = true.into();
    req["bindings"] = true.into();
    if b["target"] == "vue3" && only.is_none() && req["all"] == true {
        bridge::typecheck(&s.root)?;
        req["typecheck"] = true.into();
    }
    Ok(())
}
fn complete(out: Value) -> Result<Value> {
    match out["exitCode"].as_i64() {
        Some(0) => Ok(out),
        code => Err(CommandError {
            code: if code == Some(2) {
                "BLOCKED"
            } else {
                "INCOMPLETE"
            }
            .into(),
            message: out["status"]
                .as_str()
                .unwrap_or("check not completed")
                .to_owned(),
            details: out,
        }),
    }
}
fn summary(s: &Store, b: &Value, a: &Value, r: Value) -> Result<Value> {
    let mut out = json!({"scope":r["scope"],"rev":context::revision(s,b,a).unwrap_or_else(|_|short(b)),
        "via":r["via"],"snapshot":&required(&r,"snapshot")?[..12],"gate":r["gate"],"status":r["status"],
        "exitCode":r["exitCode"],"blockers":r["blockers"],"warnings":r["warnings"],"skipped":r["skipped"]});
    if !r["receipt"].is_null() {
        out["receipt"] = r["receipt"].clone()
    }
    if !array(&r["notApplicable"]).is_empty() {
        out["notApplicable"] = r["notApplicable"].clone()
    }
    let mut rows = array(&r["diagnostics"]).to_vec();
    rows.sort_by_key(|d| d["severity"] != "blocker");
    if !rows.is_empty() || a.get("cursor").is_some() {
        let page = paginate(a, &rows, &json!([s.id, r["scope"], r["snapshot"]]), 8)?;
        out["diagnostics"] = page["items"].clone();
        for key in ["complete", "remaining", "cursor"]
            .into_iter()
            .filter(|key| page.get(*key).is_some())
        {
            out[key] = page[key].clone();
        }
    }
    Ok(out)
}
pub fn check(s: &Store, b: &Value, a: &Value) -> Result<Value> {
    let mut fixed = Value::Null;
    if a["fix"] == true || a["diff"] == true {
        if b["target"] != "vue3" {
            return Err(invalid("Vue fixes only"));
        }
        if a["diff"] == true {
            return bridge::vue(&s.root, "diff", a["file"].as_str());
        }
        fixed = bridge::vue(&s.root, "fix", a["file"].as_str())?["fixed"].clone();
    }
    let mut req = snapshot(s, b, a)?;
    if let Err(err) = run(s, b, &mut req, None) {
        if err.message.contains("slot binding")
            || err.message.contains("expected one layout")
            || err.message.contains("Missing view:")
        {
            req["diagnostics"].as_array_mut().unwrap().push(json!({"rule":"BINDING","severity":"blocker",
                "file":err.message.split(':').next().unwrap_or("src/views"),"message":err.message,
                "fix":"Bind each declared slot exactly once in the page view; edit the brief and rebuild for layout changes. Do not edit src/ui-gen."}));
        }
        req["skipped"] = json!([err.message])
    }
    req["after"] = snapshot(s, b, a)?["snapshot"].clone();
    let response = hooks::record_validation(&s.state, &req)?;
    let mut report = summary(s, b, a, response)?;
    if !fixed.is_null() {
        report["fixed"] = fixed
    }
    complete(report)
}
pub fn hook(s: &Store, b: &Value, a: &Value) -> Result<Value> {
    let action = if a["pause"] == true {
        "pause"
    } else if a["resume"] == true {
        "resume"
    } else {
        "check"
    };
    let mut req = json!({"gate":b["gateLevel"],"action":action,"capability":a["capability"],
        "page":a["pageId"],"file":a["file"],"diagnostics":[],"skipped":[]});
    if action == "check" {
        let path = required(a, "file")?;
        let file = under(&s.root, path)?;
        let view = array(&b["pages"]).iter().any(|p| p["view"] == path);
        req["view"] = view.into();
        if path.to_ascii_lowercase().starts_with("src/ui-gen/") || b["gateLevel"] == "L0" {
            return complete(hooks::run_hook(&s.state, &req)?);
        }
        let post = a["capability"] == "post-write";
        if post && (!file.is_file() || (!view && !path.starts_with("src/"))) {
            req["skipped"] = json!(["file unavailable"])
        } else if (post || (view && matches!(b["gateLevel"].as_str(), Some("L2" | "L3"))))
            && let Err(err) = run(s, b, &mut req, Some(path))
        {
            req["skipped"] = json!([err.message])
        }
    }
    complete(hooks::run_hook(&s.state, &req)?)
}

#[test]
fn declared_styles_supply_motion_fallbacks() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path();
    fs::create_dir_all(root.join("src/shell")).unwrap();
    fs::write(
        root.join("src/shell/chrome.css"),
        "@media (prefers-reduced-motion: reduce){.a{transform:none}}",
    )
    .unwrap();
    let paths =
        rules::shared_paths(&json!({"sharedStyles":["src/shell/chrome.css","src/missing.less"]}))
            .unwrap();
    let css = shared_styles(root, &paths).unwrap();
    assert!(
        rules::scan_with_css(
            "src/App.vue",
            "<style scoped>.a{transform:scale(2)}</style>",
            &[],
            &css
        )
        .is_empty()
    );
    assert!(shared_styles(root, &[]).unwrap().is_empty());
}

use super::*;
use std::collections::BTreeMap;
type Files = BTreeMap<String, Vec<u8>>;
fn configure(s: &Store, a: &Value) -> Result<Value> {
    let target = a["target"].as_str().unwrap_or("vue3");
    let lang = a["lang"].as_str().unwrap_or("zh");
    let title = if lang == "zh" { "首页" } else { "Home" };
    let recipe = a["recipeId"].as_str();
    let mut project = json!({
        "schemaVersion":1,"projectName":a["name"].as_str().or(recipe).unwrap_or("workspace"),
        "target":target,"lang":lang,"targetDevices":"responsive",
        "palette":{"preset":"runtime-neutral","modes":["light","dark"]},
        "typographyScale":"tool-compact","density":"comfortable","motionLevel":"none",
        "icons":{"pack":"tabler","strokeWidth":2,"size":"1em"},
        "enabledPacks":["core"],"gateLevel":"L1","dataPreviewMode":"local",
        "appShell":{"blueprint":"app-workspace","navigation":[{"id":"home","label":title,"route":"/"}],"persistentSlots":[]},
        "pages":[{"id":"home","route":"/","title":title,"shellMode":"default","overlays":[],
          "view":if target=="html" {"src/views/HomeView.html"} else {"src/views/HomeView.vue"},
          "regions":{"main":[{"grid":"12","blocks":[{"id":"content","span":12}]}]}}],
        "routeTransitions":{"defaults":{"sibling":"none","drillDown":"none","shellSwitch":"none"},"overrides":[],"loadingBarDelayMs":150,"scrollRestore":true}
    });
    let Some(id) = recipe else { return Ok(project) };
    let assets = assets(s, &project)?;
    let recipe = crate::registry::find(&assets, "recipe", id).map_err(invalid)?;
    for field in ["pages", "appShell"] {
        project[field] = recipe[field].clone()
    }
    if recipe["routeTransitions"].is_object() {
        project["routeTransitions"] = recipe["routeTransitions"].clone()
    }
    if target == "html" {
        for page in project["pages"]
            .as_array_mut()
            .ok_or_else(|| invalid("Invalid recipe pages"))?
        {
            page["view"] = recipe["views"]["html"][required(page, "id")?].clone();
        }
    }
    Ok(project)
}
fn vue_files(files: &mut Files, project: &Value) -> Result<()> {
    let lang = if project["lang"] == "zh" {
        "zh-CN"
    } else {
        "en"
    };
    let title = required(project, "projectName")?
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;");
    files.insert(
        "index.html".into(),
        format!(
            r#"<!doctype html>
<html lang="{lang}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>{title}</title>
</head>
<body><div id="app"></div><script type="module" src="/src/main.ts"></script></body>
</html>
"#
        )
        .into_bytes(),
    );
    let config = json!({"compilerOptions":{"target":"ES2023","module":"ESNext","moduleResolution":"Bundler",
      "strict":true,"noUncheckedIndexedAccess":true,"types":["vite/client"],"skipLibCheck":true,
      "lib":["ES2023","DOM","DOM.Iterable"]},"include":["src/**/*.ts","src/**/*.vue"]});
    files.insert("tsconfig.json".into(), serde_json::to_vec_pretty(&config)?);
    files.insert(
        "src/components/UiIcon.vue".into(),
        br#"<script setup lang="ts">
import sprite from '../ui-gen/icons-sprite.svg?no-inline'
import type {IconName} from '../ui-gen/icons'
defineProps<{name: IconName}>()
</script>
<template>
  <svg aria-hidden="true" width="1em" height="1em"><use :href="sprite + '#' + name"/></svg>
</template>
"#
        .to_vec(),
    );
    let pkg = json!({"name":"ui-manager-project","private":true,"type":"module",
      "scripts":{"build":"vite build","dev":"vite","typecheck":"vue-tsc --noEmit"},
      "dependencies":{"vue":"3.5.45","vue-router":"4.6.5"},
      "devDependencies":{"vite":"8.3.8","@vitejs/plugin-vue":"6.0.11","typescript":"6.0.3","vue-tsc":"3.3.14"}});
    files.insert("package.json".into(), serde_json::to_vec_pretty(&pkg)?);
    files.insert(
        "vite.config.ts".into(),
        fs::read(resources()?.join("packages/target-vue3/vite.production.ts"))?,
    );
    generic_views(files, project)
}
fn generic_views(files: &mut Files, project: &Value) -> Result<()> {
    let mut app = String::from(
        "import {createApp} from 'vue'\nimport {createRouter,createWebHashHistory} from 'vue-router'\nimport App from './App.vue'\nimport './ui-gen/tokens.css'\nimport './ui-gen/layout.css'\nimport './ui-gen/transitions.css'\n",
    );
    let mut routes = Vec::new();
    for (i, p) in array(&project["pages"]).iter().enumerate() {
        let id = required(p, "id")?;
        let path = required(p, "view")?;
        if !slug(id)
            || !path.starts_with("src/views/")
            || !path.ends_with(".vue")
            || path[10..].contains('/')
        {
            return Err(invalid("Invalid recipe view"));
        }
        let rows = p["regions"]
            .as_object()
            .ok_or_else(|| invalid("Invalid regions"))?
            .values()
            .flat_map(array);
        let mut body = format!(
            "<script setup lang=\"ts\">\nimport Layout from '../ui-gen/{id}.layout.vue'\n</script>\n<template>\n  <Layout>\n"
        );
        for block in rows
            .flat_map(|row| array(&row["blocks"]))
            .chain(array(&p["overlays"]))
        {
            let slot = required(block, "id")?;
            if !slug(slot) {
                return Err(invalid("Invalid slot id"));
            }
            let label = match (id, slot) {
                ("home", "content") if project["lang"] == "zh" => "首页",
                ("home", "content") => "Home",
                _ => slot,
            };
            body += &format!("    <template #{slot}><section>{label}</section></template>\n");
        }
        body += "  </Layout>\n</template>\n";
        files.insert(path.into(), body.into_bytes());
        app += &format!(
            "import Page{i} from {}\n",
            json!(format!("./{}", &path[4..]))
        );
        routes.push(format!(
            "{{path:{},name:{},component:Page{i}}}",
            p["route"], p["id"]
        ));
    }
    if !array(&project["pages"]).iter().any(|p| p["route"] == "/") {
        routes.push(format!(
            "{{path:'/',redirect:{}}}",
            project["pages"][0]["route"]
        ))
    }
    app += &format!(
        "const router=createRouter({{history:createWebHashHistory(),routes:[{}]}})\ncreateApp(App).use(router).mount('#app')\n",
        routes.join(",")
    );
    files.insert("src/main.ts".into(), app.into_bytes());
    let view = if array(&project["appShell"]["persistentSlots"])
        .iter()
        .any(|v| v == "current-view")
    {
        "<template #current-view><RouterView /></template>"
    } else {
        "<RouterView />"
    };
    files.insert("src/App.vue".into(),format!("<script setup lang=\"ts\">\nimport Shell from './ui-gen/app-shell.layout.vue'\n</script>\n<template><Shell>{view}</Shell></template>\n").into_bytes());
    Ok(())
}

fn publish(root: &Path, files: &Files) -> Result<()> {
    let mut created = vec![];
    let result = files.iter().try_for_each(|(file, bytes)| -> Result<()> {
        let dest = under(root, file)?;
        fs::create_dir_all(dest.parent().unwrap())?;
        let tmp = crate::storage::stage(&dest, bytes)?;
        tmp.persist_noclobber(&dest).map_err(|e| {
            CommandError::new("CONFLICT", format!("Cannot create {file}: {}", e.error))
        })?;
        created.push((dest, bytes));
        Ok(())
    });
    if result.is_err() {
        for (file, bytes) in created {
            if fs::read(&file).is_ok_and(|data| &data == bytes) {
                let _ = fs::remove_file(file);
            }
        }
    }
    result
}

pub fn create(store: &Store, a: &Value) -> Result<Value> {
    let root = &store.root;
    if fs::read_dir(root)?.any(|e| !e.is_ok_and(|i| i.file_name() == ".git")) {
        return Err(CommandError::new(
            "CONFLICT",
            "Select an empty workspace; no files replaced",
        ));
    }
    let project = configure(store, a)?;
    let mut files = Files::new();
    let mut brief = serde_json::to_vec_pretty(&project)?;
    brief.push(b'\n');
    files.insert(".ui-manager.json".into(), brief);
    if project["target"] == "vue3" {
        vue_files(&mut files, &project)?;
        let temp = tempfile::Builder::new().prefix(".new-").tempdir_in(root)?;
        publish(temp.path(), &files)?;
        let lock = bridge::vue(temp.path(), "lock", None)?;
        files.insert(
            ".ui-manager/lock.json".into(),
            serde_json::to_vec_pretty(&lock)?,
        );
    } else {
        for page in array(&project["pages"]) {
            let view = required(page, "view")?;
            if !view.starts_with("src/views/") || !view.ends_with(".html") {
                return Err(invalid("Invalid HTML view"));
            }
            files.insert(view.into(), web::seed(page)?.into_bytes());
        }
        let lock = web::lock(store, &project)?;
        files.insert(
            ".ui-manager/lock.json".into(),
            serde_json::to_vec_pretty(&lock)?,
        );
    }
    publish(root, &files)?;
    Ok(
        json!({"created":true,"target":project["target"],"rev":short(&project),
        "pages":array(&project["pages"]).iter().map(|p|p["id"].clone()).collect::<Vec<_>>(),"next":"build"}),
    )
}

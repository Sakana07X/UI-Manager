use super::*;
use quick_xml::{Reader, events::Event};
use std::collections::BTreeMap;

const MANIFEST: &str = ".ui-manager/generated.json";
type Files = BTreeMap<String, String>;
fn private_icons(root: &Path, b: &Value) -> Result<Files> {
    let mut icons = Files::new();
    let mut total = 0usize;
    for name in crate::target_html::icon_names(b).map_err(invalid)? {
        if let Some(id) = name.strip_prefix("custom:") {
            if !slug(id)
                || id.len() > 96
                || !id
                    .bytes()
                    .all(|v| v.is_ascii_lowercase() || v.is_ascii_digit() || v == b'-')
            {
                return Err(invalid("Invalid custom icon name"));
            }
            let raw = workspace::bounded(
                root,
                &format!(".ui-manager/overrides/icons/{id}.svg"),
                2097152,
            )?;
            total += raw.len();
            if total > 8_388_608 {
                return Err(invalid("Private icon budget exceeded"));
            }
            icons.insert(
                name,
                String::from_utf8(raw).map_err(|_| invalid("Invalid private SVG"))?,
            );
        }
    }
    Ok(icons)
}

fn selected(b: &Value, assets: &[Value], custom: &Files) -> Result<Value> {
    let mut ids = vec![required(&b["icons"], "pack")?];
    let preset = required(&b["palette"], "preset")?;
    if preset != "runtime-neutral" {
        ids.push(preset);
    }
    let mut inputs = vec![
        json!({"path":"runtime/engine.json","version":"0.2.0","sha256":sha(crate::tokens::ENGINE)}),
    ];
    for (name, data) in custom {
        let id = name
            .strip_prefix("custom:")
            .ok_or_else(|| invalid("Invalid private icon"))?;
        inputs.push(json!({"path":format!("overrides/icons/{id}.svg"),"version":"0.0.0-local","sha256":sha(data)}));
    }
    for id in ids {
        let data = assets
            .iter()
            .find(|v| v["id"] == id)
            .ok_or_else(|| invalid(format!("Missing asset {id}")))?;
        inputs.push(json!({"path":format!("{}/{id}",required(data,"kind")?), "version":data["version"],"sha256":sha(data.to_string())}));
    }
    Ok(
        json!({"schemaVersion":1,"target":{"id":"@ui-manager/target-html","version":"0.1.0"},"assets":inputs}),
    )
}
pub fn lock(store: &Store, b: &Value) -> Result<Value> {
    let mut lock = selected(b, &assets(store, b)?, &private_icons(&store.root, b)?)?;
    if let Some((_, id)) = crate::update::registry(&store.root)? {
        lock["release"] = id.into()
    }
    Ok(lock)
}
fn slots(page: &Value) -> Result<Vec<String>> {
    let rows = page["regions"]
        .as_object()
        .ok_or_else(|| invalid("Missing regions"))?
        .values()
        .flat_map(array);
    let items = rows
        .flat_map(|r| array(&r["blocks"]))
        .chain(array(&page["overlays"]));
    items
        .map(|b| {
            let id = required(b, "id")?;
            if !slug(id) {
                return Err(invalid("Bad slot"));
            }
            Ok(id.into())
        })
        .collect()
}
pub fn seed(page: &Value) -> Result<String> {
    let id = required(page, "id")?;
    if !slug(id) {
        return Err(invalid("Invalid page"));
    }
    let mut html = format!("<ui-{id}-layout>\n");
    for key in slots(page)? {
        html.push_str(&format!("  <section slot=\"{key}\">{key}</section>\n"));
    }
    Ok(html + &format!("</ui-{id}-layout>\n"))
}

fn bindings(page: &Value, source: &str) -> Result<()> {
    let id = required(page, "id")?;
    let tag = format!("ui-{id}-layout");
    let err = || invalid(format!("Invalid HTML view bindings: {id}"));
    let mut reader = Reader::from_str(source);
    let (mut depth, mut roots, mut bound) = (0usize, 0, vec![]);
    loop {
        let event = reader.read_event().map_err(|_| err())?;
        match &event {
            Event::Start(el) | Event::Empty(el) => {
                if depth == 0 {
                    if el.name().as_ref() != tag.as_bytes() {
                        return Err(err());
                    }
                    roots += 1;
                } else if depth == 1 {
                    let attr = el
                        .try_get_attribute("slot")
                        .map_err(|_| err())?
                        .ok_or_else(err)?;
                    bound.push(attr.unescape_value().map_err(|_| err())?.to_string());
                }
                if matches!(event, Event::Start(_)) {
                    depth += 1;
                }
            }
            Event::End(_) => depth = depth.checked_sub(1).ok_or_else(err)?,
            Event::Eof => break,
            _ => {}
        }
    }
    let mut expected = slots(page)?;
    expected.sort();
    bound.sort();
    if roots != 1 || depth != 0 || expected != bound {
        return Err(invalid(format!(
            "{id}: expected {expected:?}; bound {bound:?}"
        )));
    }
    Ok(())
}
fn stamped(file: &str, body: String) -> String {
    let text = body.replace("\r\n", "\n").trim_end().to_owned() + "\n";
    let mark = format!("ui-manager sha256:{}", sha(&text));
    if file.ends_with(".svg") || file.ends_with(".html") {
        format!("<!-- {mark} -->\n{text}")
    } else {
        format!("/* {mark} */\n{text}")
    }
}
fn output(root: &Path, name: &str) -> Result<PathBuf> {
    let allowed = matches!(
        name,
        "index.html" | "tokens.css" | "layout.css" | "icons-sprite.svg"
    ) || name.strip_suffix(".layout.js").is_some_and(slug);
    if !allowed {
        return Err(invalid("Invalid generated file name"));
    }
    under(root, &format!("src/ui-gen/{name}"))
}
struct Change {
    path: PathBuf,
    old: Option<Vec<u8>>,
    new: Option<Vec<u8>>,
}
fn compare(root: &Path, files: Files, strict: bool) -> Result<Vec<Change>> {
    let path = under(root, MANIFEST)?;
    let manifest = crate::storage::optional(&path)?;
    let old: Files = match &manifest {
        Some(bytes) => serde_json::from_slice(bytes)?,
        None => Files::new(),
    };
    let next: Files = files.iter().map(|(k, v)| (k.clone(), sha(v))).collect();
    let mut plan = vec![];
    for name in old
        .keys()
        .chain(next.keys().filter(|k| !old.contains_key(*k)))
    {
        let dest = output(root, name)?;
        let before = crate::storage::optional(&dest)?;
        let actual = before.as_deref().map(sha);
        if before.is_some() && actual.as_ref() != old.get(name) {
            let mut note = format!("Modified or unmanaged: {name}");
            if !strict
                && old.contains_key(name)
                && let Some(content) = before.as_ref()
            {
                use std::io::Write;
                let mut backup = tempfile::Builder::new()
                    .prefix(&(name.clone() + "."))
                    .suffix(".bak")
                    .tempfile_in(dest.parent().unwrap())?;
                backup.write_all(content)?;
                backup.as_file().sync_all()?;
                note += &format!(
                    "; backup: {}",
                    backup.path().file_name().unwrap().to_string_lossy()
                );
                let _ = backup.keep().map_err(|e| e.error)?;
            }
            return Err(CommandError::new("CONFLICT", note));
        }
        if actual.as_ref() != next.get(name) {
            plan.push(Change {
                path: dest,
                old: before,
                new: files.get(name).map(|body| body.as_bytes().to_vec()),
            });
        }
    }
    let json = serde_json::to_vec_pretty(&next)?;
    if manifest.as_ref() != Some(&json) {
        plan.push(Change {
            path,
            old: manifest,
            new: Some(json),
        })
    }
    Ok(plan)
}

fn publish(plan: &[Change]) -> Result<()> {
    let mut staged = Vec::new();
    for item in plan {
        staged.push(
            item.new
                .as_deref()
                .map(|b| crate::storage::stage(&item.path, b))
                .transpose()?,
        );
    }
    for (i, (file, tmp)) in plan.iter().zip(staged).enumerate() {
        let result = if crate::storage::optional(&file.path).as_ref().ok() != Some(&file.old) {
            Err(crate::storage::invalid("Concurrent output change"))
        } else if let Some(temp) = tmp {
            temp.persist(&file.path).map(|_| ()).map_err(|e| e.error)
        } else {
            fs::remove_file(&file.path)
        };
        if let Err(error) = result {
            for done in plan[..i].iter().rev() {
                if crate::storage::optional(&done.path)? != done.new {
                    return Err(invalid("Rollback conflict"));
                }
                if let Some(bytes) = &done.old {
                    atomic_write(&done.path, bytes)?
                } else {
                    fs::remove_file(&done.path)?
                }
            }
            return Err(error.into());
        }
    }
    Ok(())
}

pub fn compile(s: &Store, b: &Value, strict: bool) -> Result<Value> {
    let root = &s.root;
    let data = assets(s, b)?;
    let lock = read(&under(root, ".ui-manager/lock.json")?)?;
    let custom = private_icons(root, b)?;
    let mut expected = selected(b, &data, &custom)?;
    if let Some((_, id)) = crate::update::registry(root)? {
        expected["release"] = id.into()
    }
    if expected != lock {
        return Err(invalid("HTML asset lock mismatch"));
    }
    let source = crate::target_html::compile_with(b, &data, &custom).map_err(invalid)?;
    let files = source
        .into_iter()
        .map(|(k, v)| {
            let body = stamped(&k, v);
            (k, body)
        })
        .collect();
    let mut pending = vec![];
    for page in array(&b["pages"]) {
        let name = required(page, "view")?;
        let path = under(root, name)?;
        if !strict && !path.try_exists()? {
            pending.push(name);
            continue;
        }
        bindings(page, &fs::read_to_string(path)?)?;
    }
    let changes = compare(root, files, strict)?;
    if strict && !changes.is_empty() {
        return Err(invalid("HTML generated drift"));
    }
    let changed: Vec<_> = changes
        .iter()
        .filter_map(|c| c.path.strip_prefix(root.join("src/ui-gen")).ok())
        .map(|file| format!("src/ui-gen/{}", file.to_string_lossy()))
        .collect();
    if !changes.is_empty() {
        fs::create_dir_all(under(root, "src/ui-gen")?)?;
        if private_icons(root, b)? != custom
            || brief(root)? != *b
            || read(&under(root, ".ui-manager/lock.json")?)? != lock
        {
            return Err(invalid("Inputs changed during compilation"));
        }
        publish(&changes)?;
    }
    Ok(json!({"changed":changed,"pending":pending}))
}

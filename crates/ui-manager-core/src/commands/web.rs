use super::*;
use quick_xml::{Reader, escape::unescape, events::Event};
use std::collections::BTreeMap;

const MANIFEST: &str = ".ui-manager/generated.json";
type Files = BTreeMap<String, String>;

mod inputs;
pub use inputs::lock;
use inputs::{private_icons, selected};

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

fn bind_element(
    el: &quick_xml::events::BytesStart<'_>,
    depth: usize,
    tag: &str,
    bound: &mut Vec<String>,
    err: &impl Fn() -> CommandError,
) -> Result<()> {
    if depth == 0 && el.name().as_ref() != tag {
        return Err(err());
    }
    if depth != 1 {
        return Ok(());
    }
    let mut slot = None;
    for attr in el.attributes() {
        let attr = attr.map_err(|_| err())?;
        match attr.key.as_ref() {
            "slot" => slot = Some(unescape(&attr.value).map_err(|_| err())?.into_owned()),
            "data-ui-slot" => {
                unescape(&attr.value).map_err(|_| err())?;
            }
            _ => {}
        }
    }
    bound.push(slot.ok_or_else(err)?);
    Ok(())
}

fn bindings(page: &Value, source: &str) -> Result<()> {
    let id = required(page, "id")?;
    let tag = format!("ui-{id}-layout");
    let err = || invalid(format!("Invalid HTML view bindings: {id}"));
    let mut reader = Reader::from_str(source);
    // HTML text can contain bare ampersands. Slot values still require valid escapes.
    reader.config_mut().allow_dangling_amp = true;
    let (mut depth, mut roots, mut bound) = (0usize, 0, vec![]);
    loop {
        let event = reader.read_event().map_err(|_| err())?;
        match &event {
            Event::Start(el) | Event::Empty(el) => {
                bind_element(el, depth, &tag, &mut bound, &err)?;
                roots += usize::from(depth == 0);
                depth += usize::from(matches!(event, Event::Start(_)));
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
fn stamped(file: &str, body: &str) -> String {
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
fn conflict(dest: &Path, name: &str, before: Option<&[u8]>, backup: bool) -> Result<CommandError> {
    let mut note = format!("Modified or unmanaged: {name}");
    if backup && let Some(content) = before {
        use std::io::Write;
        let mut backup = tempfile::Builder::new()
            .prefix(&(name.to_owned() + "."))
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
    Ok(CommandError::new("CONFLICT", note))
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
            let backup = !strict && old.contains_key(name);
            return Err(conflict(&dest, name, before.as_deref(), backup)?);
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

fn rollback(plan: &[Change]) -> Result<()> {
    for done in plan.iter().rev() {
        if crate::storage::optional(&done.path)? != done.new {
            return Err(invalid("Rollback conflict"));
        }
        if let Some(bytes) = &done.old {
            atomic_write(&done.path, bytes)?
        } else {
            fs::remove_file(&done.path)?
        }
    }
    Ok(())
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
            rollback(&plan[..i])?;
            return Err(error.into());
        }
    }
    Ok(())
}

fn check_views<'a>(root: &Path, b: &'a Value, strict: bool) -> Result<Vec<&'a str>> {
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
    Ok(pending)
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
    let mut files = crate::target_html::compile_with(b, &data, &custom).map_err(invalid)?;
    for (name, body) in &mut files {
        *body = stamped(name, body);
    }
    let pending = check_views(root, b, strict)?;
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

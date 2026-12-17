use super::*;
use quick_xml::{Reader, escape::unescape, events::Event};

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

pub(super) fn bindings(page: &Value, source: &str) -> Result<()> {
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

pub(super) fn stamped(file: &str, body: &str) -> String {
    let text = body.replace("\r\n", "\n").trim_end().to_owned() + "\n";
    let mark = format!("ui-manager sha256:{}", sha(&text));
    if file.ends_with(".svg") || file.ends_with(".html") {
        format!("<!-- {mark} -->\n{text}")
    } else {
        format!("/* {mark} */\n{text}")
    }
}

pub(super) fn output(root: &Path, name: &str) -> Result<PathBuf> {
    let allowed = matches!(
        name,
        "index.html" | "tokens.css" | "layout.css" | "icons-sprite.svg"
    ) || name.strip_suffix(".layout.js").is_some_and(slug);
    if !allowed {
        return Err(invalid("Invalid generated file name"));
    }
    under(root, &format!("src/ui-gen/{name}"))
}

//! Rebuild SVG geometry from a validated private import. Raw XML never enters
//! the generated JS template or the output sprite, even after a manual edit.
use super::*;
use quick_xml::{
    Reader,
    escape::unescape,
    events::{BytesStart, Event},
};

const ERR: &str = "Invalid private SVG";

fn geometry_key(key: &str) -> bool {
    matches!(
        key,
        "viewBox"
            | "fill"
            | "stroke"
            | "stroke-width"
            | "stroke-linecap"
            | "stroke-linejoin"
            | "stroke-miterlimit"
            | "fill-rule"
            | "clip-rule"
            | "opacity"
            | "d"
            | "points"
            | "r"
            | "rx"
            | "ry"
            | "cx"
            | "cy"
            | "x"
            | "y"
            | "x1"
            | "y1"
            | "x2"
            | "y2"
            | "width"
            | "height"
    )
}

fn geometry(key: &str, value: &str) -> bool {
    if key == "xmlns" {
        return value == "http://www.w3.org/2000/svg";
    }
    if !geometry_key(key)
        || value.is_empty()
        || !value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"_#., +-\r\n\t".contains(&b))
    {
        return false;
    }
    if key == "viewBox" {
        let nums = value
            .split(|c: char| c.is_ascii_whitespace() || c == ',')
            .filter(|s| !s.is_empty())
            .map(|s| s.parse::<f64>().unwrap_or(f64::NAN))
            .collect::<Vec<_>>();
        return nums.len() == 4
            && nums.iter().all(|n| n.is_finite())
            && nums[2] > 0.
            && nums[3] > 0.;
    }
    true
}

pub(super) fn symbol(id: &str, source: &str) -> Result<String, String> {
    let short = id.strip_prefix("custom:").ok_or(ERR)?;
    slug(&json!(short))?;
    let (header, raw) = source.split_once('\n').ok_or(ERR)?;
    let record = header
        .trim_end()
        .strip_prefix("<!-- ")
        .and_then(|s| s.strip_suffix(" -->"))
        .ok_or(ERR)?;
    let rights: Value = serde_json::from_str(record).map_err(|_| ERR)?;
    let digest = text(&rights["sourceSha256"])?;
    let author = text(&rights["author"])?;
    if short.len() > 96
        || rights["scope"] != "project"
        || digest.len() != 64
        || !digest.bytes().all(|c| c.is_ascii_hexdigit())
    {
        return Err(ERR.into());
    }
    let mut output = String::new();
    match text(&rights["license"])? {
        "owned" => {}
        "MIT" => {
            let notice = text(&rights["notice"])?;
            if !notice.contains(author)
                || !notice
                    .to_ascii_lowercase()
                    .contains("permission is hereby granted")
            {
                return Err(ERR.into());
            }
            writeln!(output, "<metadata>{}</metadata>", esc(notice)).unwrap()
        }
        _ => return Err(ERR.into()),
    }
    render_symbol(id, raw, output)
}

fn attributes(el: &BytesStart<'_>, output: &mut String) -> Result<(), String> {
    for attr in el.attributes() {
        let attr = attr.map_err(|_| ERR)?;
        let key = attr.key.as_ref();
        let val = unescape(&attr.value).map_err(|_| ERR)?;
        if !geometry(key, &val) {
            return Err(ERR.into());
        }
        if key != "xmlns" {
            write!(output, " {key}=\"{val}\"").unwrap()
        }
    }
    output.push('>');
    Ok(())
}

fn open_element(el: &BytesStart<'_>, output: &mut String) -> Result<(), String> {
    write!(output, "<{}", el.name().0).unwrap();
    attributes(el, output)
}

fn is_shape(name: &str) -> bool {
    matches!(
        name,
        "path" | "circle" | "line" | "ellipse" | "rect" | "polyline" | "polygon"
    )
}

fn render_symbol(id: &str, raw: &str, mut output: String) -> Result<String, String> {
    let mut reader = Reader::from_str(raw);
    let (mut depth, mut seen, mut shapes) = (0_usize, false, 0_usize);
    loop {
        match reader.read_event().map_err(|_| ERR)? {
            Event::Start(el) if depth == 0 && !seen && el.name().as_ref() == "svg" => {
                write!(output, "<symbol id=\"{id}\"").unwrap();
                attributes(&el, &mut output)?;
                seen = true;
                depth = 1;
            }
            Event::Start(el)
                if (1..32).contains(&depth) && (el.name().0 == "g" || is_shape(el.name().0)) =>
            {
                open_element(&el, &mut output)?;
                shapes += usize::from(el.name().0 != "g");
                depth += 1;
            }
            Event::Empty(el) if seen && (1..32).contains(&depth) && is_shape(el.name().0) => {
                open_element(&el, &mut output)?;
                write!(output, "</{}>", el.name().0).unwrap();
                shapes += 1;
            }
            Event::End(_) if depth == 1 => {
                output.push_str("</symbol>");
                depth = 0;
            }
            Event::End(el) if depth > 1 => {
                write!(output, "</{}>", el.name().as_ref()).unwrap();
                depth -= 1;
            }
            Event::Text(text) if text.bytes().all(|c| c.is_ascii_whitespace()) => {}
            Event::Eof if seen && depth == 0 && shapes > 0 => return Ok(output),
            _ => return Err(ERR.into()),
        }
    }
}

#[test]
fn private_symbol_allows_geometry_and_rejects_unsafe_xml() {
    let render = |xml| render_symbol("custom:mark", xml, String::new());
    assert_eq!(
        render(r#"<svg viewBox="0 0 24 24"><path d="M0 0h1"/></svg>"#).unwrap(),
        r#"<symbol id="custom:mark" viewBox="0 0 24 24"><path d="M0 0h1"></path></symbol>"#
    );
    assert_eq!(
        render("<svg><g><path></path></g></svg>").unwrap(),
        r#"<symbol id="custom:mark"><g><path></path></g></symbol>"#
    );
    for xml in [
        r#"<svg><g/><path d="M0 0h1"/></svg>"#,
        "<svg><svg/><path/></svg>",
        "<svg><script/><path/></svg>",
        "<svg><path/></svg><path/>",
        r#"<svg onload="run"><path/></svg>"#,
        r#"<svg><path href="link"/></svg>"#,
        "<svg><path/><script></script></svg>",
        "<svg><path/><foreignObject/></svg>",
        r#"<svg><path d="M0&bogus;1"/></svg>"#,
    ] {
        assert_eq!(render(xml).unwrap_err(), ERR, "{xml}");
    }
}

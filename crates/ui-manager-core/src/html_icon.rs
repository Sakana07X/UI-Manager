//! Rebuild SVG geometry from a validated private import. Raw XML never enters
//! the generated JS template or the output sprite, even after a manual edit.
use super::*;
use quick_xml::{Reader, events::Event};

fn geometry(key: &str, value: &str) -> bool {
    if key == "xmlns" {
        return value == "http://www.w3.org/2000/svg";
    }
    if !matches!(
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
    ) || value.is_empty()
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
    const ERR: &str = "Invalid private SVG";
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
    let mut reader = Reader::from_str(raw);
    let (mut depth, mut count, mut seen) = (0_usize, 0_usize, false);
    loop {
        match reader.read_event().map_err(|_| ERR)? {
            Event::Start(el) => {
                let key = el.name();
                let name = std::str::from_utf8(key.as_ref()).map_err(|_| ERR)?;
                if depth == 0 && !seen && name == "svg" {
                    write!(output, "<symbol id=\"{id}\"").unwrap();
                    seen = true;
                } else if (1..32).contains(&depth)
                    && matches!(
                        name,
                        "path"
                            | "circle"
                            | "line"
                            | "ellipse"
                            | "rect"
                            | "polyline"
                            | "polygon"
                            | "g"
                    )
                {
                    write!(output, "<{name}").unwrap();
                    if name != "g" {
                        count += 1
                    }
                } else {
                    return Err(ERR.into());
                }
                for attr in el.attributes() {
                    let attr = attr.map_err(|_| ERR)?;
                    let key = std::str::from_utf8(attr.key.as_ref()).map_err(|_| ERR)?;
                    let val = attr.unescape_value().map_err(|_| ERR)?;
                    if !geometry(key, &val) {
                        return Err(ERR.into());
                    }
                    if key != "xmlns" {
                        write!(output, " {key}=\"{val}\"").unwrap()
                    }
                }
                output.push('>');
                depth += 1;
            }
            Event::End(el) => {
                depth = depth.checked_sub(1).ok_or(ERR)?;
                if depth == 0 {
                    output.push_str("</symbol>")
                } else {
                    write!(
                        output,
                        "</{}>",
                        std::str::from_utf8(el.name().as_ref()).map_err(|_| ERR)?
                    )
                    .unwrap()
                }
            }
            Event::Text(text) if text.as_ref().iter().all(|c| c.is_ascii_whitespace()) => {}
            Event::Eof if seen && depth == 0 && count > 0 => return Ok(output),
            _ => return Err(ERR.into()),
        }
    }
}

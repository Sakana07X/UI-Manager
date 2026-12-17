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
    render_symbol(id, raw, metadata(&rights, author)?)
}

fn metadata(rights: &Value, author: &str) -> Result<String, String> {
    let license = text(&rights["license"])?;
    if license == "owned" && rights.get("notice").is_none() {
        return Ok(String::new());
    }
    let notice = text(&rights["notice"])?;
    if author.trim().is_empty() || !notice.contains(author) || notice.len() > 65536 {
        return Err(ERR.into());
    }
    let body = notice
        .replace(',', " ")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    if !license_terms(license, &body.to_ascii_lowercase()) {
        return Err(ERR.into());
    }
    Ok(format!("<metadata>{}</metadata>\n", esc(notice)))
}

fn license_terms(license: &str, body: &str) -> bool {
    let has = |terms: &[&str]| terms.iter().all(|s| body.contains(s));
    match license {
        "MIT" => {
            has(&["copyright", "permission is hereby granted"])
                && (has(&["without warranty"]) || has(&["provided", "as is"]))
        }
        "Apache-2.0" => has(&[
            "apache license version 2.0",
            "terms and conditions for use reproduction and distribution",
            "grant of copyright license",
        ]),
        "BSD-2-Clause" | "BSD-3-Clause" => {
            has(&[
                "redistribution and use in source and binary forms",
                "redistributions of source code must retain",
                "redistributions in binary form must reproduce",
                "this list of conditions",
                "following disclaimer",
            ]) && has(&["neither the name"]) == (license == "BSD-3-Clause")
                && has(&["endorse or promote"]) == (license == "BSD-3-Clause")
        }
        "ISC" => has(&[
            "permission to use copy modify",
            "distribute this software",
            "disclaims all warranties",
        ]),
        "CC-BY-4.0" => has(&[
            "creative commons",
            "attribution 4.0 international",
            "licensed rights",
            "license conditions",
        ]),
        _ => false,
    }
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

#[cfg(test)]
const BSD: &str = include_str!("../../../tools/windows/licenses/alloc-stdlib.txt");

#[cfg(test)]
fn licenses(two_clause: &str) -> [(&str, &str); 6] {
    const MIT: &str = "Permission is hereby granted. Provided without warranty.";
    [
        ("MIT", MIT),
        (
            "Apache-2.0",
            "Apache License,\n Version 2.0\nTERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION\n2. Grant of Copyright License.",
        ),
        ("BSD-2-Clause", two_clause),
        ("BSD-3-Clause", BSD),
        (
            "ISC",
            "Permission to use, copy, modify, and/or distribute this software.\nTHE AUTHOR DISCLAIMS ALL WARRANTIES.",
        ),
        (
            "CC-BY-4.0",
            "Creative Commons Attribution 4.0 International Public License\nBy exercising the Licensed Rights.\nSection 3 – License Conditions.",
        ),
    ]
}

#[test]
fn private_symbol_retains_attribution_as_escaped_text() {
    let render = |r: &Value| symbol("custom:x", &format!("<!-- {r} -->\n<svg><path/></svg>"));
    let mut rights =
        json!({"author":"Ada","scope":"project","sourceSha256":"a".repeat(64),"license":"owned"});
    assert!(!render(&rights).unwrap().contains("metadata"));
    let two_clause = BSD
        .lines()
        .filter(|s| !s.starts_with("3. "))
        .collect::<Vec<_>>()
        .join("\n");
    for (license, body) in licenses(&two_clause) {
        rights["license"] = json!(license);
        rights["notice"] = Value::Null;
        assert!(render(&rights).is_err());
        rights["notice"] = json!(format!("Copyright Ada & <Team>\n{body}"));
        let output = render(&rights).unwrap();
        let expected = format!("<metadata>Copyright Ada &amp; &lt;Team&gt;\n{body}</metadata>\n");
        assert!(output.starts_with(&expected));
        assert!(!output.contains("MIT License"));
        let marker = body
            .lines()
            .find(|s| s.starts_with("Redistribution"))
            .unwrap_or_else(|| body.lines().next().unwrap());
        rights["notice"] = json!(format!("Ada {marker}"));
        assert!(render(&rights).is_err());
    }
    rights["license"] = json!("unknown");
    assert!(render(&rights).is_err());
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

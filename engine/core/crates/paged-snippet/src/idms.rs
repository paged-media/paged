/*
 * This file is part of paged (https://paged.media).
 *
 * paged is free software: you may redistribute it and/or modify it under the
 * terms of the GNU Affero General Public License, version 3, as published by
 * the Free Software Foundation, OR under the Paged Media Enterprise License
 * (PMEL), a commercial license available from And The Next GmbH. Full
 * copyright and license information is available in LICENSE.md, distributed
 * with this source code.
 *
 * paged is distributed in the hope that it will be useful, but WITHOUT ANY
 * WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS
 * FOR A PARTICULAR PURPOSE. See the licenses for details.
 *
 *  @copyright  Copyright (c) And The Next GmbH
 *  @license    AGPL-3.0-only OR Paged Media Enterprise License (PMEL)
 */

//! An IDML snippet (`.idms`) is an IDML package flattened into one XML
//! document: under one `<Document>`, the resources (colours, swatches,
//! inks, stroke styles, fonts, style groups), the layers, one `<Spread>`
//! holding the page items (no `<Page>`), and the stories — the form
//! InDesign writes and places. [`to_snippet`] flattens a package,
//! [`to_package`] unflattens a snippet onto one page, so the IDML reader
//! and writer the engine already has do all the reading and writing.
//!
//! A snippet's page items are positioned in their spread as InDesign lays
//! a single page out: the page centred on the spread's origin. A package
//! whose page sits elsewhere in its spread is moved to that convention on
//! the way out, and a snippet is unflattened onto a page so placed.

use quick_xml::events::Event;
use quick_xml::Reader;

/// The processing instructions every snippet starts with.
pub const SNIPPET_HEADER: &str = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n\
<?aid style=\"50\" type=\"snippet\" readerVersion=\"6.0\" featureSet=\"257\" product=\"20.0(32)\" ?>\n\
<?aid SnippetType=\"PageItem\"?>\n";

const MIME: &str = "application/vnd.adobe.indesign-idml-package";
const NS: &str = "http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging";

/// One element directly under a document's root: its name and its text.
#[derive(Debug, Clone)]
struct Child<'a> {
    name: String,
    text: &'a str,
}

/// The root element's name and start tag, and its children's spans.
fn children(xml: &str) -> Result<(String, String, Vec<Child<'_>>), String> {
    let mut reader = Reader::from_str(xml);
    let mut depth = 0usize;
    let mut root: Option<(String, String)> = None;
    let mut out = Vec::new();
    let mut open: Option<(String, usize)> = None;
    loop {
        let before = reader.buffer_position() as usize;
        let event = reader.read_event().map_err(|e| format!("not XML: {e}"))?;
        let after = reader.buffer_position() as usize;
        match event {
            Event::Start(e) => {
                let name = String::from_utf8_lossy(e.name().as_ref()).into_owned();
                if depth == 0 {
                    root = Some((name, xml[before..after].to_string()));
                } else if depth == 1 {
                    open = Some((name, before));
                }
                depth += 1;
            }
            Event::End(_) => {
                depth = depth.saturating_sub(1);
                if depth == 1 {
                    if let Some((name, start)) = open.take() {
                        out.push(Child {
                            name,
                            text: &xml[start..after],
                        });
                    }
                }
            }
            Event::Empty(e) => {
                let name = String::from_utf8_lossy(e.name().as_ref()).into_owned();
                if depth == 0 {
                    root = Some((name, xml[before..after].to_string()));
                } else if depth == 1 {
                    out.push(Child {
                        name,
                        text: &xml[before..after],
                    });
                }
            }
            Event::Eof => break,
            _ => {}
        }
    }
    let (name, tag) = root.ok_or("no root element")?;
    Ok((name, tag, out))
}

/// An attribute of an element's start tag (the text up to its first `>`).
fn attr(element: &str, name: &str) -> Option<String> {
    let tag = &element[..element.find('>').unwrap_or(element.len())];
    let needle = format!(" {name}=\"");
    let at = tag.find(&needle)? + needle.len();
    let end = tag[at..].find('"')? + at;
    Some(tag[at..end].to_string())
}

fn numbers(s: &str) -> Vec<f64> {
    s.split_whitespace()
        .filter_map(|n| n.parse::<f64>().ok())
        .collect()
}

/// `element` with `(dx, dy)` added to its start tag's `ItemTransform`.
fn translated(element: &str, dx: f64, dy: f64) -> String {
    let end = element.find('>').unwrap_or(element.len());
    let needle = " ItemTransform=\"";
    let Some(at) = element[..end].find(needle).map(|i| i + needle.len()) else {
        return element.to_string();
    };
    let Some(close) = element[at..].find('"').map(|i| i + at) else {
        return element.to_string();
    };
    let m = numbers(&element[at..close]);
    if m.len() != 6 {
        return element.to_string();
    }
    let fmt = |v: f64| {
        let s = format!("{v:.6}");
        let s = s.trim_end_matches('0').trim_end_matches('.');
        if s == "-0" {
            "0".to_string()
        } else {
            s.to_string()
        }
    };
    format!(
        "{}{} {} {} {} {} {}{}",
        &element[..at],
        fmt(m[0]),
        fmt(m[1]),
        fmt(m[2]),
        fmt(m[3]),
        fmt(m[4] + dx),
        fmt(m[5] + dy),
        &element[close..]
    )
}

fn read_entry(archive: &mut zip::ZipArchive<std::io::Cursor<&[u8]>>, name: &str) -> Option<String> {
    use std::io::Read;
    let mut f = archive.by_name(name).ok()?;
    let mut s = String::new();
    f.read_to_string(&mut s).ok()?;
    Some(s)
}

/// Flatten an IDML package into a snippet: its resources, layers, the page
/// items of its spreads (as one spread) and its stories.
pub fn to_snippet(idml: &[u8]) -> Result<String, String> {
    let mut archive = zip::ZipArchive::new(std::io::Cursor::new(idml))
        .map_err(|e| format!("not an IDML package: {e}"))?;
    let designmap = read_entry(&mut archive, "designmap.xml").ok_or("no designmap.xml")?;
    let (_, root_tag, entries) = children(&designmap)?;
    let dom = attr(&root_tag, "DOMVersion").unwrap_or_else(|| "20.0".into());
    let mut body = String::new();
    let mut push = |text: &str| {
        body.push('\t');
        body.push_str(text.trim());
        body.push('\n');
    };
    let src = |c: &Child<'_>| attr(c.text, "src");
    // Resources, in the order InDesign writes them.
    for part in ["idPkg:Graphic", "idPkg:Fonts", "idPkg:Styles"] {
        for e in entries.iter().filter(|c| c.name == part) {
            let Some(text) = src(e).and_then(|p| read_entry(&mut archive, &p)) else {
                continue;
            };
            let (_, _, kids) = children(&text)?;
            for k in kids.iter().filter(|k| k.name != "ColorGroup") {
                push(k.text);
            }
        }
    }
    for e in entries.iter().filter(|c| c.name == "idPkg:Preferences") {
        if let Some(text) = src(e).and_then(|p| read_entry(&mut archive, &p)) {
            let (_, _, kids) = children(&text)?;
            for k in kids
                .iter()
                .filter(|k| k.name == "TransparencyDefaultContainerObject")
            {
                push(k.text);
            }
        }
    }
    for e in entries
        .iter()
        .filter(|c| c.name == "Layer" || c.name == "NumberingList")
    {
        push(e.text);
    }
    // The page items, as InDesign positions them: the page centred.
    let mut spread_self = String::from("snippet");
    let mut items = String::new();
    for e in entries.iter().filter(|c| c.name == "idPkg:Spread") {
        let Some(text) = src(e).and_then(|p| read_entry(&mut archive, &p)) else {
            continue;
        };
        let (_, _, kids) = children(&text)?;
        let Some(spread) = kids.iter().find(|k| k.name == "Spread") else {
            continue;
        };
        if let Some(id) = attr(spread.text, "Self") {
            spread_self = id;
        }
        let inner = spread
            .text
            .find('>')
            .map(|i| &spread.text[i + 1..spread.text.len() - "</Spread>".len()])
            .unwrap_or("");
        let wrapped = format!("<Spread>{inner}</Spread>");
        let (_, _, members) = children(&wrapped)?;
        let page = members.iter().find(|m| m.name == "Page");
        let (dx, dy) = page.map_or((0.0, 0.0), |p| {
            let b = numbers(&attr(p.text, "GeometricBounds").unwrap_or_default());
            let t = numbers(&attr(p.text, "ItemTransform").unwrap_or_default());
            if b.len() != 4 || t.len() != 6 {
                return (0.0, 0.0);
            }
            let (w, h) = (b[3] - b[1], b[2] - b[0]);
            let (left, top) = (t[4] + b[1], t[5] + b[0]);
            (-w / 2.0 - left, -h / 2.0 - top)
        });
        for m in members
            .iter()
            .filter(|m| m.name != "Page" && !m.name.ends_with("Preference"))
        {
            items.push_str("\t\t");
            items.push_str(translated(m.text.trim(), dx, dy).as_str());
            items.push('\n');
        }
    }
    body.push_str(&format!(
        "\t<Spread Self=\"{spread_self}\">\n{items}\t</Spread>\n"
    ));
    for e in entries.iter().filter(|c| c.name == "idPkg:Story") {
        let Some(text) = src(e).and_then(|p| read_entry(&mut archive, &p)) else {
            continue;
        };
        let (_, _, kids) = children(&text)?;
        for k in kids.iter().filter(|k| k.name == "Story") {
            body.push('\t');
            body.push_str(k.text.trim());
            body.push('\n');
        }
    }
    // Colour groups last, as InDesign writes them.
    for e in entries.iter().filter(|c| c.name == "idPkg:Graphic") {
        if let Some(text) = src(e).and_then(|p| read_entry(&mut archive, &p)) {
            let (_, _, kids) = children(&text)?;
            for k in kids.iter().filter(|k| k.name == "ColorGroup") {
                body.push('\t');
                body.push_str(k.text.trim());
                body.push('\n');
            }
        }
    }
    Ok(format!(
        "{SNIPPET_HEADER}<Document DOMVersion=\"{dom}\" Self=\"d\">\n{body}</Document>\n"
    ))
}

/// Where a snippet's element goes in a package.
fn part_of(name: &str) -> &'static str {
    match name {
        "Color" | "Ink" | "PastedSmoothShade" | "Swatch" | "Gradient" | "ColorGroup" | "Tint"
        | "MixedInkGroup" | "MixedInk" | "StrokeStyle" | "DashedStrokeStyle"
        | "DottedStrokeStyle" | "StripedStrokeStyle" => "Graphic",
        "FontFamily" | "CompositeFont" => "Fonts",
        "RootCharacterStyleGroup"
        | "RootParagraphStyleGroup"
        | "RootCellStyleGroup"
        | "RootTableStyleGroup"
        | "RootObjectStyleGroup"
        | "TOCStyle"
        | "TrapPreset" => "Styles",
        "TransparencyDefaultContainerObject" => "Preferences",
        n if n.ends_with("Preference") => "Preferences",
        "Spread" => "Spread",
        "Story" => "Story",
        n if n.contains(':') => "drop",
        _ => "designmap",
    }
}

fn xml(body: &str) -> String {
    format!("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n{body}")
}

/// Unflatten a snippet onto one page of `width` × `height` pt, centred on
/// its spread's origin as InDesign lays a page out: an IDML package the
/// engine's reader opens.
pub fn to_package(idms: &str, width: f64, height: f64) -> Result<Vec<u8>, String> {
    let (root, root_tag, kids) = children(idms)?;
    if root != "Document" {
        return Err(format!("not an IDML snippet: its root is <{root}>"));
    }
    if !kids.iter().any(|k| k.name == "Spread") {
        return Err("the snippet holds no page items (no <Spread>)".into());
    }
    let dom = attr(&root_tag, "DOMVersion").unwrap_or_else(|| "20.0".into());
    let mut graphic = String::new();
    let mut fonts = String::new();
    let mut styles = String::new();
    let mut prefs = String::new();
    let mut designmap_items = String::new();
    let mut items = String::new();
    let mut stories: Vec<(String, String)> = Vec::new();
    let mut layers = 0;
    for k in &kids {
        let text = k.text.trim();
        match part_of(&k.name) {
            "Graphic" => graphic.push_str(text),
            "Fonts" => fonts.push_str(text),
            "Styles" => styles.push_str(text),
            "Preferences" => prefs.push_str(text),
            "Spread" => {
                let inner = text
                    .find('>')
                    .filter(|_| !text.ends_with("/>"))
                    .map(|i| &text[i + 1..text.len() - "</Spread>".len()])
                    .unwrap_or("");
                items.push_str(inner);
            }
            "Story" => {
                let id = attr(text, "Self").unwrap_or_else(|| format!("s{}", stories.len()));
                stories.push((id, text.to_string()));
            }
            "drop" => {}
            _ => {
                if k.name == "Layer" {
                    layers += 1;
                }
                designmap_items.push_str(text);
                designmap_items.push('\n');
            }
        }
    }
    if layers == 0 {
        designmap_items.push_str("<Layer Self=\"snippet_layer\" Name=\"Layer 1\" Visible=\"true\" Locked=\"false\" Printable=\"true\"/>\n");
    }
    let pkg = |tag: &str, body: &str| {
        xml(&format!(
            "<idPkg:{tag} xmlns:idPkg=\"{NS}\" DOMVersion=\"{dom}\">{body}</idPkg:{tag}>"
        ))
    };
    let story_refs: String = stories
        .iter()
        .map(|(id, _)| format!("<idPkg:Story src=\"Stories/Story_{id}.xml\"/>\n"))
        .collect();
    let designmap = xml(&format!(
        "<?aid style=\"50\" type=\"document\" readerVersion=\"6.0\" featureSet=\"257\" product=\"20.0(32)\"?>\n\
<Document xmlns:idPkg=\"{NS}\" DOMVersion=\"{dom}\" Self=\"d\" StoryList=\"{}\" Name=\"snippet.indd\">\n\
<idPkg:Graphic src=\"Resources/Graphic.xml\"/>\n\
<idPkg:Fonts src=\"Resources/Fonts.xml\"/>\n\
<idPkg:Styles src=\"Resources/Styles.xml\"/>\n\
<idPkg:Preferences src=\"Resources/Preferences.xml\"/>\n\
{designmap_items}<idPkg:Spread src=\"Spreads/Spread_snippet.xml\"/>\n\
{story_refs}</Document>",
        stories
            .iter()
            .map(|(id, _)| id.as_str())
            .collect::<Vec<_>>()
            .join(" ")
    ));
    let spread = xml(&format!(
        "<idPkg:Spread xmlns:idPkg=\"{NS}\" DOMVersion=\"{dom}\">\n\
<Spread Self=\"snippet_spread\" PageCount=\"1\" ItemTransform=\"1 0 0 1 0 0\">\n\
<Page Self=\"snippet_page\" Name=\"1\" GeometricBounds=\"0 0 {height} {width}\" \
ItemTransform=\"1 0 0 1 {} {}\" AppliedMaster=\"n\"/>\n{items}\n</Spread></idPkg:Spread>",
        -width / 2.0,
        -height / 2.0
    ));
    let preferences = pkg(
        "Preferences",
        &format!(
            "<DocumentPreference PageHeight=\"{height}\" PageWidth=\"{width}\" PagesPerDocument=\"1\" \
FacingPages=\"false\"/>{prefs}"
        ),
    );
    let mut zip = paged_ocf::OcfZip::new(MIME.as_bytes()).map_err(|e| e.to_string())?;
    let mut put = |name: &str, body: &str| zip.put(name, body.as_bytes(), false);
    let container = xml(
        "<container xmlns=\"urn:oasis:names:tc:opendocument:xmlns:container\" version=\"1.0\">\
<rootfiles><rootfile full-path=\"designmap.xml\" media-type=\"text/xml\"/></rootfiles></container>",
    );
    let written = (|| -> zip::result::ZipResult<()> {
        put("designmap.xml", &designmap)?;
        put("META-INF/container.xml", &container)?;
        put("Resources/Graphic.xml", &pkg("Graphic", &graphic))?;
        put("Resources/Fonts.xml", &pkg("Fonts", &fonts))?;
        put("Resources/Styles.xml", &pkg("Styles", &styles))?;
        put("Resources/Preferences.xml", &preferences)?;
        put("Spreads/Spread_snippet.xml", &spread)?;
        for (id, text) in &stories {
            put(&format!("Stories/Story_{id}.xml"), &pkg("Story", text))?;
        }
        Ok(())
    })();
    written.map_err(|e| e.to_string())?;
    zip.finish().map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn children_are_spans_of_the_root() {
        let (root, tag, kids) =
            children("<?xml version=\"1.0\"?>\n<Document A=\"1\">\n\t<X/>\n\t<Y a=\"b\">t<Z/></Y>\n</Document>")
                .unwrap();
        assert_eq!(root, "Document");
        assert_eq!(attr(&tag, "A").as_deref(), Some("1"));
        let names: Vec<&str> = kids.iter().map(|k| k.name.as_str()).collect();
        assert_eq!(names, ["X", "Y"]);
        assert_eq!(kids[1].text, "<Y a=\"b\">t<Z/></Y>");
    }

    #[test]
    fn a_transform_moves_by_its_translation() {
        assert_eq!(
            translated(
                "<TextFrame Self=\"u1\" ItemTransform=\"1 0 0 1 10 20\">x",
                -5.0,
                2.5
            ),
            "<TextFrame Self=\"u1\" ItemTransform=\"1 0 0 1 5 22.5\">x"
        );
        assert_eq!(
            translated("<Group Self=\"g\">", 1.0, 1.0),
            "<Group Self=\"g\">"
        );
    }
}

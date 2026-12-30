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

//! A document as an InDesign Data Merge template (data ADR 559): its IDML
//! with a `<<field>>` where a variable or an image binding stands, and the
//! records as the UTF-16 CSV InDesign merges.
//!
//! What InDesign writes, and reads back as its own (held on a template it
//! saved, `test/fixtures/indesign-datamerge`):
//!
//! - a text placeholder is a `HyperlinkTextSource` around the literal
//!   `<<field>>`, with a hidden `HyperlinkURLDestination` `DBF_<field>` per
//!   field and a `Hyperlink` per placeholder in the designmap;
//! - a picture placeholder is a `DataMergeImagePlaceholder` naming its frame;
//! - `Resources/Preferences.xml` names the data source. Picture columns are
//!   called `@field` in it.
//!
//! The parts of paged's own container are left out: InDesign drops them.

use std::collections::BTreeMap;

use data_core::Binding;
use paged_fmt::xml::{escape_attr, escape_text};

use crate::core::DataSession;

/// A part of the package: its name and bytes.
pub type Part = (String, Vec<u8>);

/// A data field as it stands in the document.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PlacedField {
    /// The variable binding it shows.
    pub binding: String,
    pub at: PlacedAt,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PlacedAt {
    /// `len` characters of a story, from `offset`.
    Text {
        story: String,
        offset: u32,
        len: u32,
    },
    /// Every instance of a text variable, by its `Self`.
    Variable(String),
}

/// What of a document becomes a placeholder, and of which data.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Fields {
    /// Story text by its story, offset and length, with the column.
    pub texts: Vec<(String, u32, u32, String)>,
    /// Text variables with the column.
    pub variables: Vec<(String, String)>,
    /// Picture frames with the column.
    pub images: Vec<(String, String)>,
    /// The query the columns are of.
    pub query: Option<String>,
}

/// The template, ready to be packed.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Template {
    pub parts: Vec<Part>,
    /// Every field it merges: text first, then `@picture`.
    pub fields: Vec<String>,
    /// Fields that could not be placed, with why.
    pub skipped: Vec<String>,
}

/// A bare column name: what Data Merge can merge.
fn column(expr: &str) -> Option<&str> {
    let name = expr.trim();
    let mut bytes = name.bytes();
    let first = bytes.next()?;
    let starts = first.is_ascii_alphabetic() || first == b'_';
    let plain = bytes.all(|b| b.is_ascii_alphanumeric() || b == b'_');
    (starts && plain).then_some(name)
}

/// The placeholders the document's bindings make: those whose expression is
/// a column. `frames` says where each image binding's picture is.
pub fn fields_of(
    data: &DataSession,
    placed: &[PlacedField],
    frames: &BTreeMap<String, String>,
) -> Fields {
    let mut out = Fields::default();
    let recipe = data.payload();
    let of = |id: &str| recipe.bindings.iter().find(|b| b.id.as_str() == id);
    for field in placed {
        let Some(Binding::Variable { expr, .. }) = of(&field.binding).map(|b| &b.binding) else {
            continue;
        };
        let Some(column) = column(expr.as_str()) else {
            continue;
        };
        match &field.at {
            PlacedAt::Variable(id) => out.variables.push((id.clone(), column.into())),
            PlacedAt::Text { story, offset, len } => {
                out.texts
                    .push((story.clone(), *offset, *len, column.into()));
            }
        }
    }
    for def in &recipe.bindings {
        let (expr, query) = match &def.binding {
            Binding::Variable { expr, query, .. } | Binding::Image { expr, query, .. } => {
                (expr.as_str(), query)
            }
            _ => continue,
        };
        let Some(column) = column(expr) else {
            continue;
        };
        out.query.get_or_insert_with(|| query.to_string());
        if let (Binding::Image { .. }, Some(frame)) = (&def.binding, frames.get(def.id.as_str())) {
            out.images.push((frame.clone(), column.into()));
        }
    }
    let first = || recipe.queries.first().map(|q| q.id.to_string());
    out.query = out.query.or_else(first);
    out
}

/// The text of a `<Content>` as it reads.
fn unescape(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(at) = rest.find('&') {
        out.push_str(&rest[..at]);
        rest = &rest[at..];
        let entity = rest.find(';').map(|end| (&rest[1..end], end + 1));
        let code = entity.and_then(|(name, _)| match name {
            "lt" => Some('<'),
            "gt" => Some('>'),
            "quot" => Some('"'),
            "apos" => Some('\''),
            "amp" => Some('&'),
            _ => {
                let n = name.strip_prefix('#')?;
                let n = match n.strip_prefix('x') {
                    Some(hex) => u32::from_str_radix(hex, 16),
                    None => n.parse(),
                };
                char::from_u32(n.ok()?)
            }
        });
        match (code, entity) {
            (Some(c), Some((_, len))) => {
                out.push(c);
                rest = &rest[len..];
            }
            _ => {
                out.push('&');
                rest = &rest[1..];
            }
        }
    }
    out.push_str(rest);
    out
}

const CONTENT: &str = "<Content>";
const CONTENT_END: &str = "</Content>";

/// Write `xml` again with each text run (`<Content>…</Content>`) as `on`
/// writes it: given where the run starts and its escaped text, `None` leaves
/// it as it is.
fn each_content(xml: &str, mut on: impl FnMut(usize, &str) -> Option<String>) -> String {
    let mut out = String::with_capacity(xml.len());
    let mut done = 0;
    let mut from = 0;
    while let Some(at) = xml[from..].find(CONTENT).map(|i| from + i) {
        let body = at + CONTENT.len();
        from = body;
        let Some(end) = xml[body..].find('<').map(|i| body + i) else {
            break;
        };
        if !xml[end..].starts_with(CONTENT_END) {
            continue;
        }
        from = end + CONTENT_END.len();
        if let Some(new) = on(at, &xml[body..end]) {
            out.push_str(&xml[done..at]);
            out.push_str(&new);
            done = from;
        }
    }
    out.push_str(&xml[done..]);
    out
}

fn content(escaped: &str) -> String {
    match escaped {
        "" => String::new(),
        text => format!("{CONTENT}{text}{CONTENT_END}"),
    }
}

/// The literal `<<field>>`s of an escaped text: where each starts and ends,
/// and its name.
fn literals(body: &str) -> Vec<(usize, usize, String)> {
    const OPEN: &str = "&lt;&lt;";
    const CLOSE: &str = "&gt;&gt;";
    let mut found = Vec::new();
    let mut from = 0;
    while let Some(at) = body[from..].find(OPEN).map(|i| from + i) {
        let name = at + OPEN.len();
        let end = body[name..].find('&').map_or(body.len(), |i| name + i);
        if end > name && body[end..].starts_with(CLOSE) {
            from = end + CLOSE.len();
            found.push((at, from, body[name..end].trim().to_string()));
        } else {
            from = at + "&lt;".len();
        }
    }
    found
}

/// The placeholders written so far, each with a `Self` of its own.
struct Sources<'a> {
    /// The whole package, to keep the ids apart.
    all: &'a str,
    last: u32,
    made: Vec<(String, String)>,
}

impl Sources<'_> {
    fn id(&mut self) -> String {
        loop {
            self.last += 1;
            let id = format!("udm{}", base36(self.last));
            if !self.all.contains(&format!("Self=\"{id}\"")) {
                return id;
            }
        }
    }

    /// A `HyperlinkTextSource` around the literal `<<field>>`.
    fn place(&mut self, field: &str) -> String {
        let id = self.id();
        self.made.push((id.clone(), field.to_string()));
        format!(
            "<HyperlinkTextSource Self=\"{id}\" Name=\"Source\" Hidden=\"false\" \
             AppliedCharacterStyle=\"n\">{}</HyperlinkTextSource>",
            content(&escape_text(&format!("<<{field}>>")))
        )
    }
}

fn base36(mut n: u32) -> String {
    let mut digits = Vec::new();
    while n > 0 {
        digits.push(char::from_digit(n % 36, 36).expect("a digit of base 36"));
        n /= 36;
    }
    digits.iter().rev().collect()
}

/// The value of an attribute of the element `tag`, as written.
fn attribute<'a>(tag: &'a str, name: &str) -> Option<&'a str> {
    let at = tag.find(&format!(" {name}=\""))? + name.len() + 3;
    Some(&tag[at..at + tag[at..].find('"')?])
}

/// Our text variables' instances as placeholders.
fn variables(xml: &str, variables: &[(String, String)], sources: &mut Sources<'_>) -> String {
    const TAG: &str = "<TextVariableInstance ";
    let mut out = String::with_capacity(xml.len());
    let mut rest = xml;
    while let Some(at) = rest.find(TAG) {
        let Some(end) = rest[at..].find("/>").map(|i| at + i + 2) else {
            break;
        };
        out.push_str(&rest[..at]);
        let tag = &rest[at..end];
        let id = attribute(tag, "AssociatedTextVariable");
        let field = variables
            .iter()
            .find(|(v, _)| id == Some(escape_attr(v).as_str()));
        match field {
            Some((_, field)) => out.push_str(&sources.place(field)),
            None => out.push_str(tag),
        }
        rest = &rest[end..];
    }
    out.push_str(rest);
    out
}

/// Whether what ends at `before` opens a placeholder already.
fn in_source(before: &str) -> bool {
    let before = before.trim_end();
    before.ends_with('>')
        && before
            .rfind('<')
            .is_some_and(|at| before[at..].starts_with("<HyperlinkTextSource"))
}

/// One story with its placeholders: our text variables, the literal
/// `<<field>>`s of its text, and `placed` (offset, length and column).
fn story(
    xml: &str,
    fields: &Fields,
    mut placed: Vec<&(String, u32, u32, String)>,
    sources: &mut Sources<'_>,
    skipped: &mut Vec<String>,
) -> String {
    let xml = variables(xml, &fields.variables, sources);
    let mut out = each_content(&xml, |at, body| {
        let found = literals(body);
        if found.is_empty() || in_source(&xml[..at]) {
            return None;
        }
        let mut new = String::new();
        let mut last = 0;
        for (start, end, field) in found {
            new.push_str(&content(&body[last..start]));
            new.push_str(&sources.place(&unescape(&field)));
            last = end;
        }
        new.push_str(&content(&body[last..]));
        Some(new)
    });
    // Back to front, so an offset stays what it was.
    placed.sort_by_key(|(_, offset, ..)| std::cmp::Reverse(*offset));
    for (id, offset, len, field) in placed {
        let (from, to) = (*offset as usize, (*offset + *len) as usize);
        let mut at = 0;
        let mut done = false;
        out = each_content(&out, |_, body| {
            if done {
                return None;
            }
            let text: Vec<char> = unescape(body).chars().collect();
            let start = at;
            at += text.len();
            if from < start || to > at {
                return None;
            }
            done = true;
            let part = |chars: &[char]| content(&escape_text(&chars.iter().collect::<String>()));
            Some(format!(
                "{}{}{}",
                part(&text[..from - start]),
                sources.place(field),
                part(&text[to - start..])
            ))
        });
        if !done {
            skipped.push(format!(
                "{field}: no text at {id}@{offset} in the exported story"
            ));
        }
    }
    out
}

/// Which part holds a story: paged's writer names it `Story_Story_u0.xml`,
/// InDesign's `Story_u0.xml`.
fn story_part(parts: &[(String, String)], id: &str) -> Option<usize> {
    let flat = id.replace('/', "_");
    let bare = id.strip_prefix("Story/").unwrap_or(id);
    let named = |name: &str| {
        let name = format!("Stories/Story_{name}.xml");
        parts.iter().position(|(n, _)| *n == name)
    };
    let holds = format!("Self=\"{flat}\"");
    let holding = || {
        let mut parts = parts.iter();
        parts.position(|(n, xml)| n.starts_with("Stories/") && xml.contains(&holds))
    };
    named(&flat).or_else(|| named(bare)).or_else(holding)
}

/// The parts of the document's IDML as a Data Merge template that reads its
/// records from `data_source`.
pub fn template(parts: Vec<Part>, fields: &Fields, data_source: &str) -> Template {
    let ours = |name: &str| {
        name.starts_with("paged/") || name.starts_with("data/") || name == "manifest.json"
    };
    // The parts that change are read as text; the others go on as they are.
    let changes = |name: &str| {
        name.starts_with("Stories/")
            || name == "designmap.xml"
            || name == "Resources/Preferences.xml"
    };
    let mut texts: Vec<(String, String)> = Vec::new();
    let mut order: Vec<Result<usize, Part>> = Vec::new();
    for (name, bytes) in parts.into_iter().filter(|(name, _)| !ours(name)) {
        match (changes(&name), String::from_utf8(bytes)) {
            (true, Ok(xml)) => {
                order.push(Ok(texts.len()));
                texts.push((name, xml));
            }
            (_, Ok(text)) => order.push(Err((name, text.into_bytes()))),
            (_, Err(e)) => order.push(Err((name, e.into_bytes()))),
        }
    }
    let mut all = String::new();
    for part in &order {
        match part {
            Ok(i) => all.push_str(&texts[*i].1),
            Err((name, bytes)) if name.ends_with(".xml") => {
                all.push_str(&String::from_utf8_lossy(bytes));
            }
            Err(_) => {}
        }
    }
    let mut sources = Sources {
        all: &all,
        last: 0,
        made: Vec::new(),
    };
    let mut skipped = Vec::new();
    let mut by_part: BTreeMap<usize, Vec<&(String, u32, u32, String)>> = BTreeMap::new();
    for text in &fields.texts {
        match story_part(&texts, &text.0) {
            Some(i) => by_part.entry(i).or_default().push(text),
            None => skipped.push(format!("{}: no story part for {}", text.3, text.0)),
        }
    }
    for (i, (name, xml)) in texts.iter_mut().enumerate() {
        if name.starts_with("Stories/") {
            let placed = by_part.remove(&i).unwrap_or_default();
            *xml = story(xml, fields, placed, &mut sources, &mut skipped);
        }
    }
    let mut names: Vec<String> = Vec::new();
    for (_, field) in &sources.made {
        if !names.contains(field) {
            names.push(field.clone());
        }
    }
    let images = fields.images.iter();
    let images: Vec<_> = images.filter(|(_, f)| !names.contains(f)).collect();
    let part = |texts: &[(String, String)], name: &str| texts.iter().position(|(n, _)| n == name);
    if let Some(at) = part(&texts, "designmap.xml") {
        texts[at].1 = designmap(&texts[at].1, &names, &images, &mut sources);
    }
    if let Some(at) = part(&texts, "Resources/Preferences.xml") {
        texts[at].1 = preferences(&texts[at].1, data_source);
    }
    names.extend(images.iter().map(|(_, f)| format!("@{f}")));
    let mut texts: Vec<_> = texts.into_iter().map(Some).collect();
    let parts = order.into_iter().map(|part| match part {
        Ok(i) => {
            let (name, xml) = texts[i].take().expect("each part once");
            (name, xml.into_bytes())
        }
        Err(part) => part,
    });
    Template {
        parts: parts.collect(),
        fields: names,
        skipped,
    }
}

/// The designmap with a destination per field and a hyperlink per
/// placeholder after its last story, and the pictures' placeholders at the
/// end of the document.
fn designmap(
    xml: &str,
    fields: &[String],
    images: &[&(String, String)],
    sources: &mut Sources<'_>,
) -> String {
    let key = |field: &str| fields.iter().position(|f| f == field).map_or(0, |i| i + 1);
    let mut links = Vec::new();
    for field in fields {
        let name = escape_attr(field);
        links.push(format!(
            "<HyperlinkURLDestination Self=\"HyperlinkURLDestination/DBF_{name}\" \
             Name=\"DBF_{name}\" DestinationURL=\"DBF_{name}\" Hidden=\"true\" \
             DestinationUniqueKey=\"{}\" />",
            key(field)
        ));
    }
    for (source, field) in std::mem::take(&mut sources.made) {
        let name = escape_attr(&field);
        links.push(format!(
            "<Hyperlink Self=\"{}\" Name=\"paged {name}\" Source=\"{source}\" Visible=\"false\" \
             Highlight=\"None\" Width=\"Thin\" BorderStyle=\"Solid\" Hidden=\"false\" \
             DestinationUniqueKey=\"{}\"><Properties><BorderColor \
             type=\"enumeration\">Black</BorderColor><Destination \
             type=\"object\">HyperlinkURLDestination/DBF_{name}</Destination></Properties>\
             </Hyperlink>",
            sources.id(),
            key(&field)
        ));
    }
    let end = |xml: &str| xml.rfind("</Document>").unwrap_or(xml.len());
    let last = xml.rfind("<idPkg:Story ");
    let last = last.and_then(|at| Some(at + xml[at..].find("/>")? + 2));
    let at = last.unwrap_or_else(|| end(xml));
    let mut out = format!("{}\n{}{}", &xml[..at], links.join("\n"), &xml[at..]);
    if !images.is_empty() {
        let images = images.iter().enumerate().map(|(i, (frame, field))| {
            format!(
                "<DataMergeImagePlaceholder Self=\"dDataMergeImagePlaceholder{i}\" \
                 Field=\"{}\" PlaceholderPageItem=\"{}\" />",
                escape_attr(field),
                escape_attr(frame)
            )
        });
        let images: Vec<_> = images.collect();
        let at = end(&out);
        out.insert_str(at, &format!("{}\n", images.join("\n")));
    }
    out
}

/// The preferences with `data_source` as the file Data Merge reads.
fn preferences(xml: &str, data_source: &str) -> String {
    let mut out = xml.to_string();
    while let Some(at) = out.find("<DataMerge ") {
        let Some(end) = out[at..].find("/>").map(|i| at + i + 2) else {
            break;
        };
        let after = &out[end..];
        let end = end + (after.len() - after.trim_start().len());
        out.replace_range(at..end, "");
    }
    let source = format!(
        "<DataMerge DataSourceFileType=\"CommaSeparated\" DataSourceFile=\"{}\" />",
        escape_attr(data_source)
    );
    match out.find("<DataMergeOption ") {
        Some(at) => out.insert_str(at, &format!("{source}\n")),
        None => {
            let at = out.rfind("</idPkg:Preferences>").unwrap_or(out.len());
            out.insert_str(
                at,
                &format!(
                    "{source}<DataMergeOption FittingOption=\"Proportional\" CenterImage=\"true\" \
                     LinkImages=\"true\" RemoveBlankLines=\"true\" CreateNewDocument=\"false\" \
                     DocumentSize=\"50\" />"
                ),
            );
        }
    }
    out
}

/// The records InDesign merges: `query`'s rows in the template's columns, as
/// CSV in UTF-16LE with a byte-order mark. What could not be read is `Err`,
/// with the header alone.
pub fn records(
    data: &mut DataSession,
    query: Option<&str>,
    fields: &[String],
) -> Result<Vec<u8>, (Vec<u8>, String)> {
    let header: Vec<Option<&str>> = fields.iter().map(|f| Some(f.as_str())).collect();
    let sql = query.and_then(|q| data.query_sql(&q.into()));
    let Some(sql) = sql else {
        return Ok(csv([header]));
    };
    let sql = data_store::guard::trim_sql(sql).to_string();
    let read = match data.store_preview(&sql, usize::MAX) {
        Ok(read) => read,
        Err(e) => return Err((csv([header]), e.to_string())),
    };
    let columns = fields.iter().map(|field| {
        let name = field.strip_prefix('@').unwrap_or(field);
        read.columns.iter().position(|c| c.name == name)
    });
    let columns: Vec<Option<usize>> = columns.collect();
    let rows = read.rows.iter().map(|row| {
        let cells = columns.iter().map(|c| row.get((*c)?)?.as_deref());
        cells.collect()
    });
    Ok(csv(std::iter::once(header).chain(rows)))
}

fn csv<'a>(rows: impl IntoIterator<Item = Vec<Option<&'a str>>>) -> Vec<u8> {
    let mut text = String::from("\u{feff}");
    for row in rows {
        for (i, cell) in row.into_iter().enumerate() {
            if i > 0 {
                text.push(',');
            }
            let cell = cell.unwrap_or_default();
            if cell.contains([',', '"', '\r', '\n']) {
                text.push_str(&format!("\"{}\"", cell.replace('"', "\"\"")));
            } else {
                text.push_str(cell);
            }
        }
        text.push_str("\r\n");
    }
    text.encode_utf16().flat_map(u16::to_le_bytes).collect()
}

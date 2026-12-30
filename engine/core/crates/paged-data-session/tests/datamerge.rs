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

//! The Data Merge template (data ADR 559) against a pair InDesign saved: the
//! same document with its `<<field>>`s as text (`dm-base`), and as the
//! template InDesign made of it (`dm-minimal`).

use std::io::{Cursor, Read as _};
use std::path::Path;

use data_session::datamerge::{template, Fields, Part, Template};

fn fixture(name: &str) -> Vec<Part> {
    let path = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../../../modules/data/packages/data-bundle/test/fixtures/indesign-datamerge")
        .join(name);
    let bytes = std::fs::read(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()));
    let mut zip = zip::ZipArchive::new(Cursor::new(bytes)).unwrap();
    let parts = (0..zip.len()).map(|i| {
        let mut file = zip.by_index(i).unwrap();
        let mut bytes = Vec::new();
        file.read_to_end(&mut bytes).unwrap();
        (file.name().unwrap().into_owned(), bytes)
    });
    parts.collect()
}

fn text(parts: &[Part], name: &str) -> String {
    let (_, bytes) = parts.iter().find(|(n, _)| n == name).unwrap();
    String::from_utf8(bytes.clone()).unwrap()
}

/// What stands between each `open` and the next `close`.
fn each<'a>(xml: &'a str, open: &str, close: &str) -> Vec<&'a str> {
    let after = xml.split(open).skip(1);
    after
        .map(|s| &s[..s.find(close).unwrap_or(s.len())])
        .collect()
}

fn attr<'a>(tag: &'a str, name: &str) -> &'a str {
    each(tag, &format!("{name}=\""), "\"")
        .first()
        .copied()
        .unwrap_or_default()
}

/// The Data Merge vocabulary of a package without the ids it chose.
#[derive(Debug, PartialEq)]
struct Facts {
    /// The stories' text, each placeholder in brackets.
    story: String,
    destinations: Vec<(String, String)>,
    /// Name, the text of the source it names, and its destination.
    links: Vec<(String, String, String)>,
    images: Vec<(String, String)>,
    source: String,
}

fn facts(parts: &[Part]) -> Facts {
    let stories = parts.iter().filter(|(n, _)| n.starts_with("Stories/"));
    let stories: String = stories
        .map(|(_, b)| String::from_utf8(b.clone()).unwrap())
        .collect();
    let mut shown = String::new();
    for run in stories.split('<').skip(1) {
        let (tag, after) = run.split_once('>').unwrap_or((run, ""));
        match tag.split([' ', '/']).next().unwrap_or_default() {
            "HyperlinkTextSource" => shown.push('['),
            "" if tag == "/HyperlinkTextSource" => shown.push(']'),
            "Content" => shown.push_str(after),
            _ => {}
        }
    }
    let sources = each(&stories, "<HyperlinkTextSource ", "</HyperlinkTextSource>");
    let source = |id: &str| {
        let found = sources.iter().find(|s| attr(s, "Self") == id);
        let found = found.unwrap_or_else(|| panic!("no source {id}"));
        each(found, "<Content>", "<")[0].to_string()
    };
    let map = text(parts, "designmap.xml");
    let own = |s: &str| s.to_string();
    let destinations = each(&map, "<HyperlinkURLDestination ", "/>");
    let destinations = destinations.iter().filter(|d| attr(d, "Hidden") == "true");
    let links = each(&map, "<Hyperlink ", "</Hyperlink>");
    let links = links.iter().map(|l| {
        let to = each(l, "<Destination type=\"object\">", "<")[0];
        (own(attr(l, " Name")), source(attr(l, "Source")), own(to))
    });
    let images = each(&map, "<DataMergeImagePlaceholder ", "/>");
    let images = images
        .iter()
        .map(|i| (own(attr(i, "Field")), own(attr(i, "PlaceholderPageItem"))));
    let preferences = text(parts, "Resources/Preferences.xml");
    Facts {
        story: shown,
        destinations: destinations
            .map(|d| (own(attr(d, " Name")), own(attr(d, "DestinationURL"))))
            .collect(),
        links: links.collect(),
        images: images.collect(),
        source: each(&preferences, "<DataMerge ", "/>")[0].trim().into(),
    }
}

#[test]
fn a_document_becomes_the_template_indesign_makes_of_it() {
    let fields = Fields {
        images: vec![("uf5".into(), "photo".into())],
        ..Fields::default()
    };
    let Template {
        parts,
        fields,
        skipped,
    } = template(
        fixture("dm-base.idml"),
        &fields,
        "/tmp/paged-om-idrt-stage/dm.csv",
    );
    assert_eq!(skipped, Vec::<String>::new());
    assert_eq!(fields, ["name", "sku", "@photo"]);
    assert_eq!(facts(&parts), facts(&fixture("dm-minimal.idml")));
    let own = |s: &str| s.to_string();
    let facts = facts(&parts);
    assert_eq!(facts.images, [(own("photo"), own("uf5"))]);
    assert_eq!(
        facts.destinations,
        ["DBF_name", "DBF_sku"].map(|d| (own(d), own(d)))
    );
    // No id twice.
    let all: String = parts
        .iter()
        .filter_map(|(_, b)| std::str::from_utf8(b).ok())
        .collect();
    let mut ids = each(&all, " Self=\"", "\"");
    let count = ids.len();
    ids.sort_unstable();
    ids.dedup();
    assert_eq!(ids.len(), count);
}

fn one(xml: &str, fields: &Fields) -> (String, Vec<String>, Vec<String>) {
    let parts = vec![("Stories/Story_u1.xml".to_string(), xml.as_bytes().to_vec())];
    let t = template(parts, fields, "data.csv");
    (text(&t.parts, "Stories/Story_u1.xml"), t.fields, t.skipped)
}

#[test]
fn a_value_becomes_its_placeholder_at_its_place() {
    let at = |offset, len, field: &str| ("Story/u1".to_string(), offset, len, field.to_string());
    let fields = Fields {
        texts: vec![at(0, 5, "a"), at(8, 2, "b"), at(90, 2, "c")],
        ..Fields::default()
    };
    let (xml, names, skipped) = one(
        "<Content>R&amp;D &#xE4;</Content><Br/><Content> &gt; B2.</Content>",
        &fields,
    );
    assert_eq!(names, ["b", "a"]);
    assert_eq!(skipped, ["c: no text at Story/u1@90 in the exported story"]);
    let place = |id: &str, field: &str| {
        format!(
            "<HyperlinkTextSource Self=\"{id}\" Name=\"Source\" Hidden=\"false\" \
             AppliedCharacterStyle=\"n\"><Content>&lt;&lt;{field}&gt;&gt;</Content>\
             </HyperlinkTextSource>"
        )
    };
    assert_eq!(
        xml,
        format!(
            "{}<Br/><Content> &gt; </Content>{}<Content>.</Content>",
            place("udm2", "a"),
            place("udm1", "b")
        )
    );
}

#[test]
fn a_text_variable_and_a_literal_field_become_placeholders_once() {
    let fields = Fields {
        variables: vec![("dTextVariablenpaged:v".into(), "name".into())],
        ..Fields::default()
    };
    let source = "<Content>SKU: &lt;&lt; sku &gt;&gt; / &lt;&lt;&gt;&gt;</Content>\
        <TextVariableInstance Self=\"u9\" Name=\"x\" ResultText=\"A\" \
        AssociatedTextVariable=\"dTextVariablenpaged:v\" />\
        <TextVariableInstance Self=\"u10\" AssociatedTextVariable=\"other\" />";
    let (xml, names, skipped) = one(source, &fields);
    assert_eq!(names, ["name", "sku"]);
    assert_eq!(skipped, Vec::<String>::new());
    assert!(xml.contains("AssociatedTextVariable=\"other\""), "{xml}");
    assert!(
        xml.contains("<Content> / &lt;&lt;&gt;&gt;</Content>"),
        "{xml}"
    );
    assert!(!xml.contains("ResultText"), "{xml}");
    // Written again, what is a placeholder stays one.
    let (again, names, _) = one(&xml, &Fields::default());
    assert_eq!(again, xml);
    assert_eq!(names, Vec::<String>::new());
}

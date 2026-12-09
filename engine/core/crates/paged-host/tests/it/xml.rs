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

//! Engine ADR 1358 — XML on the application host: a file merged into a
//! template's structure (its stories' text, a picture its `href` names),
//! appended, exported and read back, an element placed in a frame, XPath,
//! and a malformed file refused with its line and column; each import one
//! undo step.

use std::path::Path;

use paged_host::{App, AppOptions, ConsoleSink, Mount, NoticeSink};
use paged_host_api::{
    DocHandle, DocumentHost, ExportRequest, HostErrorKind, OpenOptions, VPath, XmlExportOptions,
    XmlImportMode, XmlImportOptions, XmlSource,
};
use paged_script::ScriptBudget;

const PICTURE: &[u8] = include_bytes!("../../../../corpus/ids-scripts/place-fit/input/pattern.png");

const DATA: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<!-- a comment, not kept -->
<Root>
  <Headline>Autumn Sale</Headline>
  <Photo href="pattern.png"/>
  <Letter>Dear <Name>Grace</Name>, now only <Price>5.00</Price>!</Letter>
  <Extra a="1">more</Extra>
</Root>
"#;

fn p(s: &str) -> VPath {
    VPath::parse(s).unwrap()
}

/// A host whose sandbox is `/in` (the tagged template, the data, the
/// picture) and `/out`, with the template open as its author.
fn host(dir: &Path) -> (App, DocHandle) {
    let input = dir.join("in");
    let output = dir.join("out");
    std::fs::create_dir_all(&input).unwrap();
    std::fs::create_dir_all(&output).unwrap();
    std::fs::write(
        input.join("t.idml"),
        paged_gen::fixtures::tagged_template_idml(),
    )
    .unwrap();
    std::fs::write(input.join("data.xml"), DATA).unwrap();
    std::fs::write(input.join("pattern.png"), PICTURE).unwrap();
    let mut app = App::new(AppOptions {
        mounts: vec![
            Mount {
                at: p("/in"),
                dir: input,
                writable: false,
            },
            Mount {
                at: p("/out"),
                dir: output,
                writable: true,
            },
        ],
        assets: OpenOptions::default(),
        notices: NoticeSink::Keep,
        console: ConsoleSink::Keep,
        profiles: Vec::new(),
    });
    let doc = app.open(&p("/in/t.idml"), &OpenOptions::default()).unwrap();
    author(&mut app, doc);
    (app, doc)
}

fn author(app: &mut App, doc: DocHandle) {
    app.session(doc)
        .unwrap()
        .model_mut()
        .unwrap()
        .set_session_policy(paged_template::SessionPolicy {
            role: paged_template::Role::Author,
            overrides: vec![],
        });
}

fn story(app: &mut App, doc: DocHandle, id: &str) -> String {
    let model = app.session(doc).unwrap().model().unwrap();
    let s = &model
        .scene()
        .stories
        .iter()
        .find(|s| s.self_id == id)
        .unwrap()
        .story;
    paged_canvas::xml_view::StoryText::of(s).joined()
}

#[test]
fn a_file_merges_into_the_template_and_exports_back() {
    let dir = tempfile::tempdir().unwrap();
    let (mut app, doc) = host(dir.path());
    let report = app
        .import_xml(
            doc,
            &XmlSource::Path(p("/in/data.xml")),
            &XmlImportOptions::default(),
        )
        .unwrap();
    assert_eq!(report["elements"], 1, "{report}");
    assert_eq!(report["pictures"], 1, "{report}");
    assert_eq!(story(&mut app, doc, "sHead"), "Autumn Sale");
    assert_eq!(story(&mut app, doc, "sBody"), "Dear Grace, now only 5.00!");

    let out = app
        .export(
            doc,
            &ExportRequest::Xml {
                options: XmlExportOptions::default(),
                to: p("/out/a.xml"),
            },
        )
        .unwrap();
    assert_eq!(out.files, [p("/out/a.xml")]);
    let xml = std::fs::read_to_string(dir.path().join("out/a.xml")).unwrap();
    assert!(
        xml.starts_with("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n<Root>")
    );
    assert!(
        xml.contains(r#"<Name label="First name">Grace</Name>"#),
        "the matched element keeps its attributes: {xml}"
    );
    assert!(xml.contains("<Extra a=\"1\">more</Extra>"), "{xml}");
    assert!(
        xml.contains("href=\"file:///"),
        "the placed picture's link: {xml}"
    );
    assert!(xml.contains("pattern.png\""), "{xml}");
    assert!(!xml.contains("comment"), "{xml}");

    // One undo takes the whole import back: the text, the structure and the
    // picture.
    app.session(doc).unwrap().model_mut().unwrap().undo();
    assert_eq!(story(&mut app, doc, "sHead"), "Summer Sale");
    assert_eq!(
        story(&mut app, doc, "sBody"),
        "Dear Ada, your price is 9.99 today."
    );
    let hits = app.evaluate_xpath(doc, "//Extra", None).unwrap();
    assert!(hits.is_empty(), "{hits:?}");
}

#[test]
fn a_file_appends_under_an_element_of_placed_text() {
    let dir = tempfile::tempdir().unwrap();
    let (mut app, doc) = host(dir.path());
    app.import_xml(
        doc,
        &XmlSource::Text("<Note>PS: thanks</Note>".into()),
        &XmlImportOptions {
            mode: XmlImportMode::Append,
            under: Some("di2i5".into()),
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(
        story(&mut app, doc, "sBody"),
        "Dear Ada, your price is 9.99 today.PS: thanks"
    );
    let hits = app.evaluate_xpath(doc, "//Letter/Note", None).unwrap();
    assert_eq!(hits.len(), 1);
}

#[test]
fn a_malformed_file_and_an_href_outside_the_sandbox_are_refused() {
    let dir = tempfile::tempdir().unwrap();
    let (mut app, doc) = host(dir.path());
    let err = app
        .import_xml(
            doc,
            &XmlSource::Text("<Root>\n  <Headline>x</Root>".into()),
            &XmlImportOptions::default(),
        )
        .unwrap_err();
    assert_eq!(err.kind, HostErrorKind::Invalid);
    assert!(err.message.contains("line 2, column"), "{}", err.message);
    let err = app
        .import_xml(
            doc,
            &XmlSource::Text("<Root><Photo href=\"file:///etc/hosts\"/></Root>".into()),
            &XmlImportOptions::default(),
        )
        .unwrap_err();
    assert_eq!(err.kind, HostErrorKind::Denied, "{}", err.message);
    // Nothing was written.
    assert_eq!(story(&mut app, doc, "sHead"), "Summer Sale");
}

#[test]
fn scripts_import_place_query_and_export() {
    let dir = tempfile::tempdir().unwrap();
    let (mut app, doc) = host(dir.path());
    app.activate(Some(doc));
    let result = app.run_script(
        r#"const d = paged.activeDocument();
           paged.untagItem('tfHead');
           d.importXml('<item><name>Chair</name> <price>12</price></item>', { mode: 'append' });
           const item = d.xmlRoot.xmlElements.itemByName('item');
           console.log(item.text, item.xmlElements.length);
           item.place('textFrame:tfHead');
           console.log(JSON.stringify(item.placed.kind));
           console.log(d.evaluateXPath("//item[name='Chair']/price/text()").join());
           console.log(d.evaluateXPath("//Name/@label").join());
           try { d.evaluateXPath('count(//item)') } catch (e) { console.log(e.code) }
           try { d.importXml('<a><b></a>') } catch (e) { console.log(e.code) }
           const out = d.export('/out/doc.xml', { from: item.id });
           console.log(out.files[0]);"#,
        ScriptBudget {
            wall_clock_ms: None,
            ..ScriptBudget::default()
        },
    );
    assert_eq!(result.error, None, "{:?}", result.output);
    assert_eq!(
        result.output,
        [
            "[log] Chair 12 2",
            "[log] \"story\"",
            "[log] 12",
            "[log] First name",
            "[log] invalid",
            "[log] invalid",
            "[log] /out/doc.xml"
        ]
    );
    assert_eq!(story(&mut app, doc, "sHead"), "Chair 12");
    let xml = std::fs::read_to_string(dir.path().join("out/doc.xml")).unwrap();
    assert!(
        xml.ends_with("?>\n<item><name>Chair</name> <price>12</price></item>\n"),
        "{xml}"
    );
}

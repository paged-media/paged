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

//! The PDF's text layer reads as the source does: a ligature's glyph
//! maps to every letter it stands for (its `/ToUnicode` entry, or an
//! `/ActualText` span), and text on a path has a text layer at all. The
//! test exports a frame and a path whose words ligate, reads the text
//! back out of the written content stream and fonts, and compares it
//! with what was typed.

use std::collections::HashMap;
use std::io::Write;

use paged_export_pdf::{export_pdf, ExportInkSettings, ExportInput, ExportOptions, ExportProfiles};
use paged_renderer::pipeline::{self, FontTable, PipelineOptions};
use paged_renderer::BytesResolver;
use zip::{write::SimpleFileOptions, CompressionMethod, ZipWriter};

const FRAME_TEXT: &str = "office waffle fine";
const PATH_TEXT: &str = "fluffy file";

fn story(id: &str, text: &str) -> (String, String) {
    (
        format!("Stories/Story_{id}.xml"),
        format!(
            r#"<?xml version="1.0" encoding="UTF-8"?>
<idPkg:Story xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging" DOMVersion="20.0"><Story Self="{id}"><ParagraphStyleRange><CharacterStyleRange AppliedFont="Open Sans" FontStyle="Regular" PointSize="24" FillColor="Color/Black"><Content>{text}</Content></CharacterStyleRange></ParagraphStyleRange></Story></idPkg:Story>"#
        ),
    )
}

/// The words of the second document: a dropped "fl" before "uffy", a
/// ruby over its base, a footnote's text.
const CAP_WORD: &str = "fluffy";
const RUBY_BASE: &str = "base";
const RUBY_TEXT: &str = "office";
const NOTE_TEXT: &str = "affine waffle";

/// A story whose first paragraph drops its first two characters, whose
/// second (set by the Japanese composer, which sets ruby) carries a ruby,
/// and whose third holds a footnote.
fn rich_story() -> (String, String) {
    const RUN: &str =
        r#"AppliedFont="Open Sans" FontStyle="Regular" PointSize="24" FillColor="Color/Black""#;
    (
        "Stories/Story_s1.xml".to_string(),
        format!(
            r#"<?xml version="1.0" encoding="UTF-8"?>
<idPkg:Story xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging" DOMVersion="20.0"><Story Self="s1"><ParagraphStyleRange DropCapCharacters="2" DropCapLines="2"><CharacterStyleRange {RUN}><Content>{CAP_WORD} end</Content><Br/></CharacterStyleRange></ParagraphStyleRange><ParagraphStyleRange Composer="HL Composer J"><CharacterStyleRange {RUN} RubyFlag="1" RubyType="GroupRuby" RubyString="{RUBY_TEXT}"><Content>{RUBY_BASE}</Content><Br/></CharacterStyleRange></ParagraphStyleRange><ParagraphStyleRange><CharacterStyleRange {RUN}><Content>note</Content><Footnote><ParagraphStyleRange><CharacterStyleRange {RUN}><Content>{NOTE_TEXT}</Content></CharacterStyleRange></ParagraphStyleRange></Footnote></CharacterStyleRange></ParagraphStyleRange></Story></idPkg:Story>"#
        ),
    )
}

/// One page: a text frame holding `FRAME_TEXT` and a straight open path
/// carrying `PATH_TEXT`.
fn package() -> Vec<u8> {
    package_of(story("s1", FRAME_TEXT))
}

/// The page of [`package`] with `frame_story` in its text frame.
fn package_of(frame_story: (String, String)) -> Vec<u8> {
    package_with(frame_story, story("s2", PATH_TEXT))
}

fn package_with(frame_story: (String, String), path_story: (String, String)) -> Vec<u8> {
    let mut zip = ZipWriter::new(std::io::Cursor::new(Vec::new()));
    let stored = SimpleFileOptions::default().compression_method(CompressionMethod::Stored);
    let deflated = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
    zip.start_file("mimetype", stored).unwrap();
    zip.write_all(b"application/vnd.adobe.indesign-idml-package")
        .unwrap();
    let files = vec![
        (
            "designmap.xml".to_string(),
            r#"<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging" DOMVersion="20.0">
  <idPkg:Graphic src="Resources/Graphic.xml"/>
  <idPkg:Spread src="Spreads/Spread_sp1.xml"/>
  <idPkg:Story src="Stories/Story_s1.xml"/>
  <idPkg:Story src="Stories/Story_s2.xml"/>
</Document>"#
                .to_string(),
        ),
        (
            "Resources/Graphic.xml".to_string(),
            r#"<?xml version="1.0" encoding="UTF-8"?>
<idPkg:Graphic xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging">
  <Color Self="Color/Black" Name="Black" Model="Process" Space="CMYK" ColorValue="0 0 0 100"/>
</idPkg:Graphic>"#
                .to_string(),
        ),
        (
            "Spreads/Spread_sp1.xml".to_string(),
            r#"<?xml version="1.0" encoding="UTF-8"?>
<idPkg:Spread xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging" DOMVersion="20.0">
  <Spread Self="sp1">
    <Page Self="p1" GeometricBounds="0 0 400 600"/>
    <TextFrame Self="tf1" ParentStory="s1" GeometricBounds="40 40 280 560"/>
    <Polygon Self="pg1" ItemTransform="1 0 0 1 0 0" StrokeWeight="0">
      <Properties>
        <PathGeometry>
          <GeometryPathType PathOpen="true">
            <PathPointArray>
              <PathPointType Anchor="40 300" LeftDirection="40 300" RightDirection="40 300"/>
              <PathPointType Anchor="560 300" LeftDirection="560 300" RightDirection="560 300"/>
            </PathPointArray>
          </GeometryPathType>
        </PathGeometry>
      </Properties>
      <TextPath Self="tp1" ParentStory="s2"/>
    </Polygon>
  </Spread>
</idPkg:Spread>"#
                .to_string(),
        ),
        frame_story,
        path_story,
    ];
    for (name, body) in files {
        zip.start_file(name, deflated).unwrap();
        zip.write_all(body.as_bytes()).unwrap();
    }
    zip.finish().unwrap().into_inner()
}

fn export() -> Vec<u8> {
    export_of(&package())
}

fn corpus_font(name: &str) -> Vec<u8> {
    let path = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../corpus/fonts")
        .join(name);
    std::fs::read(&path).unwrap_or_else(|e| panic!("corpus/fonts/{name}: {e}"))
}

fn export_of(package: &[u8]) -> Vec<u8> {
    export_with_fonts(package, &[("Open Sans", corpus_font("OpenSans.ttf"))])
}

type Built = (
    paged_scene::Document,
    FontTable,
    paged_renderer::BuiltDocument,
);

/// `package` laid out with each `(family, bytes)` registered as that
/// family's font.
fn build_with_fonts(package: &[u8], families: &[(&str, Vec<u8>)]) -> Built {
    let mut assets = BytesResolver::new();
    for (family, bytes) in families {
        assets.add_font(family, None, bytes.clone());
    }
    let opts = PipelineOptions {
        assets: Some(&assets),
        collect_glyph_runs: true,
        ..PipelineOptions::default()
    };
    let document = idml_import::import_idml_doc(package).expect("import");
    let fonts = FontTable::build(&document, &opts);
    let doc = {
        let o = PipelineOptions {
            pre_built_font_table: Some(&fonts),
            ..opts
        };
        pipeline::build_document(&document, &o).expect("build document")
    };
    (document, fonts, doc)
}

/// [`build_with_fonts`], exported.
fn export_with_fonts(package: &[u8], families: &[(&str, Vec<u8>)]) -> Vec<u8> {
    let (document, fonts, doc) = build_with_fonts(package, families);
    let cmm = paged_color::IccCmm::new(None, paged_color::DisplaySetup::default());
    export_pdf(ExportInput {
        doc: &doc,
        palette: &document.palette,
        fonts: Some(&fonts),
        cmm: &cmm,
        profiles: ExportProfiles::default(),
        inks: ExportInkSettings::default(),
        options: ExportOptions::default(),
        doc_bleed: [0.0; 4],
        doc_slug: [0.0; 4],
    })
    .expect("export")
    .bytes
}

/// A `/ToUnicode` CMap's `bfchar` entries: code to text.
fn to_unicode(cmap: &str) -> HashMap<u16, String> {
    let mut map = HashMap::new();
    let mut inside = false;
    for line in cmap.lines() {
        let line = line.trim();
        if line.ends_with("beginbfchar") {
            inside = true;
        } else if line == "endbfchar" {
            inside = false;
        } else if inside {
            let mut parts = line.split(['<', '>']).filter(|p| !p.trim().is_empty());
            let code = u16::from_str_radix(parts.next().expect("code"), 16).expect("hex code");
            let hex = parts.next().expect("text");
            let units: Vec<u16> = (0..hex.len() / 4)
                .map(|i| u16::from_str_radix(&hex[i * 4..i * 4 + 4], 16).expect("hex unit"))
                .collect();
            map.insert(code, String::from_utf16(&units).expect("UTF-16"));
        }
    }
    map
}

/// A PDF text string (UTF-16BE with a byte-order mark, or PDFDocEncoding
/// for plain ASCII) as text.
fn text_string(bytes: &[u8]) -> String {
    match bytes.strip_prefix(&[0xFE, 0xFF]) {
        Some(utf16) => {
            let units: Vec<u16> = utf16
                .as_chunks::<2>()
                .0
                .iter()
                .map(|b| u16::from_be_bytes(*b))
                .collect();
            String::from_utf16(&units).expect("UTF-16")
        }
        None => String::from_utf8_lossy(bytes).into_owned(),
    }
}

/// What the page's text layer says, one string per text object, as a
/// PDF reader extracts it: every shown code through its font's
/// `/ToUnicode`, or the `/ActualText` of the span around it. Also the
/// multi-character `/ToUnicode` entries met on the way.
fn extract(pdf: &[u8]) -> (Vec<String>, Vec<String>) {
    let doc = lopdf::Document::load_mem(pdf).expect("re-parse");
    let (_, page_id) = doc.get_pages().into_iter().next().expect("a page");
    let page = doc.get_dictionary(page_id).expect("page dict");
    let resources = doc
        .dereference(page.get(b"Resources").expect("Resources"))
        .expect("deref Resources")
        .1
        .as_dict()
        .expect("dict");
    let font_dict = resources
        .get(b"Font")
        .and_then(|f| doc.dereference(f))
        .expect("fonts")
        .1
        .as_dict()
        .expect("font dict");
    let mut fonts: HashMap<Vec<u8>, HashMap<u16, String>> = HashMap::new();
    let mut ligatures = Vec::new();
    for (name, font) in font_dict.iter() {
        let font = doc
            .dereference(font)
            .expect("font")
            .1
            .as_dict()
            .expect("dict");
        let cmap = doc
            .dereference(font.get(b"ToUnicode").expect("every font has a ToUnicode"))
            .expect("cmap")
            .1
            .as_stream()
            .expect("stream");
        let map = to_unicode(&String::from_utf8_lossy(&cmap.content));
        ligatures.extend(map.values().filter(|t| t.chars().count() > 1).cloned());
        fonts.insert(name.clone(), map);
    }
    ligatures.sort();

    let content =
        lopdf::content::Content::decode(&doc.get_page_content(page_id)).expect("operators");
    let mut objects = Vec::new();
    let mut current = String::new();
    let mut font: Option<&HashMap<u16, String>> = None;
    // The ActualText of the open marked-content sequences, innermost last.
    let mut spans: Vec<Option<String>> = Vec::new();
    for op in &content.operations {
        match op.operator.as_str() {
            "BT" => current.clear(),
            "ET" => objects.push(std::mem::take(&mut current)),
            "Tf" => font = fonts.get(op.operands[0].as_name().expect("font name")),
            "BDC" => {
                let actual = op
                    .operands
                    .get(1)
                    .and_then(|p| p.as_dict().ok())
                    .and_then(|d| {
                        d.get(b"ActualText")
                            .and_then(|t| t.as_str())
                            .ok()
                            .map(text_string)
                    });
                if let Some(text) = &actual {
                    current.push_str(text);
                }
                spans.push(actual);
            }
            "BMC" => spans.push(None),
            "EMC" => {
                spans.pop();
            }
            "Tj" => {
                // Inside an ActualText span the span's text stands for
                // whatever is shown.
                if spans.iter().any(Option::is_some) {
                    continue;
                }
                let codes = op.operands[0].as_str().expect("shown string");
                for code in codes.as_chunks::<2>().0 {
                    let code = u16::from_be_bytes(*code);
                    let text = font
                        .and_then(|f| f.get(&code))
                        .unwrap_or_else(|| panic!("code {code:#06x} has no ToUnicode entry"));
                    current.push_str(text);
                }
            }
            _ => {}
        }
    }
    (objects, ligatures)
}

fn letters(text: &str) -> String {
    text.chars().filter(|c| !c.is_whitespace()).collect()
}

#[test]
fn ligatures_and_text_on_a_path_extract_as_typed() {
    let pdf = export();
    let (objects, ligatures) = extract(&pdf);
    // The words ligate, or the test proves nothing about ligatures.
    assert!(
        !ligatures.is_empty(),
        "the font set no ligature; text objects: {objects:?}"
    );
    for lig in &ligatures {
        assert!(
            ["ff", "fi", "fl", "ffi", "ffl"].contains(&lig.as_str()),
            "a multi-character mapping that is no ligature of the text: {lig:?}"
        );
    }
    // A space draws nothing and has no glyph in the layer; the letters
    // are what a search finds.
    let got = letters(&objects.concat());
    let (frame, path) = (letters(FRAME_TEXT), letters(PATH_TEXT));
    assert!(
        got == format!("{frame}{path}") || got == format!("{path}{frame}"),
        "{objects:?}, ligature mappings: {ligatures:?}"
    );
}

/// The same for the text set apart from its line: a drop cap, a ruby and
/// a footnote each keep every letter, a ligature's included. The note's
/// number (in the text and before the note) is the only text not typed.
#[test]
fn a_drop_cap_a_ruby_and_a_footnote_extract_as_typed() {
    let pdf = export_of(&package_of(rich_story()));
    let (objects, ligatures) = extract(&pdf);
    let mut got: Vec<char> = objects
        .iter()
        .flat_map(|o| o.chars())
        .filter(|c| c.is_alphabetic())
        .collect();
    got.sort_unstable();
    let mut want: Vec<char> = [
        CAP_WORD, RUBY_BASE, RUBY_TEXT, "end", "note", NOTE_TEXT, PATH_TEXT,
    ]
    .iter()
    .flat_map(|w| w.chars())
    .filter(|c| c.is_alphabetic())
    .collect();
    want.sort_unstable();
    assert_eq!(
        got.iter().collect::<String>(),
        want.iter().collect::<String>(),
        "every letter once; text objects: {objects:?}; ligatures: {ligatures:?}"
    );
    // Each part is found whole: its letters stand together in one object.
    let joined: Vec<String> = objects.iter().map(|o| letters(o)).collect();
    for part in ["fl", "uffy", RUBY_TEXT, "affine", "waffle"] {
        assert!(
            joined.iter().any(|o| o.contains(part)),
            "{part:?} is not in the text layer: {objects:?}"
        );
    }
    // The dropped "fl" and the note's "ffi" ligate in this face, so the
    // test covers what it names.
    assert!(
        ligatures.iter().any(|l| l == "fl") && ligatures.iter().any(|l| l == "ffi"),
        "ligature mappings: {ligatures:?}; text objects: {objects:?}"
    );
}

/// Runs in three faces of ONE font collection: Roboto, Roboto Bold and
/// Open Sans.
fn collection_story() -> (String, String) {
    let run = |font: &str, style: &str, text: &str| {
        format!(
            r#"<CharacterStyleRange AppliedFont="{font}" FontStyle="{style}" PointSize="24" FillColor="Color/Black"><Content>{text}</Content></CharacterStyleRange>"#
        )
    };
    (
        "Stories/Story_s1.xml".to_string(),
        format!(
            r#"<?xml version="1.0" encoding="UTF-8"?>
<idPkg:Story xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging" DOMVersion="20.0"><Story Self="s1"><ParagraphStyleRange>{}{}{}</ParagraphStyleRange></Story></idPkg:Story>"#,
            run("Roboto", "Regular", "plain "),
            run("Roboto", "Bold", "heavy "),
            run("Open Sans", "Regular", "other"),
        ),
    )
}

/// Every font program the file embeds, as what it draws: per glyph its
/// advance and its outline's bounding box, the programs sorted. A
/// subset's name is made up, so the outlines are what tells faces apart.
fn embedded_fonts(pdf: &[u8]) -> Vec<Vec<(u16, Option<[i16; 4]>)>> {
    struct Sink;
    impl ttf_parser::OutlineBuilder for Sink {
        fn move_to(&mut self, _: f32, _: f32) {}
        fn line_to(&mut self, _: f32, _: f32) {}
        fn quad_to(&mut self, _: f32, _: f32, _: f32, _: f32) {}
        fn curve_to(&mut self, _: f32, _: f32, _: f32, _: f32, _: f32, _: f32) {}
        fn close(&mut self) {}
    }
    let doc = lopdf::Document::load_mem(pdf).expect("re-parse");
    let mut fonts: Vec<Vec<(u16, Option<[i16; 4]>)>> = doc
        .objects
        .values()
        .filter_map(|o| o.as_dict().ok())
        .filter_map(|d| d.get(b"FontFile2").ok())
        .map(|file| {
            let program = doc
                .dereference(file)
                .expect("font file")
                .1
                .as_stream()
                .expect("stream")
                .decompressed_content()
                .expect("inflate");
            let face = ttf_parser::Face::parse(&program, 0).expect("an embedded TrueType");
            (0..face.number_of_glyphs())
                .map(ttf_parser::GlyphId)
                .map(|g| {
                    (
                        face.glyph_hor_advance(g).unwrap_or(0),
                        face.outline_glyph(g, &mut Sink)
                            .map(|r| [r.x_min, r.y_min, r.x_max, r.y_max]),
                    )
                })
                // The glyphs a subset leaves empty say nothing.
                .filter(|(_, bbox)| bbox.is_some())
                .collect()
        })
        .collect();
    fonts.sort();
    fonts.dedup();
    fonts
}

/// A font collection's later faces are reached: a run in the family and
/// style of face 1 or 2 is set, and embedded, in that face. No
/// licence-clear `.ttc` ships in `corpus/fonts`, so the collection is
/// built here from three of its fonts, and the export through it is
/// compared with the export through the three fonts themselves.
#[test]
fn every_face_of_a_font_collection_is_set_and_embedded() {
    let parts = [
        corpus_font("Roboto-Regular.ttf"),
        corpus_font("Roboto-Bold.ttf"),
        corpus_font("OpenSans.ttf"),
    ];
    let ttc = paged_renderer::font_collection::build_collection(&[&parts[0], &parts[1], &parts[2]])
        .expect("a collection");
    // The host registers the one file for both families.
    let pdf = export_with_fonts(
        &package_of(collection_story()),
        &[("Roboto", ttc.clone()), ("Open Sans", ttc)],
    );
    // The text reads back through each face's own mapping.
    let (objects, _) = extract(&pdf);
    let got: String = objects.iter().map(|o| letters(o)).collect();
    for word in ["plain", "heavy", "other"] {
        assert!(got.contains(word), "{word:?} in {objects:?}");
    }

    // The three fonts registered one by one draw the same glyphs.
    let singles = export_with_fonts(
        &package_of(collection_story()),
        &[
            ("Roboto", parts[0].clone()),
            ("Roboto Bold", parts[1].clone()),
            ("Open Sans", parts[2].clone()),
        ],
    );
    let (from_collection, from_singles) = (embedded_fonts(&pdf), embedded_fonts(&singles));
    assert!(
        from_collection.len() >= 3,
        "{} fonts",
        from_collection.len()
    );
    assert_eq!(from_collection, from_singles);

    // And they are not what face 0 alone draws: with Roboto Regular
    // registered for everything, the embedded outlines are others.
    let face0 = export_with_fonts(
        &package_of(collection_story()),
        &[
            ("Roboto", parts[0].clone()),
            ("Open Sans", parts[0].clone()),
        ],
    );
    assert_ne!(from_collection, embedded_fonts(&face0));
}

/// Bold and light text of one variable font is text: each weight is
/// embedded as the instance it was set in, its widths that weight's own.
/// Every weight but the font's default was drawn as shapes.
#[test]
fn every_weight_of_a_variable_font_is_embedded() {
    let run = |style: &str, text: &str| {
        format!(
            r#"<CharacterStyleRange AppliedFont="Open Sans" FontStyle="{style}" PointSize="24" FillColor="Color/Black"><Content>{text}</Content></CharacterStyleRange>"#
        )
    };
    let paragraph = |attrs: &str, runs: &str| {
        format!("<ParagraphStyleRange {attrs}>{runs}</ParagraphStyleRange>")
    };
    let body = paragraph(
        "",
        &(run("Regular", "plain ") + &run("Bold", "bold ") + &run("Light", "light")),
    );
    let story = (
        "Stories/Story_s1.xml".to_string(),
        format!(
            r#"<?xml version="1.0" encoding="UTF-8"?>
<idPkg:Story xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging" DOMVersion="20.0"><Story Self="s1">{body}</Story></idPkg:Story>"#
        ),
    );
    let pdf = export_of(&package_of(story));
    let (objects, _) = extract(&pdf);
    assert!(
        letters(&objects.concat()).starts_with("plainboldlight"),
        "{objects:?}"
    );
    let doc = lopdf::Document::load_mem(&pdf).unwrap();
    // Per weight: the width of its widest glyph, in thousandths of an em.
    let mut widths: HashMap<String, f32> = HashMap::new();
    for object in doc.objects.values() {
        let Ok(font) = object.as_dict() else { continue };
        let Ok(run) = font.get(b"W").and_then(|w| w.as_array()) else {
            continue;
        };
        let name = String::from_utf8_lossy(font.get(b"BaseFont").unwrap().as_name().unwrap());
        let widest = (run[1].as_array().unwrap().iter())
            .map(|w| w.as_float().unwrap())
            .fold(0.0, f32::max);
        let name = name.split_once('+').expect("a subset tag").1.to_string();
        widths.insert(name, widest);
    }
    let of = |suffix: &str| {
        let found = widths.iter().find(|(name, _)| name.ends_with(suffix));
        *found
            .unwrap_or_else(|| panic!("no {suffix} in {widths:?}"))
            .1
    };
    assert_eq!(widths.len(), 3, "{widths:?}");
    assert!(of("_700wght") > of("_300wght"), "{widths:?}");
}

/// A drop cap and text on a path are drawn in the weight they are set in.
/// Both were shaped in it and drawn from the font's default outlines.
#[test]
fn a_drop_cap_and_text_on_a_path_are_drawn_in_their_weight() {
    let outlines = |style: &str| {
        let (name, body) = rich_story();
        let set =
            |xml: &str| xml.replace(r#"FontStyle="Regular""#, &format!(r#"FontStyle="{style}""#));
        let package = package_with((name, set(&body)), {
            let (name, body) = story("s2", PATH_TEXT);
            (name, set(&body))
        });
        let (_, _, doc) = build_with_fonts(&package, &[("Open Sans", corpus_font("OpenSans.ttf"))]);
        let list = &doc.pages[0].list;
        let runs = list.glyph_runs.as_ref().expect("the glyph runs");
        (runs.entries.iter())
            // The numbers of the note are set apart; the letters are asked.
            .filter(|e| e.unicode.is_some_and(char::is_alphabetic))
            .map(|e| match &list.commands[e.command_index as usize] {
                paged_compose::DisplayCommand::FillPath { path_id, .. } => {
                    (e.unicode, list.paths.get(*path_id).cloned())
                }
                other => panic!("a glyph is a fill: {other:?}"),
            })
            .collect::<Vec<_>>()
    };
    let (regular, bold) = (outlines("Regular"), outlines("Bold"));
    assert_eq!(regular.len(), bold.len());
    let same: String = (regular.iter().zip(&bold))
        .filter(|(r, b)| r.1 == b.1)
        .filter_map(|(r, _)| r.0)
        .collect();
    assert_eq!(same, "", "drawn in the regular weight");
}

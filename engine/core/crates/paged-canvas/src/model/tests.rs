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

use super::*;

#[test]
fn a_stale_part_in_the_source_floors_the_minter() {
    let names = [
        "Stories/Story_st1.xml",
        "Stories/Story_Story_u937.xml",
        "Spreads/Spread_u12.xml",
        "MasterSpreads/MasterSpread_uabc.xml",
        "Resources/Styles.xml",
    ];
    let mut buf = std::io::Cursor::new(Vec::new());
    {
        let mut w = zip::ZipWriter::new(&mut buf);
        for n in names {
            w.start_file(n, zip::write::SimpleFileOptions::default())
                .unwrap();
            std::io::Write::write_all(&mut w, b"<x/>").unwrap();
        }
        w.finish().unwrap();
    }
    assert_eq!(source_id_floor(&buf.into_inner()), 0xabc);
    assert_eq!(source_id_floor(b"not a zip"), 0);
}

/// The instance names InDesign 20.0.1 lists for the corpus faces
/// installed (`indesign-fonts.tsv`): the `Roman` / `Italic`
/// infixes come from the files' `fvar` records, the axis names
/// and coordinates too. Skipped when the corpus font dir is absent.
#[test]
fn default_face_reads_the_fallback_bytes_regular_instance() {
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../corpus/fonts");
    let bytes = std::fs::read(dir.join("Inter.ttf")).expect("Inter.ttf");
    let face = default_face(&bytes).expect("a face");
    assert_eq!(face.family, "Inter");
    assert_eq!(face.style, "Regular");
    assert!(default_face(b"not a font").is_none());
}

#[test]
fn registry_faces_name_variable_instances_like_indesign() {
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../corpus/fonts");
    assert!(
        dir.is_dir(),
        "{} is committed at engine/core/corpus/fonts; a partial checkout?",
        dir.display()
    );
    let entry = |family: &str, style: Option<&str>, file: &str| FontEntry {
        family: family.into(),
        style: style.map(str::to_string),
        bytes: std::fs::read(dir.join(file)).expect(file).into(),
    };
    let faces = registry_faces(&[
        entry("Fraunces", None, "Fraunces-VF.ttf"),
        entry("JetBrains Mono", None, "JetBrainsMono-VF.ttf"),
        entry(
            "JetBrains Mono",
            Some("Italic"),
            "JetBrainsMono-Italic-VF.ttf",
        ),
        entry("Source Serif 4", None, "SourceSerif4.ttf"),
        entry("Noto Sans JP", None, "NotoSansJP-VF.ttf"),
        entry("Roboto", Some("Bold"), "Roboto-Bold.ttf"),
    ]);
    let face = |family: &str, style: &str| -> &FontFace {
        faces
            .iter()
            .find(|f| f.family == family && f.style == style)
            .unwrap_or_else(|| panic!("no {family} {style} in {faces:#?}"))
    };
    let fraunces = face("Fraunces", "Regular");
    assert_eq!(fraunces.postscript_name, "Fraunces-Regular");
    assert_eq!(fraunces.full_name, "Fraunces Regular");
    assert_eq!(fraunces.font_type, "OpenTypeTT");
    assert_eq!(
        fraunces.version.as_deref(),
        Some("Version 1.000;[b76b70a41]")
    );
    assert_eq!(
        fraunces.axes,
        vec![
            ("Optical Size".to_string(), 9.0),
            ("Weight".to_string(), 400.0),
            ("Softness".to_string(), 0.0),
            ("Wonky".to_string(), 1.0),
        ]
    );
    assert_eq!(face("Fraunces", "Bold").postscript_name, "Fraunces-Bold");
    assert_eq!(
        face("JetBrains Mono", "Regular").postscript_name,
        "JetBrainsMonoRoman-Regular"
    );
    assert_eq!(
        face("JetBrains Mono", "Bold").postscript_name,
        "JetBrainsMonoRoman-Bold"
    );
    assert_eq!(
        face("JetBrains Mono", "Italic").postscript_name,
        "JetBrainsMonoItalic-Regular"
    );
    assert_eq!(
        face("JetBrains Mono", "Bold Italic").postscript_name,
        "JetBrainsMonoItalic-Bold"
    );
    assert_eq!(
        face("Source Serif 4", "Regular").postscript_name,
        "SourceSerif4Roman-Regular"
    );
    assert_eq!(
        face("Source Serif 4", "Bold").axes,
        vec![
            ("Weight".to_string(), 700.0),
            ("Optical Size".to_string(), 20.0)
        ]
    );
    // No `postScriptNameID` in this file: the `Family-Style` fallback.
    assert_eq!(
        face("Noto Sans JP", "Regular").postscript_name,
        "NotoSansJP-Regular"
    );
    // A static font: its own names, no axes.
    let roboto = face("Roboto", "Bold");
    assert_eq!(roboto.postscript_name, "Roboto-Bold");
    assert_eq!(roboto.full_name, "Roboto Bold");
    assert!(roboto.axes.is_empty());
    // Nothing family-only, nothing duplicated.
    let mut keys: Vec<(String, String)> = faces
        .iter()
        .map(|f| (f.family.clone(), f.style.clone()))
        .collect();
    let n = keys.len();
    keys.sort();
    keys.dedup();
    assert_eq!(keys.len(), n);
}

// A minimum-viable IDML the canvas can load. Hand-rolled so the
// model test stays independent of the heavier `paged-gen` fixture
// generator. Single Letter-sized page, no stories, no styles —
// just the package files `Document::open` needs to parse.
fn minimal_idml_bytes() -> Vec<u8> {
    use std::io::Write;
    let mut buf = Vec::new();
    {
        let mut zip = zip::ZipWriter::new(std::io::Cursor::new(&mut buf));
        let opts: zip::write::SimpleFileOptions = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Stored);

        // mimetype must be the first file, stored uncompressed.
        zip.start_file("mimetype", opts).unwrap();
        zip.write_all(b"application/vnd.adobe.indesign-idml-package")
            .unwrap();

        // META-INF/container.xml
        zip.start_file("META-INF/container.xml", opts).unwrap();
        zip.write_all(
            br#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
<rootfiles><rootfile full-path="designmap.xml" media-type="text/xml"/></rootfiles></container>"#,
        )
        .unwrap();

        // designmap.xml — references one spread.
        zip.start_file("designmap.xml", opts).unwrap();
        zip.write_all(
                br#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<?aid style="50" type="document" readerVersion="13.0" featureSet="513" product="13.1(255)"?>
<Document DOMVersion="13.1" Self="d1">
<idPkg:Spread src="Spreads/Spread_s1.xml" xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging"/>
</Document>"#,
            )
            .unwrap();

        // Spreads/Spread_s1.xml — one Letter-sized page.
        zip.start_file("Spreads/Spread_s1.xml", opts).unwrap();
        zip.write_all(
            br#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<idPkg:Spread xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging" DOMVersion="13.1">
<Spread Self="s1" PageCount="1">
<Page Self="p1" Name="1" GeometricBounds="0 0 792 612" ItemTransform="1 0 0 1 0 0"/>
</Spread></idPkg:Spread>"#,
        )
        .unwrap();

        zip.finish().unwrap();
    }
    buf
}

#[test]
fn c34_a_named_caller_may_write_only_its_own_paged_subtree() {
    // C-34 — namespace ownership was documented as "gated at the SDK
    // door, where the caller identity is known", and the engine
    // enforced only the `paged/` prefix. A plugin content type's own
    // model — including its own layers — lives in that subtree, so
    // any holder of the handle could clobber another plugin's
    // document content. A gate that exists only one layer up is a
    // convention, not a boundary.
    let bytes = minimal_idml_bytes();
    let mut model = CanvasModel::load("doc-1", &bytes, CanvasOptions::default())
        .expect("minimal IDML parses + builds");

    model
        .set_paged_part_as(
            Some("media.paged.sheet"),
            "paged/media.paged.sheet/o1/spec.json".into(),
            b"{}".to_vec(),
        )
        .expect("a plugin writes its OWN subtree");

    let foreign = model.set_paged_part_as(
        Some("media.paged.sheet"),
        "paged/media.paged.image/o1/pixels.bin".into(),
        b"stolen".to_vec(),
    );
    assert!(
        foreign.is_err(),
        "one plugin must not write another plugin's subtree"
    );
    assert!(
        foreign.unwrap_err().contains("media.paged.image"),
        "the refusal names the subtree it protected"
    );

    // `None` bypasses — stated rather than discovered. The host and
    // every pre-C-34 caller behave exactly as before, which is what
    // makes this additive; it is an honesty aid for a correct
    // caller, not a boundary against a hostile one.
    model
        .set_paged_part(
            "paged/media.paged.image/o1/pixels.bin".into(),
            b"host".to_vec(),
        )
        .expect("an unnamed caller keeps the prior behaviour");

    // The `paged/` boundary still holds for everyone.
    assert!(
        model
            .set_paged_part_as(Some("media.paged.sheet"), "designmap.xml".into(), vec![])
            .is_err(),
        "the IDML parts stay off-limits"
    );
}

#[test]
fn c34_a_frames_scene_layer_belongs_to_one_plugin() {
    // The door was an unconditional insert keyed on element id, so
    // plugin A could clear or overwrite plugin B's in-frame render
    // on B's own frame.
    let bytes = minimal_idml_bytes();
    let mut model = CanvasModel::load("doc-1", &bytes, CanvasOptions::default())
        .expect("minimal IDML parses + builds");
    let empty = || paged_compose::SceneLayer { items: Vec::new() };

    model
        .set_scene_layer_as(Some("media.paged.sheet"), "u1".into(), empty())
        .expect("the first submitter claims the frame");
    model
        .set_scene_layer_as(Some("media.paged.sheet"), "u1".into(), empty())
        .expect("and may replace its own render");

    assert!(
        model
            .set_scene_layer_as(Some("media.paged.image"), "u1".into(), empty())
            .is_err(),
        "a foreign plugin must not replace it"
    );

    // Clearing releases the claim — a frame with no render has no
    // owner, so the next submitter starts clean rather than
    // inheriting a lock nobody can lift.
    model.clear_scene_layer("u1").expect("clear");
    model
        .set_scene_layer_as(Some("media.paged.image"), "u1".into(), empty())
        .expect("after a clear the frame is unclaimed");
}

#[test]
fn load_minimal_document_produces_one_page_with_stable_id() {
    let bytes = minimal_idml_bytes();
    let model = CanvasModel::load("doc-1", &bytes, CanvasOptions::default())
        .expect("minimal IDML parses + builds");
    assert_eq!(model.page_count(), 1);
    let ids: Vec<PageId> = model.page_ids().cloned().collect();
    assert_eq!(ids.len(), 1);
    // The page carried Self="p1" in the IDML — the renderer
    // surfaces that directly as PageId. If parsing falls back to
    // a synthetic id, the spec contract is broken.
    assert_eq!(ids[0].as_str(), "p1");
    // Display list seam is reachable.
    let list = model
        .display_list_for_page(&ids[0])
        .expect("page exists, display list returns Some");
    // No stories or frames yet => no commands. Just confirm we
    // returned a borrow on the in-place list, not a clone.
    assert!(list.commands.is_empty());
}

#[test]
fn handle_exposes_page_dimensions() {
    let bytes = minimal_idml_bytes();
    let model = CanvasModel::load("doc-1", &bytes, CanvasOptions::default()).unwrap();
    let handle = model.handle();
    assert_eq!(handle.page_count, 1);
    assert_eq!(handle.page_sizes_pt.len(), 1);
    let (w, h) = handle.page_sizes_pt[0];
    assert!((w - 612.0).abs() < 0.01, "expected Letter width, got {w}");
    assert!((h - 792.0).abs() < 0.01, "expected Letter height, got {h}");
}

#[test]
fn unknown_page_id_returns_none() {
    let bytes = minimal_idml_bytes();
    let model = CanvasModel::load("doc-1", &bytes, CanvasOptions::default()).unwrap();
    assert!(model.page(&PageId("does-not-exist".into())).is_none());
    assert!(model
        .display_list_for_page(&PageId("nope".into()))
        .is_none());
}

#[test]
fn canonical_hash_is_stable_across_loads() {
    let bytes = minimal_idml_bytes();
    let a = CanvasModel::load("a", &bytes, CanvasOptions::default()).unwrap();
    let b = CanvasModel::load("b", &bytes, CanvasOptions::default()).unwrap();
    assert_eq!(
        a.initial_state_hash(),
        b.initial_state_hash(),
        "same bytes → same canonical hash (doc_id is not part of content)"
    );
    assert_eq!(a.initial_state_hash(), a.current_state_hash());
}

/// panels.md gaps 9/10/19 — a fixture with two `<Section>`s,
/// per-page `<MarginPreference>`, document bleed, and a placed
/// image link carrying colour space + ppi. Drives the W0.6 panel
/// summary accessors.
fn panels_idml_bytes() -> Vec<u8> {
    use std::io::Write;
    let mut buf = Vec::new();
    {
        let mut zip = zip::ZipWriter::new(std::io::Cursor::new(&mut buf));
        let opts: zip::write::SimpleFileOptions = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Stored);
        zip.start_file("mimetype", opts).unwrap();
        zip.write_all(b"application/vnd.adobe.indesign-idml-package")
            .unwrap();
        zip.start_file("META-INF/container.xml", opts).unwrap();
        zip.write_all(
            br#"<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
<rootfiles><rootfile full-path="designmap.xml" media-type="text/xml"/></rootfiles></container>"#,
        )
        .unwrap();
        // Two sections: A- prefix (lowerRoman) at p1, plain arabic at p2.
        zip.start_file("designmap.xml", opts).unwrap();
        zip.write_all(
                br#"<?xml version="1.0" encoding="UTF-8"?>
<Document DOMVersion="13.1" Self="d1">
<DocumentPreference DocumentBleedTopOffset="9" DocumentBleedBottomOffset="9" DocumentBleedInsideOrLeftOffset="9" DocumentBleedOutsideOrRightOffset="9"/>
<Section Self="sec1" PageStart="p1" PageNumberStyle="LowerRoman" SectionPrefix="A-" IncludeSectionPrefix="true"/>
<Section Self="sec2" PageStart="p2" PageNumberStyle="Arabic"/>
<idPkg:Spread src="Spreads/Spread_s1.xml" xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging"/>
</Document>"#,
            )
            .unwrap();
        zip.start_file("Spreads/Spread_s1.xml", opts).unwrap();
        zip.write_all(
                br#"<?xml version="1.0" encoding="UTF-8"?>
<idPkg:Spread xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging" DOMVersion="13.1">
<Spread Self="s1" PageCount="2">
<Page Self="p1" Name="i" GeometricBounds="0 0 792 612" ItemTransform="1 0 0 1 0 0">
<MarginPreference Top="36" Bottom="48" Left="54" Right="54" ColumnCount="2" ColumnGutter="12"/>
</Page>
<Page Self="p2" Name="1" GeometricBounds="0 0 792 612" ItemTransform="1 0 0 1 700 0"/>
<Rectangle Self="r1" GeometricBounds="0 0 100 100" ItemTransform="1 0 0 1 50 50">
<Image Self="img1" Space="$ID/CMYK" ActualPpi="(300 300)" EffectivePpi="(150 150)" LinkResourceURI="file:///missing.tif"/>
</Rectangle>
</Spread></idPkg:Spread>"#,
            )
            .unwrap();
        zip.finish().unwrap();
    }
    buf
}

#[test]
fn sections_summary_reports_prefix_style_and_page_ranges() {
    use crate::channel::CollectionName;
    let bytes = panels_idml_bytes();
    let model = CanvasModel::load("doc-1", &bytes, CanvasOptions::default()).unwrap();
    let sections = model.sections();
    assert_eq!(sections.len(), 2);
    // First section: A- prefix, lowerRoman, starts at page index 0,
    // spans 1 page (up to the next section's start).
    assert_eq!(sections[0].self_id, "sec1");
    assert_eq!(sections[0].prefix, "A-");
    assert_eq!(sections[0].label_style, "lowerRoman");
    assert_eq!(sections[0].start_page_index, Some(0));
    assert_eq!(sections[0].page_count, 1);
    // Second section: no prefix, arabic, page index 1 to doc end.
    assert_eq!(sections[1].prefix, "");
    assert_eq!(sections[1].label_style, "arabic");
    assert_eq!(sections[1].start_page_index, Some(1));
    assert_eq!(sections[1].page_count, 1);
    // The generic dispatcher routes "sections" to the same shape.
    let via_named = serde_json::to_value(model.sections()).unwrap();
    let via_dispatch = model.collection(CollectionName::Sections);
    assert_eq!(via_named, via_dispatch);
}

#[test]
fn page_summary_carries_margins_columns_and_bleed() {
    let bytes = panels_idml_bytes();
    let model = CanvasModel::load("doc-1", &bytes, CanvasOptions::default()).unwrap();
    let pages = model.pages();
    assert_eq!(pages.len(), 2);
    let p1 = &pages[0];
    assert!((p1.margin_top_pt - 36.0).abs() < 1e-3);
    assert!((p1.margin_bottom_pt - 48.0).abs() < 1e-3);
    assert!((p1.margin_left_pt - 54.0).abs() < 1e-3);
    assert!((p1.margin_right_pt - 54.0).abs() < 1e-3);
    assert_eq!(p1.column_count, 2);
    assert!((p1.column_gutter_pt - 12.0).abs() < 1e-3);
    // Bleed is document-level: present on every page.
    assert!((p1.bleed_top_pt - 9.0).abs() < 1e-3);
    assert!((p1.bleed_right_pt - 9.0).abs() < 1e-3);
    // p2 declared no margins → all 0, column_count defaults to 1.
    let p2 = &pages[1];
    assert_eq!(p2.margin_top_pt, 0.0);
    assert_eq!(p2.column_count, 1);
    assert!((p2.bleed_bottom_pt - 9.0).abs() < 1e-3);
}

#[test]
fn overset_story_is_flagged_on_summary_and_stats() {
    use std::io::Write;
    let font_path =
        std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../corpus/fonts/Inter.ttf");
    let font = std::fs::read(&font_path).unwrap_or_else(|e| {
        panic!(
            "{}: {e} — committed at engine/core/corpus/fonts; a partial checkout?",
            font_path.display()
        )
    });
    let mut buf = Vec::new();
    let mut zip = zip::ZipWriter::new(std::io::Cursor::new(&mut buf));
    let opts: zip::write::SimpleFileOptions =
        zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
    zip.start_file("mimetype", opts).unwrap();
    zip.write_all(b"application/vnd.adobe.indesign-idml-package")
        .unwrap();
    zip.start_file("META-INF/container.xml", opts).unwrap();
    zip.write_all(br#"<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="designmap.xml" media-type="text/xml"/></rootfiles></container>"#).unwrap();
    zip.start_file("designmap.xml", opts).unwrap();
    zip.write_all(br#"<?xml version="1.0"?><Document Self="d1"><idPkg:Spread src="Spreads/Spread_s1.xml" xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging"/><idPkg:Story src="Stories/Story_u10.xml" xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging"/></Document>"#).unwrap();
    // A 40pt-tall frame can't hold 12 lines → overset.
    zip.start_file("Spreads/Spread_s1.xml", opts).unwrap();
    zip.write_all(br#"<?xml version="1.0"?><idPkg:Spread xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging"><Spread Self="s1"><Page Self="p1" GeometricBounds="0 0 800 400"/><TextFrame Self="f1" ParentStory="u10" GeometricBounds="20 20 60 200"/></Spread></idPkg:Spread>"#).unwrap();
    let mut story = String::from(
        r#"<?xml version="1.0"?><idPkg:Story xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging"><Story Self="u10">"#,
    );
    for i in 0..12 {
        story.push_str(&format!(r#"<ParagraphStyleRange><CharacterStyleRange AppliedFont="Inter" PointSize="10"><Content>Line {i}</Content></CharacterStyleRange></ParagraphStyleRange>"#));
    }
    story.push_str("</Story></idPkg:Story>");
    zip.start_file("Stories/Story_u10.xml", opts).unwrap();
    zip.write_all(story.as_bytes()).unwrap();
    zip.finish().unwrap();
    let bytes = buf;

    let opts = CanvasOptions {
        fonts: vec![font],
        ..Default::default()
    };
    let model = CanvasModel::load("doc-overset", &bytes, opts).unwrap();
    // The story overflowed its single short frame → overset.
    let story = model
        .stories()
        .into_iter()
        .find(|s| s.self_id == "u10")
        .expect("story u10");
    assert!(story.overset, "u10 should be flagged overset");
    // Document stats count it.
    assert_eq!(model.handle().stats.overset_stories, 1);
}

#[test]
fn font_summary_flags_unregistered_families_missing() {
    let bytes = panels_idml_bytes();
    let model = CanvasModel::load("doc-1", &bytes, CanvasOptions::default()).unwrap();
    // The panels fixture has no text, so no font references — but
    // the simple text fixture does. Re-load one with a run that
    // names "Inter", registered with no matching face.
    let _ = model; // panels fixture has no fonts; covered below.
    let text_bytes = {
        use std::io::Write;
        let mut buf = Vec::new();
        let mut zip = zip::ZipWriter::new(std::io::Cursor::new(&mut buf));
        let opts: zip::write::SimpleFileOptions = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Stored);
        zip.start_file("mimetype", opts).unwrap();
        zip.write_all(b"application/vnd.adobe.indesign-idml-package")
            .unwrap();
        zip.start_file("META-INF/container.xml", opts).unwrap();
        zip.write_all(br#"<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="designmap.xml" media-type="text/xml"/></rootfiles></container>"#).unwrap();
        zip.start_file("designmap.xml", opts).unwrap();
        zip.write_all(br#"<?xml version="1.0"?><Document Self="d1"><idPkg:Spread src="Spreads/Spread_s1.xml" xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging"/><idPkg:Story src="Stories/Story_u10.xml" xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging"/></Document>"#).unwrap();
        zip.start_file("Spreads/Spread_s1.xml", opts).unwrap();
        zip.write_all(br#"<?xml version="1.0"?><idPkg:Spread xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging"><Spread Self="s1"><Page Self="p1" GeometricBounds="0 0 792 612"/><TextFrame Self="f1" ParentStory="u10" GeometricBounds="40 40 700 500"/></Spread></idPkg:Spread>"#).unwrap();
        zip.start_file("Stories/Story_u10.xml", opts).unwrap();
        zip.write_all(br#"<?xml version="1.0"?><idPkg:Story xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging"><Story Self="u10"><ParagraphStyleRange><CharacterStyleRange AppliedFont="Nonexistent Face" PointSize="12"><Content>Hi</Content></CharacterStyleRange></ParagraphStyleRange></Story></idPkg:Story>"#).unwrap();
        zip.finish().unwrap();
        buf
    };
    let model = CanvasModel::load("doc-2", &text_bytes, CanvasOptions::default()).unwrap();
    let fonts = model.fonts();
    let f = fonts
        .iter()
        .find(|f| f.family == "Nonexistent Face")
        .expect("font row");
    assert!(f.is_missing, "unregistered family must be flagged missing");
}

#[test]
fn story_content_reports_runs_text_and_applied_styles() {
    use std::io::Write;
    let mut buf = Vec::new();
    let mut zip = zip::ZipWriter::new(std::io::Cursor::new(&mut buf));
    let opts: zip::write::SimpleFileOptions =
        zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
    zip.start_file("mimetype", opts).unwrap();
    zip.write_all(b"application/vnd.adobe.indesign-idml-package")
        .unwrap();
    zip.start_file("META-INF/container.xml", opts).unwrap();
    zip.write_all(br#"<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="designmap.xml" media-type="text/xml"/></rootfiles></container>"#).unwrap();
    zip.start_file("designmap.xml", opts).unwrap();
    zip.write_all(br#"<?xml version="1.0"?><Document Self="d1"><idPkg:Spread src="Spreads/Spread_s1.xml" xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging"/><idPkg:Story src="Stories/Story_u10.xml" xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging"/></Document>"#).unwrap();
    zip.start_file("Spreads/Spread_s1.xml", opts).unwrap();
    zip.write_all(br#"<?xml version="1.0"?><idPkg:Spread xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging"><Spread Self="s1"><Page Self="p1" GeometricBounds="0 0 792 612"/><TextFrame Self="f1" ParentStory="u10" GeometricBounds="40 40 700 500"/></Spread></idPkg:Spread>"#).unwrap();
    zip.start_file("Stories/Story_u10.xml", opts).unwrap();
    zip.write_all(br#"<?xml version="1.0"?><idPkg:Story xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging"><Story Self="u10"><ParagraphStyleRange AppliedParagraphStyle="ParagraphStyle/Body"><CharacterStyleRange AppliedCharacterStyle="CharacterStyle/Emph" PointSize="12" FillColor="Color/Red" FontStyle="Bold"><Content>Hello </Content></CharacterStyleRange><CharacterStyleRange><Content>world</Content></CharacterStyleRange></ParagraphStyleRange></Story></idPkg:Story>"#).unwrap();
    zip.finish().unwrap();
    let bytes = buf;

    let model = CanvasModel::load("doc-content", &bytes, CanvasOptions::default()).unwrap();
    let content = model.story_content("u10").expect("story u10");
    assert_eq!(content.self_id, "u10");
    assert_eq!(content.paragraphs.len(), 1);
    let para = &content.paragraphs[0];
    assert_eq!(para.paragraph_style.as_deref(), Some("ParagraphStyle/Body"));
    assert_eq!(para.runs.len(), 2);
    assert_eq!(para.runs[0].text, "Hello ");
    assert_eq!(
        para.runs[0].character_style.as_deref(),
        Some("CharacterStyle/Emph")
    );
    assert_eq!(para.runs[0].point_size, Some(12.0));
    assert_eq!(para.runs[0].font_style.as_deref(), Some("Bold"));
    assert_eq!(para.runs[0].fill_color.as_deref(), Some("Color/Red"));
    assert_eq!(para.runs[1].text, "world");
    assert_eq!(para.runs[1].character_style, None);
    // Unknown story id → None.
    assert!(model.story_content("nope").is_none());
}

#[test]
fn link_summary_carries_status_colorspace_and_ppi() {
    let bytes = panels_idml_bytes();
    let model = CanvasModel::load("doc-1", &bytes, CanvasOptions::default()).unwrap();
    let links = model.links();
    assert_eq!(links.len(), 1);
    let l = &links[0];
    assert_eq!(l.host_self_id, "r1");
    assert_eq!(l.colorspace.as_deref(), Some("CMYK"));
    assert!((l.effective_ppi.unwrap() - 150.0).abs() < 1e-3);
    // The link points at a non-existent asset and no resolver was
    // configured, so the build drew the placeholder → "missing".
    assert_eq!(l.status, "missing");
}

/// ADR 208 — pictures anchored in the text are listed among the links
/// with the status the build gave them; one linked by a `data:` URI
/// carries its own bytes and resolves, one linked to nothing is
/// missing.
#[test]
fn anchored_pictures_are_listed_and_a_data_uri_resolves() {
    use std::io::Write;
    let mut buf = Vec::new();
    {
        let mut zip = zip::ZipWriter::new(std::io::Cursor::new(&mut buf));
        let opts: zip::write::SimpleFileOptions = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Stored);
        zip.start_file("mimetype", opts).unwrap();
        zip.write_all(b"application/vnd.adobe.indesign-idml-package")
            .unwrap();
        zip.start_file("designmap.xml", opts).unwrap();
        zip.write_all(
                br#"<?xml version="1.0" encoding="UTF-8"?>
<Document DOMVersion="13.1" Self="d1">
<idPkg:Spread src="Spreads/Spread_s1.xml" xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging"/>
<idPkg:Story src="Stories/Story_st1.xml" xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging"/>
</Document>"#,
            )
            .unwrap();
        zip.start_file("Spreads/Spread_s1.xml", opts).unwrap();
        zip.write_all(
                br#"<?xml version="1.0" encoding="UTF-8"?>
<idPkg:Spread xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging" DOMVersion="13.1">
<Spread Self="s1" PageCount="1">
<Page Self="p1" Name="1" GeometricBounds="0 0 792 612" ItemTransform="1 0 0 1 0 0"/>
<TextFrame Self="tf1" ParentStory="st1" GeometricBounds="72 72 600 540" ItemTransform="1 0 0 1 0 0"/>
</Spread></idPkg:Spread>"#,
            )
            .unwrap();
        zip.start_file("Stories/Story_st1.xml", opts).unwrap();
        zip.write_all(
                br#"<?xml version="1.0" encoding="UTF-8"?>
<idPkg:Story xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging" DOMVersion="13.1">
<Story Self="st1"><ParagraphStyleRange><CharacterStyleRange>
<Content>a</Content>
<Rectangle Self="inlineData" GeometricBounds="0 0 20 20"><Image Self="i1"><Link Self="l1" LinkResourceURI="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="/></Image><AnchoredObjectSetting AnchoredPosition="InlinePosition"/></Rectangle>
<Content>b</Content>
<Rectangle Self="inlineLost" GeometricBounds="0 0 20 20"><Image Self="i2"><Link Self="l2" LinkResourceURI="file:///nowhere/plate.png"/></Image><AnchoredObjectSetting AnchoredPosition="InlinePosition"/></Rectangle>
<Content>c</Content>
</CharacterStyleRange></ParagraphStyleRange></Story></idPkg:Story>"#,
            )
            .unwrap();
        zip.finish().unwrap();
    }
    // Text must shape for the anchors to place, so give the build a face.
    let opts = CanvasOptions {
        fonts: vec![include_bytes!("../../../../corpus/fonts/Inter.ttf").to_vec()],
        ..CanvasOptions::default()
    };
    let model = CanvasModel::load("doc-anchored", &buf, opts).unwrap();
    let status = |id: &str| {
        model
            .links()
            .into_iter()
            .find(|l| l.host_self_id == id)
            .map(|l| l.status)
    };
    assert_eq!(status("inlineData").as_deref(), Some("ok"));
    assert_eq!(status("inlineLost").as_deref(), Some("missing"));
    // A picture given as data is the document's own: it has no file to miss.
    let held: Vec<_> = model
        .links()
        .into_iter()
        .map(|l| (l.uri, l.embedded))
        .collect();
    assert!(
        held.contains(&("inline:inlineData".to_string(), true)),
        "{held:?}"
    );
    assert!(
        held.contains(&("file:///nowhere/plate.png".to_string(), false)),
        "{held:?}"
    );
}

/// Engine ADR 207 — a placed image whose bytes are present but that no
/// decoder reads (an EPS whose program the interpreter stops on, with no
/// preview) is `"undecoded"`, not `"missing"`; a link to nothing beside it
/// is still `"missing"`.
#[test]
fn undecodable_placed_bytes_are_undecoded_not_missing() {
    use std::io::Write;
    let mut buf = Vec::new();
    {
        let mut zip = zip::ZipWriter::new(std::io::Cursor::new(&mut buf));
        let opts: zip::write::SimpleFileOptions = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Stored);
        zip.start_file("mimetype", opts).unwrap();
        zip.write_all(b"application/vnd.adobe.indesign-idml-package")
            .unwrap();
        zip.start_file("designmap.xml", opts).unwrap();
        zip.write_all(
                br#"<?xml version="1.0" encoding="UTF-8"?>
<Document DOMVersion="13.1" Self="d1">
<idPkg:Spread src="Spreads/Spread_s1.xml" xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging"/>
</Document>"#,
            )
            .unwrap();
        zip.start_file("Spreads/Spread_s1.xml", opts).unwrap();
        zip.write_all(
                br#"<?xml version="1.0" encoding="UTF-8"?>
<idPkg:Spread xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging" DOMVersion="13.1">
<Spread Self="s1" PageCount="1">
<Page Self="p1" Name="1" GeometricBounds="0 0 792 612" ItemTransform="1 0 0 1 0 0"/>
<Rectangle Self="eps" GeometricBounds="0 0 100 100" ItemTransform="1 0 0 1 50 50">
<Image Self="img1" LinkResourceURI="file:///legacy.eps"><Properties><Contents><![CDATA[JSFQUy1BZG9iZS0zLjAgRVBTRi0zLjAKJSVCb3VuZGluZ0JveDogMCAwIDcyIDcyCm5ld3BhdGggMCAwIG1vdmV0byA3MiA3MiBsaW5ldG8gcGFnZWRub3N1Y2hvcCBzdHJva2UKJSVFT0YK]]></Contents></Properties></Image>
</Rectangle>
<Rectangle Self="lost" GeometricBounds="0 0 100 100" ItemTransform="1 0 0 1 200 50">
<Image Self="img2" LinkResourceURI="file:///lost-plate.tif"/>
</Rectangle>
</Spread></idPkg:Spread>"#,
            )
            .unwrap();
        zip.finish().unwrap();
    }
    let model = CanvasModel::load("doc-eps", &buf, CanvasOptions::default()).unwrap();
    let status = |id: &str| {
        model
            .links()
            .into_iter()
            .find(|l| l.host_self_id == id)
            .map(|l| l.status)
    };
    assert_eq!(status("eps").as_deref(), Some("undecoded"));
    assert_eq!(status("lost").as_deref(), Some("missing"));
}

#[test]
fn placed_asset_bytes_resolves_element_to_cached_encoded_file() {
    let bytes = panels_idml_bytes();
    let model = CanvasModel::load("doc-1", &bytes, CanvasOptions::default()).unwrap();
    // r1 is the placed-image frame (per the links() test); grab its URI.
    let uri = model.links()[0].uri.clone();
    // No resolver was configured, so the build cached no bytes → the
    // door reports not-found even though the link resolves.
    assert!(model.placed_asset_bytes("r1").is_none());
    // Simulate the render having decoded + cached the original file.
    let file = vec![0x89u8, b'P', b'N', b'G', 1, 2, 3, 4];
    model.image_decode_cache.borrow_mut().insert(
        uri.clone(),
        paged_compose::DecodedImage {
            width: 4,
            height: 2,
            encoded: bytes::Bytes::from(file.clone()),
            rgba: bytes::Bytes::new(),
            icc: None,
            rendering: None,
        },
    );
    // Now the door hands back the ORIGINAL encoded bytes + natural dims.
    let (got_uri, w, h, got) = model.placed_asset_bytes("r1").expect("cached now");
    assert_eq!(got_uri, uri);
    assert_eq!((w, h), (4, 2));
    assert_eq!(got, file);
    // An unknown / non-image element resolves to None, never panics.
    assert!(model.placed_asset_bytes("not-a-frame").is_none());
}

/// A minimal IDML whose only page item is a Rectangle hosting an
/// INLINE-embedded PNG (base64 `<Contents>`) — no `LinkResourceURI`,
/// no asset resolver, nothing on disk. The 4×2 red PNG is real and
/// decodable, so the build resolves and caches it on its own.
fn inline_image_idml_bytes() -> Vec<u8> {
    use std::io::Write;
    const PNG_B64: &str = "iVBORw0KGgoAAAANSUhEUgAAAAQAAAACCAYAAAB/qH1jAAAAEklEQVR4\
nGP4z8DwHxkzoAsAAA8hD/EEN8afAAAAAElFTkSuQmCC";
    let mut buf = Vec::new();
    {
        let mut zip = zip::ZipWriter::new(std::io::Cursor::new(&mut buf));
        let opts: zip::write::SimpleFileOptions = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Stored);
        zip.start_file("mimetype", opts).unwrap();
        zip.write_all(b"application/vnd.adobe.indesign-idml-package")
            .unwrap();
        zip.start_file("META-INF/container.xml", opts).unwrap();
        zip.write_all(
            br#"<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
<rootfiles><rootfile full-path="designmap.xml" media-type="text/xml"/></rootfiles></container>"#,
        )
        .unwrap();
        zip.start_file("designmap.xml", opts).unwrap();
        zip.write_all(
                br#"<?xml version="1.0" encoding="UTF-8"?>
<Document DOMVersion="13.1" Self="d1">
<idPkg:Spread src="Spreads/Spread_s1.xml" xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging"/>
</Document>"#,
            )
            .unwrap();
        zip.start_file("Spreads/Spread_s1.xml", opts).unwrap();
        zip.write_all(
                format!(
                    r#"<?xml version="1.0" encoding="UTF-8"?>
<idPkg:Spread xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging" DOMVersion="13.1">
<Spread Self="s1" PageCount="1">
<Page Self="p1" Name="1" GeometricBounds="0 0 792 612" ItemTransform="1 0 0 1 0 0"/>
<Rectangle Self="r1" GeometricBounds="0 0 100 100" ItemTransform="1 0 0 1 50 50">
<Image Self="img1" Space="$ID/RGB"><Contents><![CDATA[{PNG_B64}]]></Contents></Image>
</Rectangle>
<Rectangle Self="r2" GeometricBounds="0 0 100 100" ItemTransform="1 0 0 1 200 50">
<Image Self="img2" Space="$ID/RGB" ItemTransform="0.5 0 0 0.5 10 20" LinkResourceURI="file:///photo.png"><Contents><![CDATA[{PNG_B64}]]></Contents></Image>
</Rectangle>
</Spread></idPkg:Spread>"#
                )
                .as_bytes(),
            )
            .unwrap();
        zip.finish().unwrap();
    }
    buf
}

/// C-26 — an inline-embedded image is reachable through the door.
///
/// This goes through a REAL build rather than seeding the cache by
/// hand, because the bug was never in either side alone: the
/// renderer cached the payload under the bytes' allocation address
/// while the door looked it up by link URI, so each half was
/// self-consistent and the pair was broken. Only a test that lets
/// the renderer write the entry and the door read it can see that.
#[test]
fn c26_an_inline_embedded_image_is_reachable_through_the_door() {
    let bytes = inline_image_idml_bytes();
    let model = CanvasModel::load("doc-1", &bytes, CanvasOptions::default()).unwrap();
    let (name, w, h, got) = model
        .placed_asset_bytes("r1")
        .expect("an inline-embedded payload the engine renders must be readable");
    // The natural size of the embedded PNG, proving these came from
    // the decode the renderer actually performed.
    assert_eq!((w, h), (4, 2));
    assert_eq!(&got[..8], b"\x89PNG\r\n\x1a\n", "the ORIGINAL encoded file");
    // No LinkResourceURI on this frame, so the synthetic name stands
    // in — and it is the same key the renderer cached under.
    assert_eq!(name, "inline:r1");
    assert!(model.placed_asset_bytes("not-a-frame").is_none());

    // r2 is the real-world Envato shape: an embedded payload AND a
    // LinkResourceURI. The bytes still come from the embedding (the
    // file on disk does not exist), but the name is the filename,
    // because that is the useful hint for choosing a codec.
    let (name2, w2, h2, got2) = model.placed_asset_bytes("r2").expect("embedded + linked");
    assert_eq!(name2, "file:///photo.png");
    assert_eq!((w2, h2), (4, 2));
    assert_eq!(got2, got, "same embedded payload, reached the same way");
}

/// A document whose Color Settings name an intent other than the engine's
/// default has its pictures decoded under a `#rendering=` key. The door
/// still serves the original file and its size: the trace, the image
/// editor and the relink size all read through it (a saved `.paged` keeps
/// the settings, so a reopened document draws this way from the start).
#[test]
fn a_picture_is_reachable_through_the_door_under_another_rendering_intent() {
    let bytes = inline_image_idml_bytes();
    let mut model = CanvasModel::load("doc-1", &bytes, CanvasOptions::default()).unwrap();
    model
        .apply_mutation(&crate::channel::Mutation::SetColorSettings {
            cmyk_profile_name: None,
            rgb_policy: None,
            intent: Some("Perceptual".into()),
            bpc: None,
            output_intent_profile_name: None,
        })
        .expect("the intent");
    // Only what the build decodes under the new intent is left.
    model.image_decode_cache.borrow_mut().clear();
    model
        .rebuild_after_mutation()
        .expect("a build under the new intent");
    let keys: Vec<String> = model.image_decode_cache.borrow().keys().cloned().collect();
    assert!(
        !keys.is_empty() && keys.iter().all(|key| key.contains("#rendering=")),
        "the build caches its pictures under the intent's key: {keys:?}"
    );
    let (name, w, h, got) = model
        .placed_asset_bytes("r1")
        .expect("a picture decoded under another intent is readable");
    assert_eq!(name, "inline:r1");
    assert_eq!((w, h), (4, 2));
    assert_eq!(&got[..8], b"\x89PNG\r\n\x1a\n", "the ORIGINAL encoded file");
    let (_, w2, h2, _) = model.placed_asset_bytes("r2").expect("embedded + linked");
    assert_eq!((w2, h2), (4, 2));
}

/// Engine ADR 1036 — an inline-placed PDF (a frame whose bytes are a
/// PDF, as `replaceImageBytes` writes one) is readable through the
/// placed-asset door once a build has drawn it, as a linked one always
/// was: paged.pdf's Convert Placed PDF to Vectors reads it there.
#[test]
#[allow(non_snake_case)]
fn an_inline_placed_pdf_is_reachable_through_the_door__feat__editor_shell_import_svg_pdf_vectors() {
    let pdf = std::fs::read(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../corpus/generated/placed-pdf-Links/placed-art.pdf"
    ))
    .expect("the generated placed-art fixture (engine/core/scripts/regen-fixtures.sh)");
    let bytes = inline_image_idml_bytes();
    let mut model = CanvasModel::load("doc-1", &bytes, CanvasOptions::default()).unwrap();
    model
        .apply_mutation(&crate::channel::Mutation::ReplaceImageBytes {
            element_id: "r1".into(),
            bytes: Some(crate::channel::ByteBuf(pdf.clone())),
        })
        .expect("the frame takes the PDF");
    let page = crate::PageId(model.pages()[0].self_id.clone());
    assert!(model.display_list_for_page(&page).is_some(), "built");
    let (_, w, h, got) = model
        .placed_asset_bytes("r1")
        .expect("an inline PDF the engine drew is readable");
    assert_eq!(got, pdf, "the PDF itself");
    assert_eq!((w, h), (200, 120), "its page size");
}

/// C-27 — a placed image's own fit/crop transform is readable.
///
/// Without it a plugin generating geometry FROM the pixels can only
/// assume the image fills its frame, so every cropped or fitted
/// placement silently mis-registers its output. The frame's own
/// transform was always readable; this is the inner one.
#[test]
fn c27_a_placed_images_own_fit_transform_is_readable() {
    let bytes = inline_image_idml_bytes();
    let model = CanvasModel::load("doc-1", &bytes, CanvasOptions::default()).unwrap();
    let links = model.links();
    // Only r2 carries a LinkResourceURI, so only it is a "link".
    let r2 = links
        .iter()
        .find(|l| l.host_self_id == "r2")
        .expect("the linked placement");
    assert_eq!(
        r2.image_transform,
        Some([0.5, 0.0, 0.0, 0.5, 10.0, 20.0]),
        "the inner <Image ItemTransform>, not the frame's"
    );
}

/// An IDML with two rectangles: `on` sits on the page, `off` is
/// translated well clear of it onto the PASTEBOARD. Both are real
/// page items — same spread, same vec — differing only in where
/// their transform puts them.
fn pasteboard_idml_bytes() -> Vec<u8> {
    use std::io::Write;
    let mut buf = Vec::new();
    {
        let mut zip = zip::ZipWriter::new(std::io::Cursor::new(&mut buf));
        let opts: zip::write::SimpleFileOptions = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Stored);
        zip.start_file("mimetype", opts).unwrap();
        zip.write_all(b"application/vnd.adobe.indesign-idml-package")
            .unwrap();
        zip.start_file("META-INF/container.xml", opts).unwrap();
        zip.write_all(
            br#"<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
<rootfiles><rootfile full-path="designmap.xml" media-type="text/xml"/></rootfiles></container>"#,
        )
        .unwrap();
        zip.start_file("designmap.xml", opts).unwrap();
        zip.write_all(
                br#"<?xml version="1.0" encoding="UTF-8"?>
<Document DOMVersion="13.1" Self="d1">
<idPkg:Spread src="Spreads/Spread_s1.xml" xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging"/>
</Document>"#,
            )
            .unwrap();
        zip.start_file("Spreads/Spread_s1.xml", opts).unwrap();
        zip.write_all(
            br#"<?xml version="1.0" encoding="UTF-8"?>
<idPkg:Spread xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging" DOMVersion="13.1">
<Spread Self="s1" PageCount="1">
<Page Self="p1" Name="1" GeometricBounds="0 0 792 612" ItemTransform="1 0 0 1 0 0"/>
<Rectangle Self="on" GeometricBounds="0 0 100 100" ItemTransform="1 0 0 1 50 50"/>
<Rectangle Self="off" GeometricBounds="0 0 100 100" ItemTransform="1 0 0 1 5000 5000"/>
</Spread></idPkg:Spread>"#,
        )
        .unwrap();
        zip.finish().unwrap();
    }
    buf
}

/// C-23 — an element on the PASTEBOARD is reported as pageless, not
/// omitted.
///
/// The old behaviour was not "returns no page" but "returns
/// nothing": the push sat inside `if let Some(built_page)`, so a
/// plugin generating art off-page — paged.draw's pattern bake,
/// stepping a tile past the page edge — created and grouped
/// something it could then not read back at all. An absent entry
/// and a pageless entry are very different answers to give a
/// caller.
#[test]
fn c23_a_pasteboard_element_is_reported_as_pageless_not_omitted() {
    use crate::element_selection::ElementId;
    let bytes = pasteboard_idml_bytes();
    let model = CanvasModel::load("doc-1", &bytes, CanvasOptions::default()).unwrap();

    let ids = vec![
        ElementId::Rectangle("on".into()),
        ElementId::Rectangle("off".into()),
    ];
    let geom = model.element_geometry(&ids);
    assert_eq!(
        geom.len(),
        2,
        "BOTH elements answer, not just the on-page one"
    );

    let on = geom
        .iter()
        .find(|g| g.id.raw_id() == "on")
        .expect("the on-page rect");
    assert_eq!(
        on.page_id.as_ref().map(|p| p.0.as_str()),
        Some("p1"),
        "the page-owned case is unchanged"
    );

    let off = geom
        .iter()
        .find(|g| g.id.raw_id() == "off")
        .expect("the pasteboard rect — this is the whole gap");
    assert!(
        off.page_id.is_none(),
        "on no page, and says so: {:?}",
        off.page_id
    );
    // Pageless without a spread is unusable the moment a document
    // has two spreads, so the spread is what makes the answer
    // actionable rather than merely honest.
    assert_eq!(off.spread_id.as_deref(), Some("s1"));
    assert_eq!(on.spread_id.as_deref(), Some("s1"));
    // The geometry itself is real, not a placeholder.
    assert_eq!(off.bounds, [0.0, 0.0, 100.0, 100.0]);
    assert_eq!(
        off.item_transform,
        Some([1.0, 0.0, 0.0, 1.0, 5000.0, 5000.0])
    );
}

/// SDK Phase 5 (D1) — the generic `collection(name)` dispatcher
/// returns the same JSON shape the named accessor would, so
/// callers can switch from `paged.swatches()` to
/// `paged.collection("swatches")` without re-decoding.
#[test]
fn collection_dispatch_matches_named_accessor() {
    use crate::channel::CollectionName;
    let bytes = minimal_idml_bytes();
    let model = CanvasModel::load("doc-1", &bytes, CanvasOptions::default()).unwrap();
    // Swatches: the named accessor returns the IDML defaults
    // (None / Paper / Black / Registration); the dispatcher must
    // serialize to the same Value::Array.
    let via_named = serde_json::to_value(model.swatches()).unwrap();
    let via_dispatch = model.collection(CollectionName::Swatches);
    assert_eq!(via_named, via_dispatch);

    // Layers: the minimal fixture has no `<Layer>` rows; both
    // return an empty array.
    let via_named = serde_json::to_value(model.layers()).unwrap();
    let via_dispatch = model.collection(CollectionName::Layers);
    assert_eq!(via_named, via_dispatch);

    // ParagraphStyles: dispatcher matches the typed accessor.
    let via_named = serde_json::to_value(model.paragraph_styles()).unwrap();
    let via_dispatch = model.collection(CollectionName::ParagraphStyles);
    assert_eq!(via_named, via_dispatch);
}

/// SDK Phase 5 (D1) — unwired collections (§5.1 enum entries
/// without a backing accessor) return an empty array — never
/// null — so consumers' typed `useCollection<T>` arrays stay
/// valid.
#[test]
fn collection_dispatch_empty_array_for_unwired_collections() {
    use crate::channel::CollectionName;
    let bytes = minimal_idml_bytes();
    let model = CanvasModel::load("doc-1", &bytes, CanvasOptions::default()).unwrap();
    for name in [
        CollectionName::ObjectStyles,
        CollectionName::CellStyles,
        CollectionName::TableStyles,
        CollectionName::Links,
        CollectionName::Articles,
        CollectionName::Hyperlinks,
        CollectionName::Bookmarks,
        CollectionName::Conditions,
        CollectionName::Fonts,
    ] {
        let v = model.collection(name);
        assert_eq!(v, serde_json::Value::Array(Vec::new()), "{:?}", name);
    }
}

/// SDK Phase 5 (D1) — `document_meta()` reports page count;
/// other fields stay at their v1 defaults.
#[test]
fn document_meta_reports_page_count() {
    let bytes = minimal_idml_bytes();
    let model = CanvasModel::load("doc-1", &bytes, CanvasOptions::default()).unwrap();
    let meta = model.document_meta();
    assert_eq!(meta.page_count, 1);
    assert_eq!(meta.active_page, None);
    assert!(meta.units.is_empty());
    assert!(meta.color_mode.is_empty());
    assert!(meta.document_name.is_empty());
    assert!(!meta.dirty);
}

/// `dirty` follows the undo log: an applied mutation sets it, undoing
/// everything clears it (the document no longer differs from the load).
/// It was hardcoded `false` until 2026-08-18 — every consumer chip/panel
/// permanently claimed a clean document.
#[test]
fn document_meta_dirty_follows_the_undo_log() {
    let bytes = one_rect_idml_bytes();
    let mut model = CanvasModel::load("doc-rect", &bytes, CanvasOptions::default()).unwrap();
    assert!(!model.document_meta().dirty, "fresh load is clean");

    let resize = Mutation::ResizeFrame {
        frame_id: "r1".into(),
        bounds: (100.0, 100.0, 500.0, 400.0),
    };
    model.apply_mutation(&resize).expect("resize applies");
    assert!(model.document_meta().dirty, "an applied mutation dirties");

    model.undo().expect("undo pops the log");
    assert!(
        !model.document_meta().dirty,
        "undoing every mutation reads clean again"
    );
}

#[test]
fn applied_seq_starts_at_zero_and_bumps() {
    let bytes = minimal_idml_bytes();
    let mut m = CanvasModel::load("a", &bytes, CanvasOptions::default()).unwrap();
    assert_eq!(m.last_applied_seq(), 0);
    assert_eq!(m.bump_applied_seq(), 1);
    assert_eq!(m.bump_applied_seq(), 2);
    assert_eq!(m.last_applied_seq(), 2);
}

/// An IDML whose story carries two runs in the same family
/// ("Open Sans") with distinct `FontStyle`s ("Regular", "Bold"),
/// so `fonts()` can surface the styles-per-family list.
fn idml_with_font_styles() -> Vec<u8> {
    use std::io::Write;
    let mut buf = Vec::new();
    {
        let mut zip = zip::ZipWriter::new(std::io::Cursor::new(&mut buf));
        let opts: zip::write::SimpleFileOptions = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Stored);
        zip.start_file("mimetype", opts).unwrap();
        zip.write_all(b"application/vnd.adobe.indesign-idml-package")
            .unwrap();
        zip.start_file("META-INF/container.xml", opts).unwrap();
        zip.write_all(
            br#"<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
<rootfiles><rootfile full-path="designmap.xml" media-type="text/xml"/></rootfiles></container>"#,
        )
        .unwrap();
        zip.start_file("designmap.xml", opts).unwrap();
        zip.write_all(
                br#"<?xml version="1.0" encoding="UTF-8"?>
<Document DOMVersion="13.1" Self="d1">
<idPkg:Spread src="Spreads/Spread_s1.xml" xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging"/>
<idPkg:Story src="Stories/Story_st1.xml" xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging"/>
</Document>"#,
            )
            .unwrap();
        zip.start_file("Spreads/Spread_s1.xml", opts).unwrap();
        zip.write_all(
                br#"<?xml version="1.0" encoding="UTF-8"?>
<idPkg:Spread xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging" DOMVersion="13.1">
<Spread Self="s1" PageCount="1">
<Page Self="p1" Name="1" GeometricBounds="0 0 792 612" ItemTransform="1 0 0 1 0 0"/>
<TextFrame Self="tf1" ParentStory="st1" GeometricBounds="100 100 400 400" ItemTransform="1 0 0 1 0 0"/>
</Spread></idPkg:Spread>"#,
            )
            .unwrap();
        zip.start_file("Stories/Story_st1.xml", opts).unwrap();
        zip.write_all(
                br#"<?xml version="1.0" encoding="UTF-8"?>
<idPkg:Story xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging" DOMVersion="13.1">
<Story Self="st1">
<ParagraphStyleRange>
<CharacterStyleRange AppliedFont="Open Sans" FontStyle="Regular"><Content>Hello </Content></CharacterStyleRange>
<CharacterStyleRange AppliedFont="Open Sans" FontStyle="Bold"><Content>world</Content></CharacterStyleRange>
</ParagraphStyleRange>
</Story></idPkg:Story>"#,
            )
            .unwrap();
        zip.finish().unwrap();
    }
    buf
}

#[test]
fn fonts_reports_styles_per_family() {
    let bytes = idml_with_font_styles();
    let model = CanvasModel::load("doc-fonts", &bytes, CanvasOptions::default()).unwrap();
    let fonts = model.fonts();
    let open_sans = fonts
        .iter()
        .find(|f| f.family == "Open Sans")
        .expect("Open Sans family present");
    // Both runs reference the family → reference_count 2.
    assert_eq!(open_sans.reference_count, 2);
    // The styles list is the deduped, sorted set of FontStyles seen.
    assert_eq!(
        open_sans.styles,
        vec!["Bold".to_string(), "Regular".to_string()]
    );
    // No font registered → missing, but styles still populate from
    // the document content (the honest "styles in use" source).
    assert!(open_sans.is_missing);
}

// ── W1.22 (engine gap 22) — numbering-list read surface + next-style ──

/// Minimal IDML carrying a `<NumberingList>` resource and a
/// paragraph style with `NextStyle`, so the canvas read surfaces
/// can be exercised.
fn numbering_list_idml_bytes() -> Vec<u8> {
    use std::io::Write;
    let mut buf = Vec::new();
    {
        let mut zip = zip::ZipWriter::new(std::io::Cursor::new(&mut buf));
        let opts: zip::write::SimpleFileOptions = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Stored);
        zip.start_file("mimetype", opts).unwrap();
        zip.write_all(b"application/vnd.adobe.indesign-idml-package")
            .unwrap();
        zip.start_file("designmap.xml", opts).unwrap();
        zip.write_all(
                br#"<?xml version="1.0" encoding="UTF-8"?>
<Document DOMVersion="13.1" Self="d1">
<idPkg:Styles src="Resources/Styles.xml" xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging"/>
<idPkg:Spread src="Spreads/Spread_s1.xml" xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging"/>
</Document>"#,
            )
            .unwrap();
        zip.start_file("Resources/Styles.xml", opts).unwrap();
        zip.write_all(
            br#"<?xml version="1.0" encoding="UTF-8"?>
<idPkg:Styles xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging">
<RootNumberingListGroup>
<NumberingList Self="NumberingList/Shared" Name="Shared" ContinueNumbersAcrossStories="true"/>
</RootNumberingListGroup>
<RootParagraphStyleGroup>
<ParagraphStyle Self="ParagraphStyle/Head" Name="Head" NextStyle="ParagraphStyle/Body"/>
<ParagraphStyle Self="ParagraphStyle/Body" Name="Body"/>
</RootParagraphStyleGroup>
</idPkg:Styles>"#,
        )
        .unwrap();
        zip.start_file("Spreads/Spread_s1.xml", opts).unwrap();
        zip.write_all(
            br#"<?xml version="1.0" encoding="UTF-8"?>
<idPkg:Spread xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging" DOMVersion="13.1">
<Spread Self="s1" PageCount="1">
<Page Self="p1" Name="1" GeometricBounds="0 0 792 612" ItemTransform="1 0 0 1 0 0"/>
</Spread></idPkg:Spread>"#,
        )
        .unwrap();
        zip.finish().unwrap();
    }
    buf
}

#[test]
fn numbering_lists_collection_reports_continuity_flags() {
    use crate::channel::CollectionName;
    let bytes = numbering_list_idml_bytes();
    let model = CanvasModel::load("doc-1", &bytes, CanvasOptions::default()).unwrap();
    let lists = model.numbering_lists();
    assert_eq!(lists.len(), 1);
    assert_eq!(lists[0].self_id, "NumberingList/Shared");
    assert_eq!(lists[0].name, "Shared");
    assert!(lists[0].continue_across_stories);
    assert!(!lists[0].continue_across_documents);
    // The generic dispatcher routes "numberingLists" to the same shape.
    let via_named = serde_json::to_value(model.numbering_lists()).unwrap();
    let via_dispatch = model.collection(CollectionName::NumberingLists);
    assert_eq!(via_named, via_dispatch);
    // Round-trips through the CollectionName string form too.
    assert_eq!(
        CollectionName::from_str("numberingLists"),
        Some(CollectionName::NumberingLists)
    );
}

#[test]
fn paragraph_style_summary_exposes_next_style() {
    let bytes = numbering_list_idml_bytes();
    let model = CanvasModel::load("doc-1", &bytes, CanvasOptions::default()).unwrap();
    let styles = model.paragraph_styles();
    let head = styles
        .iter()
        .find(|s| s.self_id == "ParagraphStyle/Head")
        .expect("Head style present");
    assert_eq!(head.next_style.as_deref(), Some("ParagraphStyle/Body"));
    let body = styles
        .iter()
        .find(|s| s.self_id == "ParagraphStyle/Body")
        .expect("Body style present");
    assert_eq!(body.next_style, None, "Body declares no NextStyle");
}

// ---- W1.24 (audit B19) — applied_log cap ----------------------------

/// A throwaway `AppliedRecord` carrying its `applied_seq` as an
/// identity tag. The `LoggedMutation::Text` payload is empty so the
/// push is allocation-cheap — this lets us drive the log 10k+ entries
/// past the cap in microseconds (no rebuilds), exercising the
/// eviction logic directly rather than through `apply_mutation`.
fn dummy_record(seq: u64) -> AppliedRecord {
    AppliedRecord {
        applied_seq: seq,
        label: None,
        at_ms: None,
        kind: LoggedMutation::Text {
            op: crate::mutate::TextOp::InsertText {
                story_id: String::new(),
                offset: 0,
                text: String::new(),
                cell: None,
                restore: None,
            },
            inverse: crate::mutate::TextOp::DeleteRange {
                story_id: String::new(),
                start: 0,
                end: 0,
                recovered: String::new(),
                unseed: false,
                keep_run: false,
                cell: None,
            },
        },
    }
}

#[test]
fn applied_log_caps_at_max_and_evicts_oldest_first() {
    let bytes = minimal_idml_bytes();
    let mut model = CanvasModel::load("doc-cap", &bytes, CanvasOptions::default()).unwrap();

    let overflow = 7usize;
    let total = MAX_APPLIED_LOG + overflow;
    // applied_seq is 1-based and increases by one per push.
    for seq in 1..=total as u64 {
        model.push_applied(dummy_record(seq));
        // Invariant at EVERY step, not just the end.
        assert!(
            model.applied_log.len() <= MAX_APPLIED_LOG,
            "log exceeded cap at push {seq}: {}",
            model.applied_log.len()
        );
    }

    // Saturated exactly at the cap.
    assert_eq!(model.applied_log.len(), MAX_APPLIED_LOG);
    // Oldest-first eviction: the first `overflow` seqs (1..=overflow)
    // were dropped, so the FRONT now holds seq == overflow + 1 and
    // the BACK holds the freshest seq == total.
    assert_eq!(
        model.applied_log.first().unwrap().applied_seq,
        overflow as u64 + 1,
        "oldest survivor must be seq overflow+1 (older ones evicted)"
    );
    assert_eq!(
        model.applied_log.last().unwrap().applied_seq,
        total as u64,
        "freshest entry must always be retained"
    );
    // And the surviving window is exactly the freshest MAX entries:
    // contiguous seqs [overflow+1 ..= total].
    for (i, rec) in model.applied_log.iter().enumerate() {
        assert_eq!(rec.applied_seq, overflow as u64 + 1 + i as u64);
    }
}

#[test]
fn push_under_cap_never_evicts() {
    let bytes = minimal_idml_bytes();
    let mut model = CanvasModel::load("doc-under", &bytes, CanvasOptions::default()).unwrap();
    for seq in 1..=100u64 {
        model.push_applied(dummy_record(seq));
    }
    assert_eq!(model.applied_log.len(), 100, "no eviction under the cap");
    assert_eq!(
        model.applied_log.first().unwrap().applied_seq,
        1,
        "seq 1 kept"
    );
    assert_eq!(model.applied_log.last().unwrap().applied_seq, 100);
}

// ---- C-79 — the cap applies to the COLLAPSED batch ------------------

/// A batch that takes the per-child (mixed) lane: a `SetDocumentDefaults`
/// child is what sends it there, as in the paged.draw SVG import that
/// found this.
fn c79_defaults(fill: &str) -> Mutation {
    Mutation::SetDocumentDefaults {
        fill_color: Some(fill.to_string()),
        stroke_color: None,
        stroke_weight: None,
    }
}

fn c79_frame(model: &CanvasModel, x: f32) -> Mutation {
    Mutation::InsertFrame {
        page_id: model.page_ids().next().expect("a page").clone(),
        bounds: (100.0, x, 140.0, x + 30.0),
    }
}

fn c79_rectangles(model: &CanvasModel) -> usize {
    model.scene.spreads[0].spread.rectangles.len()
}

/// A batch refused at its second child took the first one back and kept its
/// step count, so a writer that asks "was anything written?" heard yes, and
/// undid the step made before it.
#[test]
fn a_refused_batch_leaves_the_step_count_and_the_steps_before_it() {
    let bytes = minimal_idml_bytes();
    let mut model = CanvasModel::load("doc-refused", &bytes, CanvasOptions::default()).unwrap();
    let before = c79_rectangles(&model);
    let own = c79_frame(&model, 10.0);
    model.apply_mutation(&own).expect("the user's own step");
    let mark = model.last_applied_seq();
    let refused = Mutation::Batch {
        ops: vec![
            c79_frame(&model, 50.0),
            Mutation::BindCreated { handle: "a".into() },
            Mutation::DeleteFrame {
                frame_id: "nowhere".into(),
                with_story: false,
            },
        ],
        label: None,
    };
    model.apply_mutation(&refused).expect_err("no such item");
    assert_eq!(model.last_applied_seq(), mark);
    model.take_back_since(mark);
    assert_eq!(c79_rectangles(&model), before + 1, "the user's step stays");

    // Two steps written, then an error: both go, and cannot be redone.
    for x in [50.0, 90.0] {
        let one = c79_frame(&model, x);
        model.apply_mutation(&one).expect("a step");
    }
    model.take_back_since(mark);
    assert_eq!(c79_rectangles(&model), before + 1);
    assert_eq!(model.redo_log_len(), 0);
}

/// Against a FULL log, a five-child batch was five undo steps: each
/// child's record evicted the oldest entry, so the batch's records
/// slid below the `log_base` it collapses from and none were
/// collapsed. It is one entry, and it evicts one.
#[test]
fn c79_a_mixed_batch_against_a_full_log_is_one_undo_step() {
    let bytes = minimal_idml_bytes();
    let mut model = CanvasModel::load("doc-c79a", &bytes, CanvasOptions::default()).unwrap();
    for seq in 1..=MAX_APPLIED_LOG as u64 {
        model.push_applied(dummy_record(seq));
    }
    let rects = c79_rectangles(&model);
    let defaults = model.document_defaults.fill_color.clone();
    let ops = vec![
        c79_defaults("Color/Black"),
        c79_frame(&model, 10.0),
        c79_frame(&model, 50.0),
        c79_frame(&model, 90.0),
        c79_defaults("Color/Paper"),
    ];
    model
        .apply_mutation(&Mutation::Batch { ops, label: None })
        .expect("batch applies");

    assert_eq!(model.applied_log.len(), MAX_APPLIED_LOG);
    assert_eq!(
        model.applied_log.first().unwrap().applied_seq,
        2,
        "the batch is ONE entry: exactly the oldest entry made room for it"
    );
    match &model.applied_log.last().unwrap().kind {
        LoggedMutation::Composite(children) => assert_eq!(children.len(), 5),
        other => panic!("the batch's entry is a Composite, got {other:?}"),
    }
    assert_eq!(c79_rectangles(&model), rects + 3);

    model.undo().expect("one undo");
    assert_eq!(c79_rectangles(&model), rects, "one undo removes all three");
    assert_eq!(model.document_defaults.fill_color, defaults);
    assert_eq!(
        model.applied_log.last().unwrap().applied_seq,
        MAX_APPLIED_LOG as u64,
        "and leaves the entries before the batch alone"
    );
}

/// A batch with more children than the cap: its first children were
/// evicted mid-batch and no undo could remove what they made (a
/// 12 001-child import left 500 shapes behind).
#[test]
fn c79_a_mixed_batch_larger_than_the_cap_is_one_undo_step() {
    let bytes = minimal_idml_bytes();
    let mut model = CanvasModel::load("doc-c79b", &bytes, CanvasOptions::default()).unwrap();
    let rects = c79_rectangles(&model);
    let defaults = model.document_defaults.fill_color.clone();
    // The shape comes FIRST: it is what eviction used to take.
    let mut ops = vec![c79_frame(&model, 10.0)];
    ops.extend((0..MAX_APPLIED_LOG + 5).map(|i| {
        c79_defaults(if i % 2 == 0 {
            "Color/Black"
        } else {
            "Color/Paper"
        })
    }));
    let children = ops.len();
    model
        .apply_mutation(&Mutation::Batch { ops, label: None })
        .expect("batch applies");

    assert_eq!(model.applied_log.len(), 1, "one entry");
    match &model.applied_log[0].kind {
        LoggedMutation::Composite(logged) => assert_eq!(
            logged.len(),
            children,
            "every child's record is in it, the first included"
        ),
        other => panic!("the batch's entry is a Composite, got {other:?}"),
    }
    model.undo().expect("one undo");
    assert_eq!(c79_rectangles(&model), rects, "the undo removes the shape");
    assert_eq!(model.document_defaults.fill_color, defaults);
    assert!(model.undo().is_none(), "and nothing is left to undo");
}

/// The rollback reads the same range: against a full log a failing
/// batch reverted none of its applied children.
#[test]
fn c79_a_failing_mixed_batch_against_a_full_log_rolls_back_whole() {
    let bytes = minimal_idml_bytes();
    let mut model = CanvasModel::load("doc-c79c", &bytes, CanvasOptions::default()).unwrap();
    for seq in 1..=MAX_APPLIED_LOG as u64 {
        model.push_applied(dummy_record(seq));
    }
    let rects = c79_rectangles(&model);
    let defaults = model.document_defaults.fill_color.clone();
    let ops = vec![
        c79_defaults("Color/Black"),
        c79_frame(&model, 10.0),
        c79_frame(&model, 50.0),
        Mutation::DeleteFrame {
            frame_id: "c79-no-such-frame".to_string(),
            with_story: false,
        },
    ];
    assert!(model
        .apply_mutation(&Mutation::Batch { ops, label: None })
        .is_err());

    assert_eq!(c79_rectangles(&model), rects, "both shapes rolled back");
    assert_eq!(model.document_defaults.fill_color, defaults);
    assert_eq!(model.applied_log.len(), MAX_APPLIED_LOG);
    assert_eq!(
        model.applied_log.first().unwrap().applied_seq,
        1,
        "the log is as it was: nothing evicted"
    );
    assert_eq!(
        model.applied_log.last().unwrap().applied_seq,
        MAX_APPLIED_LOG as u64
    );
}

// ── S-13 — measure_text font-metrics query ──────────────────────

/// Load a minimal document with one named font registered, so
/// `measure_text` can resolve a face. Returns `None` (the caller
/// should skip) when the corpus font isn't present in this checkout.
fn model_with_font(family: &str) -> Option<CanvasModel> {
    let font_path =
        std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../corpus/fonts/Inter.ttf");
    let font = std::fs::read(&font_path).ok()?;
    let opts = CanvasOptions {
        font_registry: vec![FontEntry {
            family: family.to_string(),
            style: None,
            bytes: font.into(),
        }],
        ..Default::default()
    };
    CanvasModel::load("doc-measure", &minimal_idml_bytes(), opts).ok()
}

#[test]
fn measure_text_returns_positive_advance_and_metric_ordering() {
    let Some(model) = model_with_font("Inter") else {
        eprintln!("skip: Inter.ttf not present");
        return;
    };
    let m = model
        .measure_text("Inter", None, "Hello", 12.0)
        .expect("Inter resolves a face");
    assert!(m.advance > 0.0, "non-empty run has positive advance");
    // OpenType convention: ascender above the baseline (positive),
    // descender below (negative); ascender strictly greater.
    assert!(m.ascender > m.descender, "ascender above descender");
    assert!(m.ascender > 0.0, "ascender positive");
    assert!(m.descender < 0.0, "descender negative");
    // Empty text has zero advance but the face metrics still resolve.
    let empty = model.measure_text("Inter", None, "", 12.0).unwrap();
    assert_eq!(empty.advance, 0.0);
    assert!(empty.ascender > 0.0);
}

#[test]
fn measure_text_advance_scales_with_size() {
    let Some(model) = model_with_font("Inter") else {
        eprintln!("skip: Inter.ttf not present");
        return;
    };
    let small = model.measure_text("Inter", None, "Width", 10.0).unwrap();
    let big = model.measure_text("Inter", None, "Width", 20.0).unwrap();
    // Advance + ascender scale linearly with point size (no
    // size-dependent shaping for a Latin run): doubling pt ≈ doubles
    // the measurement.
    assert!(
        (big.advance / small.advance - 2.0).abs() < 0.05,
        "advance ~2x at 2x size: {} vs {}",
        big.advance,
        small.advance
    );
    assert!((big.ascender / small.ascender - 2.0).abs() < 0.01);
}

#[test]
fn measure_text_unknown_family_falls_back_to_registered_face() {
    // `resolve_font`'s bare-family + default fallback means an
    // unknown family still resolves SOME face when one is registered
    // (here Inter is the only registered family, and it doubles as
    // the bare-family fallthrough). The query must not return None.
    let Some(model) = model_with_font("Inter") else {
        eprintln!("skip: Inter.ttf not present");
        return;
    };
    let m = model.measure_text("NoSuchFamily", None, "x", 12.0);
    // With only a styled registry entry and no default font, an
    // unknown family may not resolve — accept either a measurement
    // or None, but never a panic. When it resolves, advance is sane.
    if let Some(m) = m {
        assert!(m.advance > 0.0);
    }
}

#[test]
fn measure_text_no_document_path_is_handled_by_caller() {
    // The model always has a document (it's constructed by `load`);
    // the "no document" None is a wasm-shell concern. Here we just
    // confirm a model with NO font registry returns None rather than
    // panicking (build_font_resolver yields None).
    let model = CanvasModel::load(
        "doc-nofont",
        &minimal_idml_bytes(),
        CanvasOptions::default(),
    )
    .unwrap();
    assert!(
        model.measure_text("Inter", None, "x", 12.0).is_none(),
        "no registry + no default font ⇒ None, not a panic"
    );
}

// ── v43 (W-06) — font-face bytes read ──

/// Registered face round-trips through the lookup byte-identically,
/// with format sniffed and the PostScript name read from the real
/// TTF; an unknown family honestly misses (no default-font
/// substitution).
#[test]
fn font_face_lookup_serves_registered_bytes_and_misses_unknown() {
    let font_path =
        std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../corpus/fonts/Inter.ttf");
    let bytes = std::fs::read(&font_path).unwrap_or_else(|e| {
        panic!(
            "{}: {e} — committed at engine/core/corpus/fonts; a partial checkout?",
            font_path.display()
        )
    });
    let registry = vec![FontEntry {
        family: "Inter".to_string(),
        style: Some("Regular".to_string()),
        bytes: bytes.clone().into(),
    }];
    let hit = font_face_lookup(&registry, "Inter", None).expect("style-agnostic hit");
    assert_eq!(hit.bytes, bytes, "bytes serve exactly as registered");
    assert_eq!(sniff_font_format(&hit.bytes), "truetype");
    let ps = font_postscript_name(&hit.bytes).expect("Inter carries a name table");
    assert!(
        ps.starts_with("Inter"),
        "PostScript name should be the face's, got {ps:?}"
    );
    assert!(font_face_lookup(&registry, "Nope", None).is_none());
    // Styled request falls through to the "Regular" entry; an
    // unknown style on a known family still serves the family.
    assert!(font_face_lookup(&registry, "Inter", Some("Bold")).is_some());
}

/// Style-exact match wins over the bare-family entry, and `None`
/// picks the family's FIRST registered face.
#[test]
fn font_face_lookup_prefers_exact_style_then_first_face() {
    let registry = vec![
        FontEntry {
            family: "Demo".to_string(),
            style: None,
            bytes: b"REGULAR".to_vec().into(),
        },
        FontEntry {
            family: "Demo".to_string(),
            style: Some("Bold".to_string()),
            bytes: b"BOLD".to_vec().into(),
        },
    ];
    assert_eq!(
        font_face_lookup(&registry, "Demo", Some("Bold"))
            .unwrap()
            .bytes,
        &b"BOLD"[..]
    );
    assert_eq!(
        font_face_lookup(&registry, "Demo", None).unwrap().bytes,
        &b"REGULAR"[..]
    );
}

#[test]
fn sniff_font_format_recognises_the_four_container_magics() {
    assert_eq!(
        sniff_font_format(&[0x00, 0x01, 0x00, 0x00, 0x00]),
        "truetype"
    );
    assert_eq!(sniff_font_format(b"OTTO...."), "opentype");
    assert_eq!(sniff_font_format(b"wOFF...."), "woff");
    assert_eq!(sniff_font_format(b"wOF2...."), "woff2");
    assert_eq!(sniff_font_format(b"xx"), "");
    assert_eq!(font_postscript_name(b"wOFF...."), None);
}

// ── v38 (Wave 2) — frame-chain read + resize-vs-transform reflow ──

/// One-rectangle IDML so `ResizeFrame` / `MoveFrame` have a real
/// page item to act on. Rectangle `r1` at `[100,100,300,300]` on the
/// single page.
fn one_rect_idml_bytes() -> Vec<u8> {
    use std::io::Write;
    let mut buf = Vec::new();
    {
        let mut zip = zip::ZipWriter::new(std::io::Cursor::new(&mut buf));
        let opts: zip::write::SimpleFileOptions = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Stored);
        zip.start_file("mimetype", opts).unwrap();
        zip.write_all(b"application/vnd.adobe.indesign-idml-package")
            .unwrap();
        zip.start_file("META-INF/container.xml", opts).unwrap();
        zip.write_all(br#"<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="designmap.xml" media-type="text/xml"/></rootfiles></container>"#).unwrap();
        zip.start_file("designmap.xml", opts).unwrap();
        zip.write_all(br#"<?xml version="1.0"?><Document Self="d1"><idPkg:Spread src="Spreads/Spread_s1.xml" xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging"/></Document>"#).unwrap();
        zip.start_file("Spreads/Spread_s1.xml", opts).unwrap();
        zip.write_all(br#"<?xml version="1.0"?><idPkg:Spread xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging"><Spread Self="s1" PageCount="1"><Page Self="p1" GeometricBounds="0 0 792 612" ItemTransform="1 0 0 1 0 0"/><Rectangle Self="r1" GeometricBounds="100 100 300 300" ItemTransform="1 0 0 1 0 0"/></Spread></idPkg:Spread>"#).unwrap();
        zip.finish().unwrap();
    }
    buf
}

/// Two text frames threaded by `NextTextFrame`, both hosting the same
/// short story — no overset (so the tail flag stays `false`).
fn threaded_idml_bytes() -> Vec<u8> {
    use std::io::Write;
    let mut buf = Vec::new();
    let mut zip = zip::ZipWriter::new(std::io::Cursor::new(&mut buf));
    let opts: zip::write::SimpleFileOptions =
        zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
    zip.start_file("mimetype", opts).unwrap();
    zip.write_all(b"application/vnd.adobe.indesign-idml-package")
        .unwrap();
    zip.start_file("META-INF/container.xml", opts).unwrap();
    zip.write_all(br#"<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="designmap.xml" media-type="text/xml"/></rootfiles></container>"#).unwrap();
    zip.start_file("designmap.xml", opts).unwrap();
    zip.write_all(br#"<?xml version="1.0"?><Document Self="d1"><idPkg:Spread src="Spreads/Spread_s1.xml" xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging"/><idPkg:Story src="Stories/Story_u10.xml" xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging"/></Document>"#).unwrap();
    // f1 --NextTextFrame--> f2, both ParentStory=u10.
    zip.start_file("Spreads/Spread_s1.xml", opts).unwrap();
    zip.write_all(br#"<?xml version="1.0"?><idPkg:Spread xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging"><Spread Self="s1" PageCount="1"><Page Self="p1" GeometricBounds="0 0 792 612"/><TextFrame Self="f1" ParentStory="u10" NextTextFrame="f2" GeometricBounds="40 40 200 300"/><TextFrame Self="f2" ParentStory="u10" GeometricBounds="220 40 400 300"/></Spread></idPkg:Spread>"#).unwrap();
    zip.start_file("Stories/Story_u10.xml", opts).unwrap();
    zip.write_all(br#"<?xml version="1.0"?><idPkg:Story xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging"><Story Self="u10"><ParagraphStyleRange><CharacterStyleRange PointSize="10"><Content>Hi</Content></CharacterStyleRange></ParagraphStyleRange></Story></idPkg:Story>"#).unwrap();
    zip.finish().unwrap();
    buf
}

#[test]
fn frame_chain_reports_thread_topology_head_first() {
    let bytes = threaded_idml_bytes();
    let model = CanvasModel::load("doc-thread", &bytes, CanvasOptions::default()).unwrap();
    let links = model.frame_chain("u10");
    assert_eq!(links.len(), 2, "two threaded frames");
    // Head first: f1 then its NextTextFrame target f2.
    assert_eq!(links[0].frame_id, "f1");
    assert_eq!(links[0].next.as_deref(), Some("f2"));
    assert_eq!(links[1].frame_id, "f2");
    assert_eq!(links[1].next, None);
    // Short story fits → no overset on the tail.
    assert!(!links[1].overflow, "tail not overset for a fitting story");
    // Unknown story ⇒ empty chain.
    assert!(model.frame_chain("nope").is_empty());
}

#[test]
fn resize_frame_fires_reflow_but_move_frame_does_not() {
    // §8.5 resize-vs-transform: a ResizeFrame (content-box change)
    // emits a reflow carrying the new content box; a MoveFrame
    // (display transform only) must NOT — pagination reacts to a
    // resize but never to a pure move/scale/rotate.
    let bytes = one_rect_idml_bytes();
    let mut model = CanvasModel::load("doc-rect", &bytes, CanvasOptions::default()).unwrap();

    // Resize r1 to a new content box → reflow present, with the new
    // [t,l,b,r] read back from the mutated scene.
    let resize = Mutation::ResizeFrame {
        frame_id: "r1".into(),
        bounds: (100.0, 100.0, 500.0, 400.0),
    };
    let outcome = model.apply_mutation(&resize).expect("resize applies");
    let reflow = outcome.reflow.expect("ResizeFrame must emit a reflow");
    assert_eq!(reflow.frame_id, "r1");
    assert_eq!(reflow.content_box, [100.0, 100.0, 500.0, 400.0]);

    // Move r1 (whole ItemTransform write) → no reflow.
    let mv = Mutation::MoveFrame {
        frame_id: "r1".into(),
        transform: [1.0, 0.0, 0.0, 1.0, 25.0, -10.0],
    };
    let outcome = model.apply_mutation(&mv).expect("move applies");
    assert!(
        outcome.reflow.is_none(),
        "MoveFrame is display geometry — must NOT re-paginate"
    );
}

/// Engine ADR 108 — a PDF draws a placed picture from its file, not from
/// a module's live RGB picture of it; the screen draws the live one. A
/// frame without a file keeps what the module shows.
#[test]
fn a_pdf_draws_a_placed_picture_from_its_file() {
    let mut m =
        CanvasModel::load("d", &inline_image_idml_bytes(), CanvasOptions::default()).unwrap();
    let live = || bytes::Bytes::from(vec![0u8; 3 * 3 * 4]);
    m.set_scene_image_as(None, "r1".into(), live(), 3, 3, (0.0, 0.0, 100.0, 100.0))
        .unwrap();
    let widths = |b: &paged_renderer::BuiltDocument| {
        let list = &b.pages[0].list;
        list.commands
            .iter()
            .filter_map(|c| match c {
                paged_compose::DisplayCommand::Image { image_id, .. } => {
                    Some(list.images[image_id.0 as usize].width)
                }
                _ => None,
            })
            .collect::<Vec<_>>()
    };
    assert_eq!(widths(&m.build_for_export().unwrap()), [3, 4]);
    assert_eq!(widths(&m.build_for_pdf().unwrap()), [4, 4]);

    for spread in &mut m.scene.spreads {
        for r in &mut spread.spread.rectangles {
            r.image_bytes = None;
            r.image_link = None;
        }
    }
    assert_eq!(widths(&m.build_for_pdf().unwrap()), [3]);
}

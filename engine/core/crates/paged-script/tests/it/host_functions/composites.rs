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

//! The composite operations (engine ADR 1529): what a script passes and
//! reads back. What each does to a document is `paged-canvas`'s
//! `composite_ops` tests'.

use super::*;
use paged_canvas::ElementId;

/// A story with a 2 × 3 table: the model and the story's and table's ids.
fn table() -> (CanvasModel, String, String) {
    let (mut m, _, _, sid) = with_story("Prices");
    let tid = ok(
        &mut m,
        &format!("paged.insertTable({sid:?}, {{ rows: 2, cols: 3 }})"),
    );
    (m, sid, tid)
}

/// The value at `path` of `address`.
fn at(m: &mut CanvasModel, address: &str, path: &str) -> Value {
    json_of(&ok(m, &format!("paged.get({address:?}, {path:?})")))["value"].clone()
}

/// `n` rectangles side by side on the page; their addresses.
fn rectangles(m: &mut CanvasModel, pid: &str, n: u32) -> Vec<String> {
    (0..n)
        .map(|i| {
            let left = 100 + 40 * i;
            let bounds = format!("[100, {left}, 200, {}]", left + 60);
            ok(m, &format!("paged.insertFrame({pid:?}, {bounds})"))
        })
        .collect()
}

#[test]
fn merge_cells() {
    covers!("script:paged.mergeCells");
    let (mut m, _, tid) = table();
    writes(
        &mut m,
        &format!("paged.mergeCells({tid:?}, 0, 0, 1, 2)"),
        "true",
    );
    let cell = format!("cell:{tid}/0,0");
    assert_eq!(at(&mut m, &cell, "columnSpan").as_f64(), Some(2.0));
    writes(
        &mut m,
        &format!("paged.mergeCells({tid:?}, 1, 0, 1, 3, {{ keep: 'first' }})"),
        "true",
    );
    let past = format!("paged.mergeCells({tid:?}, 0, 0, 3, 1)");
    throws(&mut m, &past, "mergeCells");
    let odd = format!("paged.mergeCells({tid:?}, 0, 0, 1, 2, {{ keep: 'last' }})");
    throws(&mut m, &odd, "unknown variant `last`");
}

#[test]
fn distribute_columns() {
    covers!("script:paged.distributeColumns");
    let (mut m, sid, tid) = table();
    for (col, width) in [200, 100, 60].into_iter().enumerate() {
        let set = format!("paged.setColumnWidth({sid:?}, {tid:?}, {col}, {width})");
        ok(&mut m, &set);
    }
    writes(&mut m, &format!("paged.distributeColumns({tid:?})"), "true");
    let again = format!("paged.distributeColumns({tid:?})");
    refuses(&mut m, &again, "true");
    throws(
        &mut m,
        "paged.distributeColumns('none')",
        "distributeColumns",
    );
}

#[test]
fn repair_constraint() {
    covers!("script:paged.repairConstraint");
    let (mut m, pid, _, _) = with_story("Row");
    let [a, b] = <[String; 2]>::try_from(rectangles(&mut m, &pid, 2)).unwrap();
    let members = [&a, &b].map(|at| at.split_once(':').expect("an address").1);
    let label = serde_json::json!({ "v": 1, "data": { "constraints": [{
        "id": "row", "kind": "align", "params": { "edge": "left" },
        "members": members.map(|id| serde_json::json!({ "kind": "rectangle", "id": id })),
    }] } });
    let key = paged_canvas::constraints::LABEL;
    m.apply_mutation(&paged_canvas::channel::Mutation::SetDocumentMetadata {
        key: key.into(),
        value: Some(label.to_string()),
        caller: None,
    })
    .expect("the label");
    let read = |m: &mut CanvasModel| {
        let all = json_of(&ok(m, "paged.lookup({ kind: 'constraints' })"));
        all["answer"][0]["status"].as_str().map(str::to_string)
    };
    assert_eq!(read(&mut m).as_deref(), Some("broken"));
    writes(&mut m, "paged.repairConstraint('row')", "true");
    assert_eq!(read(&mut m).as_deref(), Some("holds"));
    refuses(&mut m, "paged.repairConstraint('row')", "true");
    throws(&mut m, "paged.repairConstraint('none')", "repairConstraint");
}

#[test]
fn create_cell_style_from() {
    covers!("script:paged.createCellStyleFrom");
    let (mut m, _, tid) = table();
    let cell = format!("cell:{tid}/0,0");
    writes(
        &mut m,
        &format!("paged.createCellStyleFrom({cell:?}, 'Head', [{cell:?}])"),
        "true",
    );
    let style = at(&mut m, &cell, "appliedCellStyle");
    let styles = ok(&mut m, "paged.collection('cellStyles')");
    assert!(styles.contains("\"Head\""), "{styles}");
    assert!(
        styles.contains(style.as_str().expect("a style id")),
        "{styles}"
    );
    throws(
        &mut m,
        "paged.createCellStyleFrom('doc', 'Head')",
        "doc: not a table cell",
    );
}

#[test]
fn create_guides() {
    covers!("script:paged.createGuides");
    let mut m = blank();
    let pid = page_id(&mut m);
    writes(
        &mut m,
        &format!("paged.createGuides({pid:?}, {{ columns: 3, columnGutter: 12, fit: 'page' }})"),
        "true",
    );
    let spreads = json_of(&ok(&mut m, "paged.collection('spreads')"));
    assert_eq!(spreads[0]["guides"].as_array().map(Vec::len), Some(4));
    let asked = format!(
        "paged.lookup({{ kind: 'guideGrid', grid: {{ page: {pid:?}, columns: 2, fit: 'page' }} }})"
    );
    assert!(ok(&mut m, &asked).contains("vertical"));
    let wide = format!("paged.createGuides({pid:?}, {{ columns: 2, columnGutter: 5000 }})");
    throws(&mut m, &wide, "createGuides: the gutters leave no room");
}

#[test]
fn move_swatches_to_group() {
    covers!("script:paged.moveSwatchesToGroup");
    let mut m = blank();
    let red = ok(
        &mut m,
        "paged.createSwatch({ name: 'Red', space: 'RGB', value: [255, 0, 0], model: 'Process' })",
    );
    writes(
        &mut m,
        &format!("paged.moveSwatchesToGroup([{red:?}], {{ newGroup: 'Inks' }})"),
        "true",
    );
    let groups = ok(&mut m, "paged.colorGroups()");
    assert!(groups.contains("Inks") && groups.contains(&red), "{groups}");
    writes(
        &mut m,
        &format!("paged.moveSwatchesToGroup([{red:?}])"),
        "true",
    );
    assert!(!ok(&mut m, "paged.colorGroups()").contains(&red));
    throws(
        &mut m,
        &format!("paged.moveSwatchesToGroup([{red:?}], {{ group: 'none' }})"),
        "moveSwatchesToGroup: no colour group none",
    );
}

#[test]
fn replace_master() {
    covers!("script:paged.replaceMaster");
    let mut m = blank();
    let pid = page_id(&mut m);
    let size = "widthPt: 612, heightPt: 792";
    for id in ["uB", "uC"] {
        ok(
            &mut m,
            &format!("paged.createMaster({id:?}, {{ name: '{id}-Body', {size} }})"),
        );
    }
    ok(&mut m, &format!("paged.applyMasterToPage({pid:?}, 'uB')"));
    writes(
        &mut m,
        "paged.replaceMaster('uB', 'uC', { delete: true })",
        "true",
    );
    let masters = ok(&mut m, "paged.collection('masterPages')");
    assert!(!masters.contains("uB-Body") && masters.contains("uC-Body"));
    assert!(ok(&mut m, "paged.collection('pages')").contains("uC"));
    throws(&mut m, "paged.replaceMaster('none', null)", "replaceMaster");
}

#[test]
fn clipping_masks() {
    covers!("script:paged.makeClippingMask");
    covers!("script:paged.releaseClippingMask");
    let mut m = blank();
    let pid = page_id(&mut m);
    let items = rectangles(&mut m, &pid, 3);
    let set = serde_json::to_string(&items).unwrap();
    writes(&mut m, &format!("paged.makeClippingMask({set})"), "true");
    assert_eq!(
        json_of(&ok(&mut m, "paged.query('group')"))
            .as_array()
            .map(Vec::len),
        Some(1)
    );
    let one = &items[0];
    writes(
        &mut m,
        &format!("paged.releaseClippingMask([{one:?}])"),
        "true",
    );
    assert_eq!(
        json_of(&ok(&mut m, "paged.query('group')"))
            .as_array()
            .map(Vec::len),
        Some(0)
    );
    throws(
        &mut m,
        &format!("paged.releaseClippingMask([{one:?}])"),
        "releaseClippingMask",
    );
    throws(
        &mut m,
        &format!("paged.makeClippingMask([{one:?}])"),
        "makeClippingMask",
    );
}

#[test]
fn clear_overrides() {
    covers!("script:paged.clearOverrides");
    let (mut m, _, _, sid) = with_story("Prices");
    let text = format!("storyRange:{sid}@0..6");
    ok(
        &mut m,
        &format!("paged.set({text:?}, 'characterFontSize', 33)"),
    );
    assert_eq!(at(&mut m, &text, "characterFontSize").as_f64(), Some(33.0));
    writes(&mut m, &format!("paged.clearOverrides({text:?})"), "true");
    assert_ne!(at(&mut m, &text, "characterFontSize").as_f64(), Some(33.0));
    // Nothing left to clear: no undo step.
    refuses(&mut m, &format!("paged.clearOverrides({text:?})"), "true");
    throws(
        &mut m,
        "paged.clearOverrides('rectangle:none')",
        "clearOverrides",
    );
}

#[test]
fn insert_polygon() {
    covers!("script:paged.insertPolygon");
    let mut m = blank();
    let pid = page_id(&mut m);
    let star = mints(
        &mut m,
        &format!("paged.insertPolygon({pid:?}, [100, 100, 200, 200], 5, 40)"),
        |s| s.starts_with("polygon:"),
    );
    assert_eq!(at(&mut m, &star, "frameShapeSides").as_f64(), Some(5.0));
    assert_eq!(
        at(&mut m, &star, "frameShapeStarInset").as_f64(),
        Some(40.0)
    );
    refuses(
        &mut m,
        &format!("paged.insertPolygon({pid:?}, [200, 200, 100, 100], 5)"),
        "null",
    );
}

#[test]
fn edit_anchors() {
    covers!("script:paged.editAnchors");
    let mut m = blank();
    let pid = page_id(&mut m);
    let shape = ok(
        &mut m,
        &format!("paged.insertPolygon({pid:?}, [100, 100, 200, 200], 6)"),
    );
    let count = |m: &CanvasModel| {
        let id = ElementId::Polygon(shape.trim_start_matches("polygon:").into());
        m.path_anchors(&id).expect("a path").anchors.len()
    };
    let edit = |edit: &str| format!("paged.editAnchors({shape:?}, [0, 2], {edit})");
    for change in [
        "{ move: [4, -3] }",
        "{ lineUp: 'horizontal' }",
        "{ smooth: true }",
    ] {
        writes(&mut m, &edit(change), "true");
    }
    assert_eq!(count(&m), 6);
    writes(&mut m, &edit("'remove'"), "true");
    assert_eq!(count(&m), 4);
    throws(
        &mut m,
        &format!("paged.editAnchors({shape:?}, [9], 'remove')"),
        "has no anchor 9",
    );
}

#[test]
fn artboards() {
    covers!("script:paged.arrangeArtboards");
    covers!("script:paged.resizeArtboard");
    covers!("script:paged.nameArtboard");
    covers!("script:paged.addArtboard");
    covers!("script:paged.orderArtboard");
    let mut m = blank();
    let pid = page_id(&mut m);
    writes(
        &mut m,
        &format!("paged.resizeArtboard({pid:?}, [0, 0, 300, 400])"),
        "true",
    );
    let sizes = ok(&mut m, "paged.collection('pages')");
    assert!(sizes.contains("[300.0,400.0]"), "{sizes}");
    ok(&mut m, "paged.insertPage()");
    writes(&mut m, "paged.arrangeArtboards(1, 20)", "true");
    let grid = json_of(&ok(
        &mut m,
        "paged.lookup({ kind: 'artboardGrid', columns: 1, spacing: 20 })",
    ));
    let grid = &grid["answer"];
    assert_eq!(grid.as_array().map(Vec::len), Some(2), "{grid}");
    assert_eq!(grid[1]["originPt"][1].as_f64(), Some(420.0));
    throws(
        &mut m,
        "paged.arrangeArtboards(0, 20)",
        "at least one column",
    );
    throws(
        &mut m,
        "paged.resizeArtboard('none', [0, 0, 1, 1])",
        "resizeArtboard: no page none",
    );
    let name = |name: &str| format!("paged.nameArtboard({pid:?}, {name})");
    writes(&mut m, &name("'Cover'"), "true");
    let pages = ok(&mut m, "paged.collection('pages')");
    assert!(pages.contains("Cover"), "{pages}");
    writes(&mut m, &name("null"), "true");
    throws(
        &mut m,
        "paged.nameArtboard('none', 'Cover')",
        "nameArtboard: no page none",
    );
    let added = ok(
        &mut m,
        "paged.addArtboard({ size: [100, 50], name: 'Back' })",
    );
    writes(
        &mut m,
        &format!("paged.orderArtboard({added:?}, null)"),
        "true",
    );
    let first = ok(&mut m, "paged.collection('pages')[0].selfId");
    assert_eq!(first, added);
    throws(
        &mut m,
        "paged.addArtboard({ after: 'none' })",
        "addArtboard: no page none",
    );
    throws(
        &mut m,
        "paged.orderArtboard('none', null)",
        "orderArtboard: no page none",
    );
}

#[test]
fn template_fields() {
    covers!("script:paged.setTemplateField");
    covers!("script:paged.makeAlternates");
    let (mut m, _, tf, _) = with_story("Alexandra");
    // Marking a template's fields is an author's (engine ADR 1002).
    m.set_session_policy(paged_template::SessionPolicy {
        role: paged_template::Role::Author,
        overrides: vec![],
    });
    writes(
        &mut m,
        &format!("paged.setTemplateField({tf:?}, {{ field: {{ name: 'name', kind: 'text' }} }})"),
        "true",
    );
    assert_eq!(at(&mut m, &tf, "itemName").as_str(), Some("name"));
    assert!(ok(&mut m, "paged.templateFields()").contains("\"name\""));
    writes(
        &mut m,
        &format!("paged.setTemplateField({tf:?}, null)"),
        "true",
    );
    assert_eq!(ok(&mut m, "paged.templateFields()"), "[]");
    let pid = page_id(&mut m);
    let items = rectangles(&mut m, &pid, 2);
    let set = serde_json::to_string(&items).unwrap();
    writes(
        &mut m,
        &format!("paged.makeAlternates({set}, 'cover')"),
        "true",
    );
    assert_eq!(
        at(&mut m, &items[1], "elementVisible").as_bool(),
        Some(false)
    );
    throws(
        &mut m,
        &format!("paged.makeAlternates({set}, ' ')"),
        "makeAlternates",
    );
}

#[test]
fn cut_path_at() {
    covers!("script:paged.cutPathAt");
    let mut m = blank();
    let pid = page_id(&mut m);
    let shape = ok(
        &mut m,
        &format!("paged.insertPolygon({pid:?}, [100, 100, 200, 200], 4)"),
    );
    let seen = json_of(&ok(
        &mut m,
        &format!(
            "paged.lookup({{ kind: 'pathCut', cut: {{ item: {{ kind: 'polygon', id: {:?} }}, point: [150, 101], tolerance: 2 }} }})",
            shape.trim_start_matches("polygon:")
        ),
    ));
    assert_eq!(seen["answer"], serde_json::json!([150.0, 100.0]));
    let cut = |at: &str| format!("paged.cutPathAt({shape:?}, {at})");
    throws(&mut m, &cut("[150, 104]"), "not on its path");
    writes(
        &mut m,
        &cut(&format!("[150, 104], {{ page: {pid:?}, tolerance: 5 }}")),
        "true",
    );
    throws(
        &mut m,
        &cut("[150, 104], { page: 'gone' }"),
        "no page of its spread",
    );
    let id = ElementId::Polygon(shape.trim_start_matches("polygon:").into());
    assert_eq!(m.path_anchors(&id).expect("a path").subpath_open, [true]);
}

#[test]
fn insert_barcode() {
    covers!("script:paged.insertBarcode");
    let mut m = blank();
    let pid = page_id(&mut m);
    let group = ok(
        &mut m,
        &format!("paged.insertBarcode({pid:?}, 'qr', 'https://paged.media', {{ width: 60, height: 60, center: [100, 100] }})"),
    );
    assert!(group.starts_with("group:"), "{group}");
    let g = m
        .element_geometry(&[ElementId::Group(group.trim_start_matches("group:").into())])
        .remove(0);
    let [t, l, b, r] = g.bounds;
    let [.., x, y] = g.item_transform.unwrap_or([1.0, 0.0, 0.0, 1.0, 0.0, 0.0]);
    assert!(t + y > 70.0 && l + x > 70.0 && b + y < 130.0 && r + x < 130.0);
    throws(
        &mut m,
        &format!("paged.insertBarcode({pid:?}, 'qr', 'x', {{ size: 60 }})"),
        "options: unknown field `size`",
    );
}

#[test]
fn styles_from_a_text() {
    covers!("script:paged.redefineStyle");
    covers!("script:paged.createParagraphStyleFrom");
    let (mut m, _, _, sid) = with_story("Prices");
    let text = format!("storyRange:{sid}@0..6");
    ok(
        &mut m,
        &format!("paged.set({text:?}, 'characterFontSize', 21)"),
    );
    writes(
        &mut m,
        &format!("paged.createParagraphStyleFrom({text:?}, 'Price', {{ apply: true }})"),
        "true",
    );
    let style = at(&mut m, &text, "appliedParagraphStyle");
    let style = format!("style:paragraph/{}", style.as_str().unwrap());
    assert_eq!(at(&mut m, &style, "name"), "Price");
    assert_eq!(at(&mut m, &style, "characterFontSize"), 21.0);
    ok(
        &mut m,
        &format!("paged.set({text:?}, 'characterFontSize', 24)"),
    );
    writes(&mut m, &format!("paged.redefineStyle({text:?})"), "true");
    assert_eq!(at(&mut m, &style, "characterFontSize"), 24.0);
    throws(
        &mut m,
        &format!("paged.redefineStyle({text:?}, 'swatch:Color/Black')"),
        "not a paragraph style",
    );
}

#[test]
fn format_text() {
    covers!("script:paged.formatText");
    let (mut m, _, _, sid) = with_story("One two\nthree");
    // The word a caret is in, and its paragraph.
    writes(
        &mut m,
        &format!(
            "paged.formatText({sid:?}, 5, 5, [{{ path: 'characterFontSize', value: 21 }}, \
             {{ path: 'paragraphJustification', value: 'CenterAlign' }}])"
        ),
        "true",
    );
    let mut size = |range: &str| {
        at(
            &mut m,
            &format!("storyRange:{sid}@{range}"),
            "characterFontSize",
        )
    };
    assert_eq!(size("4..7"), 21.0);
    assert_ne!(size("0..3"), 21.0);
    let mut align = |range: &str| {
        let range = format!("storyRange:{sid}@{range}");
        at(&mut m, &range, "paragraphJustification")
    };
    assert_eq!(align("0..3"), "CenterAlign");
    assert_ne!(align("8..9"), "CenterAlign");
    // A leading goes on the whole paragraphs a selection touches.
    writes(
        &mut m,
        &format!(
            "paged.formatText({sid:?}, 5, 9, [{{ path: 'characterLeading', value: 30, \
             extent: 'paragraphs' }}])"
        ),
        "true",
    );
    let whole = format!("storyRange:{sid}@0..12");
    assert_eq!(at(&mut m, &whole, "characterLeading"), 30.0);
    for (call, says) in [
        (
            "[{ path: 'characterFontSize', value: 'big' }]",
            "characterFontSize",
        ),
        ("[{ path: 'imageUri', value: 'x' }]", "imageUri"),
        (
            "[{ path: 'characterFontSize', size: 3 }]",
            "unknown field `size`",
        ),
    ] {
        throws(
            &mut m,
            &format!("paged.formatText({sid:?}, 5, 9, {call})"),
            says,
        );
    }
}

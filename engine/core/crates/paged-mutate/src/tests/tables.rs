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

//! Unit tests — the table node surface (W3.A1).

// ---- W3.A1 — table NodeId surface -----------------------------

use super::*;
use paged_model::{Story, Table, TableCell, TableColumn, TableRow};

/// A document whose story `Story/t1` holds a single 2×2 table
/// `Table/tbl1` (one host paragraph carrying the table). Cells
/// are named `"col:row"`; each carries a distinguishing fill so
/// round-trips are observable. A `TextFrame/u1` hosts the story
/// so `frame_for_story` resolves for reflow hints.
fn document_with_table() -> Document {
    let mut spread = Spread {
        self_id: Some("Spread/u_main".to_string()),
        ..Default::default()
    };
    let mut frame = empty_text_frame(
        "TextFrame/u1",
        Bounds {
            top: 0.0,
            left: 0.0,
            bottom: 200.0,
            right: 200.0,
        },
    );
    frame.parent_story = Some("Story/t1".to_string());
    spread.text_frames.push(frame.clone());

    let cell = |col: u32, row: u32, fill: &str| TableCell {
        name: Some(format!("{col}:{row}")),
        row_span: 1,
        column_span: 1,
        fill_color: Some(fill.to_string()),
        ..Default::default()
    };
    let table = Table {
        self_id: Some("Table/tbl1".to_string()),
        body_row_count: 2,
        column_count: 2,
        rows: vec![
            TableRow {
                name: Some("0".into()),
                single_row_height: Some(20.0),
                ..Default::default()
            },
            TableRow {
                name: Some("1".into()),
                single_row_height: Some(30.0),
                ..Default::default()
            },
        ],
        columns: vec![
            TableColumn {
                name: Some("0".into()),
                single_column_width: Some(50.0),
                ..Default::default()
            },
            TableColumn {
                name: Some("1".into()),
                single_column_width: Some(60.0),
                ..Default::default()
            },
        ],
        cells: vec![
            cell(0, 0, "Color/A"),
            cell(1, 0, "Color/B"),
            cell(0, 1, "Color/C"),
            cell(1, 1, "Color/D"),
        ],
        ..Default::default()
    };
    let host = paged_model::Paragraph {
        table: Some(table),
        ..Default::default()
    };
    let story = Story {
        paragraphs: vec![host],
        ..Default::default()
    };

    let mut doc = Document {
        designmap: DesignMap::default(),
        palette: Graphic::default(),
        spreads: vec![ParsedSpread {
            src: "Spreads/syn.xml".to_string(),
            spread,
        }],
        stories: vec![ParsedStory {
            src: "Stories/Story_t1.xml".to_string(),
            self_id: "Story/t1".to_string(),
            story,
        }],
        master_spreads: HashMap::new(),
        frame_for_story: HashMap::new(),
        text_frame_index: HashMap::new(),
        styles: StyleSheet::default(),
        anchors: Vec::new(),
        symbols: Vec::new(),
        comment_threads: Vec::new(),
        people: Vec::new(),
        theme: None,
    };
    // The story's frame is on the spread; the indexes find it there.
    doc.rebuild_indexes();
    doc
}

/// Borrow the live table from the document under test.
fn table_of(doc: &Document) -> &Table {
    doc.stories[0].story.paragraphs[0]
        .table
        .as_ref()
        .expect("table present")
}

fn cell_named(t: &Table, col: u32, row: u32) -> &TableCell {
    t.cells
        .iter()
        .find(|c| c.coords() == Some((col, row)))
        .expect("cell present")
}

/// v55 — a cell-qualified ApplyStyle styles the CELL's own runs, leaving
/// the body story untouched (the gap that forced table cell text to pour
/// at the default formatting).
#[test]
fn apply_style_with_a_cell_addr_styles_only_that_cell() {
    use paged_model::{CharacterRun, Paragraph as MParagraph};

    let mut doc = document_with_table();
    // Give cell 0:0 some text, and the body paragraph a run too.
    {
        let table = doc.stories[0].story.paragraphs[0].table.as_mut().unwrap();
        let c = table
            .cells
            .iter_mut()
            .find(|c| c.coords() == Some((0, 0)))
            .unwrap();
        let mut para = MParagraph::default();
        para.runs.push(CharacterRun {
            text: "cell text".to_string(),
            ..CharacterRun::default()
        });
        c.paragraphs.push(para);
    }
    let mut project = Project::new(doc);

    project
        .apply(Operation::ApplyStyle {
            paragraph: None,
            story_id: "Story/t1".to_string(),
            start: 0,
            end: 4,
            style: "CharacterStyle/Emph".to_string(),
            scope: crate::operation::StyleScope::Character,
            cell: Some(crate::operation::CellAddr {
                table_id: "Table/tbl1".to_string(),
                row: 0,
                col: 0,
            }),
        })
        .expect("cell-scoped applyStyle applies");

    let table = table_of(project.document());
    let c = table
        .cells
        .iter()
        .find(|c| c.coords() == Some((0, 0)))
        .unwrap();
    // The first 4 chars split off and carry the style.
    assert_eq!(c.paragraphs[0].runs[0].text, "cell");
    assert_eq!(
        c.paragraphs[0].runs[0].character_style.as_deref(),
        Some("CharacterStyle/Emph")
    );
    assert_eq!(c.paragraphs[0].runs[1].text, " text");
    assert_eq!(c.paragraphs[0].runs[1].character_style, None);
    // An unknown cell address is a clean error, not a panic.
    assert!(project
        .apply(Operation::ApplyStyle {
            paragraph: None,
            story_id: "Story/t1".to_string(),
            start: 0,
            end: 1,
            style: "CharacterStyle/Emph".to_string(),
            scope: crate::operation::StyleScope::Character,
            cell: Some(crate::operation::CellAddr {
                table_id: "Table/nope".to_string(),
                row: 9,
                col: 9,
            }),
        })
        .is_err());
}

#[test]
fn cell_fill_color_writes_and_round_trips() {
    let mut p = Project::new(document_with_table());
    let node = NodeId::TableCell {
        story_id: "Story/t1".into(),
        table_id: "Table/tbl1".into(),
        row: 1,
        col: 0,
    };
    let applied = p
        .apply(Operation::SetProperty {
            node: node.clone(),
            path: PropertyPath::CellFillColor,
            value: Value::ColorRef(Some("Color/Z".into())),
        })
        .expect("set cell fill");
    assert_eq!(
        cell_named(table_of(p.document()), 0, 1)
            .fill_color
            .as_deref(),
        Some("Color/Z")
    );
    // Reflow targets the host frame.
    assert_eq!(
        applied.invalidation.text_reflow,
        vec![NodeId::TextFrame("TextFrame/u1".into())]
    );
    // Inverse restores the prior fill ("Color/C").
    p.undo().expect("undo");
    assert_eq!(
        cell_named(table_of(p.document()), 0, 1)
            .fill_color
            .as_deref(),
        Some("Color/C")
    );
    p.redo().expect("redo");
    assert_eq!(
        cell_named(table_of(p.document()), 0, 1)
            .fill_color
            .as_deref(),
        Some("Color/Z")
    );
}

#[test]
fn cell_insets_and_vertical_justify_round_trip() {
    let mut p = Project::new(document_with_table());
    let node = NodeId::TableCell {
        story_id: "Story/t1".into(),
        table_id: "Table/tbl1".into(),
        row: 0,
        col: 1,
    };
    p.apply(Operation::SetProperty {
        node: node.clone(),
        path: PropertyPath::CellInsetTop,
        value: Value::Length(Some(7.5)),
    })
    .expect("set inset");
    p.apply(Operation::SetProperty {
        node: node.clone(),
        path: PropertyPath::CellVerticalJustification,
        value: Value::Text("CenterAlign".into()),
    })
    .expect("set vjust");
    let c = cell_named(table_of(p.document()), 1, 0);
    assert_eq!(c.text_top_inset, 7.5);
    assert_eq!(c.vertical_justification.as_deref(), Some("CenterAlign"));
    // Undo vjust, then inset.
    p.undo().expect("undo vjust");
    p.undo().expect("undo inset");
    let c = cell_named(table_of(p.document()), 1, 0);
    assert_eq!(c.text_top_inset, 0.0);
    assert_eq!(c.vertical_justification, None);
}

#[test]
fn applied_table_style_round_trips() {
    let mut p = Project::new(document_with_table());
    let node = NodeId::Table {
        story_id: "Story/t1".into(),
        table_id: "Table/tbl1".into(),
    };
    p.apply(Operation::SetProperty {
        node: node.clone(),
        path: PropertyPath::AppliedTableStyle,
        value: Value::Text("TableStyle/Fancy".into()),
    })
    .expect("set table style");
    assert_eq!(
        table_of(p.document()).applied_table_style.as_deref(),
        Some("TableStyle/Fancy")
    );
    p.undo().expect("undo");
    assert_eq!(table_of(p.document()).applied_table_style, None);
}

#[test]
fn set_row_height_round_trips() {
    let mut p = Project::new(document_with_table());
    p.apply(Operation::SetRowHeight {
        story_id: "Story/t1".into(),
        table_id: "Table/tbl1".into(),
        row: 1,
        height: Some(99.0),
        auto_grow: None,
        clear_auto_grow: false,
    })
    .expect("set row height");
    assert_eq!(table_of(p.document()).rows[1].single_row_height, Some(99.0));
    p.undo().expect("undo");
    // Prior height was 30.0.
    assert_eq!(table_of(p.document()).rows[1].single_row_height, Some(30.0));
}

#[test]
fn insert_row_shifts_cells_and_round_trips() {
    let mut p = Project::new(document_with_table());
    let before = format!("{:?}", table_of(p.document()).cells);
    p.apply(Operation::InsertTableRow {
        story_id: "Story/t1".into(),
        table_id: "Table/tbl1".into(),
        at: 1,
        restore: None,
    })
    .expect("insert row");
    let t = table_of(p.document());
    assert_eq!(t.rows.len(), 3);
    // The old row-1 cells (Color/C, Color/D) shifted to row 2.
    assert_eq!(cell_named(t, 0, 2).fill_color.as_deref(), Some("Color/C"));
    // The cells minted at row 1 take the reference row's
    // FORMATTING (InDesign: "new rows take on the formatting of
    // the row the insertion point was in") and none of its text.
    assert_eq!(cell_named(t, 0, 1).fill_color.as_deref(), Some("Color/C"));
    assert!(cell_named(t, 0, 1).paragraphs.is_empty());
    // Undo removes the inserted row and restores cell layout.
    p.undo().expect("undo");
    assert_eq!(table_of(p.document()).rows.len(), 2);
    assert_eq!(format!("{:?}", table_of(p.document()).cells), before);
}

#[test]
fn delete_row_restores_content_on_undo() {
    let mut p = Project::new(document_with_table());
    // Delete row 0 (cells Color/A, Color/B).
    p.apply(Operation::DeleteTableRow {
        story_id: "Story/t1".into(),
        table_id: "Table/tbl1".into(),
        at: 0,
    })
    .expect("delete row");
    let t = table_of(p.document());
    assert_eq!(t.rows.len(), 1);
    // Surviving row (was row 1) shifted up to row 0.
    assert_eq!(cell_named(t, 0, 0).fill_color.as_deref(), Some("Color/C"));
    assert_eq!(cell_named(t, 1, 0).fill_color.as_deref(), Some("Color/D"));
    // Undo restores the deleted row's cells (Color/A, Color/B)
    // with the surviving row pushed back to row 1.
    p.undo().expect("undo");
    let t = table_of(p.document());
    assert_eq!(t.rows.len(), 2);
    assert_eq!(cell_named(t, 0, 0).fill_color.as_deref(), Some("Color/A"));
    assert_eq!(cell_named(t, 1, 0).fill_color.as_deref(), Some("Color/B"));
    assert_eq!(cell_named(t, 0, 1).fill_color.as_deref(), Some("Color/C"));
}

#[test]
fn insert_and_delete_column_round_trip() {
    let mut p = Project::new(document_with_table());
    p.apply(Operation::InsertTableColumn {
        story_id: "Story/t1".into(),
        table_id: "Table/tbl1".into(),
        at: 1,
        restore: None,
    })
    .expect("insert col");
    let t = table_of(p.document());
    assert_eq!(t.columns.len(), 3);
    // Old col-1 cells (Color/B at row 0) shifted to col 2.
    assert_eq!(cell_named(t, 2, 0).fill_color.as_deref(), Some("Color/B"));
    // The minted column inherits the reference column's cell
    // formatting, same rule as the row insert.
    assert_eq!(cell_named(t, 1, 0).fill_color.as_deref(), Some("Color/B"));
    assert!(cell_named(t, 1, 0).paragraphs.is_empty());
    p.undo().expect("undo insert col");
    assert_eq!(table_of(p.document()).columns.len(), 2);

    // Now delete column 0 and undo to confirm content restore.
    p.apply(Operation::DeleteTableColumn {
        story_id: "Story/t1".into(),
        table_id: "Table/tbl1".into(),
        at: 0,
    })
    .expect("delete col");
    assert_eq!(table_of(p.document()).columns.len(), 1);
    p.undo().expect("undo delete col");
    let t = table_of(p.document());
    assert_eq!(t.columns.len(), 2);
    assert_eq!(cell_named(t, 0, 0).fill_color.as_deref(), Some("Color/A"));
    assert_eq!(cell_named(t, 0, 1).fill_color.as_deref(), Some("Color/C"));
}

/// A minted row that inherits nothing is 0 pt tall: the renderer
/// sizes a row as `max(SingleRowHeight, MinimumHeight, content)`
/// and a fresh row has no content. So the insert must arrive
/// with real geometry, taken from the line it was inserted next
/// to — InDesign's rule for both Insert Above and Insert Below.
#[test]
fn inserted_row_inherits_the_reference_rows_height() {
    let insert_at = |at: u32| {
        let mut p = Project::new(document_with_table());
        p.apply(Operation::InsertTableRow {
            story_id: "Story/t1".into(),
            table_id: "Table/tbl1".into(),
            at,
            restore: None,
        })
        .expect("insert row");
        table_of(p.document()).rows[at as usize].single_row_height
    };
    // Rows are 20pt then 30pt. Inserting at 0 or 1 takes the
    // height of the row it pushes down; appending at 2 (past the
    // end) takes the height of the row it lands under.
    assert_eq!(insert_at(0), Some(20.0));
    assert_eq!(insert_at(1), Some(30.0));
    assert_eq!(insert_at(2), Some(30.0));
}

/// The column analogue: `tables.rs` builds its x ladder from
/// `single_column_width.unwrap_or(0.0)`, so an unsized column
/// occupies no space at all.
#[test]
fn inserted_column_inherits_the_reference_columns_width() {
    let insert_at = |at: u32| {
        let mut p = Project::new(document_with_table());
        p.apply(Operation::InsertTableColumn {
            story_id: "Story/t1".into(),
            table_id: "Table/tbl1".into(),
            at,
            restore: None,
        })
        .expect("insert column");
        table_of(p.document()).columns[at as usize].single_column_width
    };
    // Columns are 50pt then 60pt.
    assert_eq!(insert_at(0), Some(50.0));
    assert_eq!(insert_at(1), Some(60.0));
    assert_eq!(insert_at(2), Some(60.0));
}

/// Header rows land above row 0 and footer rows below the last
/// one, so each takes the geometry of the row on the table's
/// side of the band.
#[test]
fn band_rows_inherit_their_neighbour_row() {
    let mut p = Project::new(document_with_table());
    p.apply(Operation::InsertHeaderRow {
        story_id: "Story/t1".into(),
        table_id: "Table/tbl1".into(),
        restore: None,
    })
    .expect("insert header row");
    p.apply(Operation::InsertFooterRow {
        story_id: "Story/t1".into(),
        table_id: "Table/tbl1".into(),
        restore: None,
    })
    .expect("insert footer row");
    let t = table_of(p.document());
    assert_eq!(t.rows.len(), 4);
    // Header took row 0's 20pt; footer took the last row's 30pt.
    assert_eq!(t.rows[0].single_row_height, Some(20.0));
    assert_eq!(t.rows[3].single_row_height, Some(30.0));
}

/// A row with height but no marks of its own is still invisible
/// when it displaces nothing — which is exactly a footer row,
/// appended below the last one. The minted cells therefore
/// declare InDesign's default edges when the reference row has
/// no opinion about its own, so the user sees the row.
#[test]
fn minted_cells_declare_visible_edges_when_the_reference_has_none() {
    let mut p = Project::new(document_with_table());
    p.apply(Operation::InsertFooterRow {
        story_id: "Story/t1".into(),
        table_id: "Table/tbl1".into(),
        restore: None,
    })
    .expect("insert footer row");
    let t = table_of(p.document());
    let cell = cell_named(t, 0, 2);
    for (color, weight) in [
        (&cell.top_edge_stroke_color, cell.top_edge_stroke_weight),
        (
            &cell.bottom_edge_stroke_color,
            cell.bottom_edge_stroke_weight,
        ),
        (&cell.left_edge_stroke_color, cell.left_edge_stroke_weight),
        (&cell.right_edge_stroke_color, cell.right_edge_stroke_weight),
    ] {
        assert_eq!(color.as_deref(), Some("Color/Black"));
        assert_eq!(weight, Some(1.0));
    }
}

/// …and when the reference row DOES have an opinion, the minted
/// cell copies it rather than overwriting it with the default.
#[test]
fn minted_cells_copy_the_reference_rows_declared_edges() {
    let mut doc = document_with_table();
    {
        let t = doc.stories[0].story.paragraphs[0].table.as_mut().unwrap();
        for cell in t.cells.iter_mut().filter(|c| c.coords().unwrap().1 == 1) {
            cell.top_edge_stroke_color = Some("Color/Rule".into());
            cell.top_edge_stroke_weight = Some(0.25);
        }
    }
    let mut p = Project::new(doc);
    p.apply(Operation::InsertTableRow {
        story_id: "Story/t1".into(),
        table_id: "Table/tbl1".into(),
        at: 1,
        restore: None,
    })
    .expect("insert row");
    let t = table_of(p.document());
    let cell = cell_named(t, 0, 1);
    assert_eq!(cell.top_edge_stroke_color.as_deref(), Some("Color/Rule"));
    assert_eq!(cell.top_edge_stroke_weight, Some(0.25));
    // The edges the reference left undeclared stay undeclared —
    // the default only fills in for a cell with no opinion at all.
    assert_eq!(cell.bottom_edge_stroke_color, None);
}

/// Now that a minted cell DECLARES its edges, the inverse of a
/// delete has to hand them back — otherwise insert → delete →
/// undo returns a row whose gridlines have silently gone.
#[test]
fn deleting_a_minted_row_and_undoing_restores_its_edges() {
    let mut p = Project::new(document_with_table());
    p.apply(Operation::InsertTableRow {
        story_id: "Story/t1".into(),
        table_id: "Table/tbl1".into(),
        at: 1,
        restore: None,
    })
    .expect("insert row");
    p.apply(Operation::DeleteTableRow {
        story_id: "Story/t1".into(),
        table_id: "Table/tbl1".into(),
        at: 1,
    })
    .expect("delete the row again");
    p.undo().expect("undo the delete");
    let t = table_of(p.document());
    let cell = cell_named(t, 0, 1);
    assert_eq!(cell.top_edge_stroke_color.as_deref(), Some("Color/Black"));
    assert_eq!(cell.top_edge_stroke_weight, Some(1.0));
}

/// `InsertTable` builds its cells from nothing, so there is no
/// sibling to inherit from: they carry the same InDesign default
/// edges, which is the difference between a new table appearing
/// and a new table being a fully-formed invisible grid.
#[test]
fn a_new_table_mints_cells_with_default_edges() {
    let spec = NodeSpec::Table {
        self_id: "Table/new".into(),
        rows: 2,
        cols: 2,
        header_rows: 0,
        footer_rows: 0,
        column_widths: vec![80.0, 80.0],
        row_heights: vec![20.0, 20.0],
        cell: None,
        word: None,
        cell_paragraph: None,
    };
    let table = spec.to_parse_table();
    assert_eq!(table.cells.len(), 4);
    for cell in &table.cells {
        assert_eq!(cell.top_edge_stroke_color.as_deref(), Some("Color/Black"));
        assert_eq!(cell.top_edge_stroke_weight, Some(1.0));
        assert_eq!(cell.right_edge_stroke_weight, Some(1.0));
    }
}

#[test]
fn delete_last_row_is_rejected() {
    let mut doc = document_with_table();
    // Collapse to a single-row table.
    {
        let t = doc.stories[0].story.paragraphs[0].table.as_mut().unwrap();
        t.rows.truncate(1);
        t.cells.retain(|c| matches!(c.coords(), Some((_, 0))));
    }
    let mut p = Project::new(doc);
    let err = p
        .apply(Operation::DeleteTableRow {
            story_id: "Story/t1".into(),
            table_id: "Table/tbl1".into(),
            at: 0,
        })
        .unwrap_err();
    assert!(matches!(err, OperationError::InvalidValue { .. }));
}

#[test]
fn unknown_table_is_node_not_found() {
    let mut p = Project::new(document_with_table());
    let err = p
        .apply(Operation::SetProperty {
            node: NodeId::Table {
                story_id: "Story/t1".into(),
                table_id: "Table/missing".into(),
            },
            path: PropertyPath::AppliedTableStyle,
            value: Value::Text("TableStyle/X".into()),
        })
        .unwrap_err();
    assert!(matches!(err, OperationError::NodeNotFound(_)));
}

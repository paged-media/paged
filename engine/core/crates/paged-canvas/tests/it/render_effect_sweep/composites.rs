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
//! The composite operations (engine ADR 1529) in the sweep: each one's steps
//! are swept above; here it is what they come to together. What marks,
//! names or arranges prints nothing.

use super::*;
use paged_wire::composite_ops as ops;
use paged_wire::Address;

fn address(at: String) -> Address {
    Address::parse(&at).unwrap_or_else(|e| panic!("{at}: {e}"))
}

fn set(m: &mut CanvasModel, at: String, path: &str, value: Value) {
    m.apply_mutation(&Mutation::Set {
        address: address(at),
        path: path.into(),
        value,
    })
    .unwrap_or_else(|e| panic!("{path}: {e:?}"));
}

/// Two overlapping rectangles, the second on top.
fn two(m: &mut CanvasModel) -> Vec<ElementId> {
    [(400.0, 300.0, 460.0, 380.0), (420.0, 320.0, 500.0, 420.0)]
        .map(|b| ElementId::Rectangle(add_rect(m, b)))
        .to_vec()
}

/// A filled and outlined hexagon.
fn hexagon(m: &mut CanvasModel) -> ElementId {
    let color = some_color(m);
    m.apply_mutation(&Mutation::SetDocumentDefaults {
        fill_color: Some(color.clone()),
        stroke_color: Some(color),
        stroke_weight: Some(4.0),
    })
    .expect("set defaults");
    let page_id = first_page(m);
    m.apply_mutation(&Mutation::InsertPolygon(ops::InsertPolygon {
        page_id,
        bounds: [400.0, 300.0, 500.0, 400.0],
        sides: 6,
        star_inset: 0.0,
    }))
    .expect("a hexagon")
    .created_id
    .expect("its id")
}

/// The first letter of the first text, as a range.
fn first_letter(m: &CanvasModel) -> String {
    format!("storyRange:{}@0..1", a_story(m).0)
}

pub(super) fn composite_cases(c: &mut Vec<Case>) {
    text_cases(c);
    shape_cases(c);
    page_cases(c);
    table_cases(c);
}

fn text_cases(c: &mut Vec<Case>) {
    c.push(paints("FormatText", "text", |m| {
        Mutation::FormatText(ops::FormatText {
            story_id: a_story(m).0,
            start: 0,
            end: 2,
            cell: None,
            writes: vec![ops::TextWrite {
                path: "characterFontSize".into(),
                value: Value::Length(Some(40.0)),
                extent: None,
            }],
        })
    }));
    c.push(paints("ClearOverrides", "text", |m| {
        let text = first_letter(m);
        set(
            m,
            text.clone(),
            "characterFontSize",
            Value::Length(Some(40.0)),
        );
        Mutation::ClearOverrides { address: text }
    }));
    c.push(paints("RedefineStyle", "styles-cascade", |m| {
        let text = first_letter(m);
        set(
            m,
            text.clone(),
            "characterFontSize",
            Value::Length(Some(40.0)),
        );
        Mutation::RedefineStyle(ops::RedefineStyle {
            text,
            style: Some(format!("style:paragraph/{}", applied_paragraph_style(m))),
        })
    }));
    c.push(inert(
        "CreateParagraphStyleFrom",
        "text",
        "a paragraph style is a DEFINITION; no paragraph is put in it",
        |m| {
            Mutation::CreateParagraphStyleFrom(ops::CreateParagraphStyleFrom {
                text: first_letter(m),
                name: "Sweep".into(),
                apply: false,
            })
        },
    ));
}

fn shape_cases(c: &mut Vec<Case>) {
    c.push(paints("InsertPolygon", "geometry", |m| {
        let color = some_color(m);
        m.apply_mutation(&Mutation::SetDocumentDefaults {
            fill_color: Some(color),
            stroke_color: None,
            stroke_weight: None,
        })
        .expect("set defaults");
        Mutation::InsertPolygon(ops::InsertPolygon {
            page_id: first_page(m),
            bounds: [400.0, 300.0, 500.0, 400.0],
            sides: 5,
            star_inset: 40.0,
        })
    }));
    c.push(paints("EditAnchors", "geometry", |m| {
        Mutation::EditAnchors(ops::EditAnchors {
            item: hexagon(m),
            anchors: vec![0],
            edit: ops::AnchorEdit::Move([20.0, -30.0]),
        })
    }));
    // Cut at its top corner, the outline ends there instead of turning.
    c.push(paints("CutPathAt", "geometry", |m| {
        let item = hexagon(m);
        let path = m.path_anchors(&item).expect("its path");
        let [a, b, c, d, x, y] = path
            .item_transform
            .unwrap_or([1.0, 0.0, 0.0, 1.0, 0.0, 0.0]);
        let [px, py] = path.anchors[0].anchor;
        Mutation::CutPathAt(ops::CutPathAt {
            item,
            point: [a * px + c * py + x, b * px + d * py + y],
            page: None,
            tolerance: Some(1.0),
        })
    }));
    c.push(paints("MakeClippingMask", "geometry", |m| {
        Mutation::MakeClippingMask { items: two(m) }
    }));
    c.push(paints("ReleaseClippingMask", "geometry", |m| {
        let items = two(m);
        m.apply_mutation(&Mutation::MakeClippingMask {
            items: items.clone(),
        })
        .expect("a mask to release");
        Mutation::ReleaseClippingMask { items }
    }));
    c.push(paints("InsertBarcode", "geometry", |m| {
        Mutation::InsertBarcode(ops::InsertBarcode {
            page_id: first_page(m),
            symbology: "ean13".into(),
            data: "4006381333931".into(),
            quiet_zone: None,
            width: None,
            height: None,
            center: None,
        })
    }));
    c.push(inert(
        "SetTemplateField",
        "geometry",
        "what a template asks of an item is a label on it",
        |m| {
            as_author(m);
            let item = ElementId::Rectangle(rect_ids(m)[0].clone());
            Mutation::SetTemplateField(ops::SetTemplateField {
                item,
                policy: Some(paged_mutate::ItemPolicy {
                    field: Some(paged_mutate::FieldDef::new(
                        "Picture",
                        paged_mutate::TemplateFieldKind::Image,
                    )),
                    ..Default::default()
                }),
            })
        },
    ));
    // The second of the two is hidden: the field shows one at a time.
    c.push(paints("MakeAlternates", "geometry", |m| {
        as_author(m);
        Mutation::MakeAlternates(ops::MakeAlternates {
            items: two(m),
            field: "badge".into(),
        })
    }));
    c.push(inert(
        "MoveSwatchesToGroup",
        "geometry",
        "a colour group is a folder of the Swatches panel",
        |m| {
            Mutation::MoveSwatchesToGroup(ops::MoveSwatchesToGroup {
                swatches: vec![some_color(m)],
                group: None,
                new_group: Some("Sweep group".into()),
            })
        },
    ));
}

fn page_cases(c: &mut Vec<Case>) {
    c.push(inert(
        "CreateGuides",
        "layout",
        "a guide does not print",
        |m| {
            Mutation::CreateGuides(ops::CreateGuides {
                page: first_page(m),
                rows: 2,
                row_gutter: 12.0,
                columns: 3,
                column_gutter: 12.0,
                fit: ops::GuideFit::Page,
            })
        },
    ));
    c.push(paints("ReplaceMaster", "masters", |m| {
        let page = first_page(m);
        let applied = m
            .scene()
            .spreads
            .iter()
            .flat_map(|s| &s.spread.pages)
            .find(|p| p.self_id.as_deref() == Some(page.as_str()))
            .and_then(|p| p.applied_master.clone());
        Mutation::ReplaceMaster(ops::ReplaceMaster {
            master: applied.expect("the first page applies a master"),
            with: None,
            delete: false,
        })
    }));
    c.push(inert(
        "ArrangeArtboards",
        "layout",
        "a page's place on the canvas is where presenters put it; its display list stays page-relative",
        |_| {
            Mutation::ArrangeArtboards(ops::ArrangeArtboards {
                columns: 1,
                spacing: 90.0,
            })
        },
    ));
    c.push(paints("ResizeArtboard", "layout", |m| {
        let (x, y) = m.page_origins_pt()[0];
        Mutation::ResizeArtboard(ops::ResizeArtboard {
            page: first_page(m),
            rect: [x, y, 400.0, 500.0],
        })
    }));
}

fn table_cases(c: &mut Vec<Case>) {
    c.push(paints("MergeCells", "tables", |m| {
        Mutation::MergeCells(ops::MergeCells {
            table_id: first_table(m).1,
            row: 0,
            col: 0,
            rows: 1,
            columns: 2,
            keep: ops::MergedText::All,
        })
    }));
    c.push(paints("DistributeColumns", "tables", |m| {
        let (story_id, table_id) = first_table(m);
        let columns = m
            .scene()
            .stories
            .iter()
            .flat_map(|s| &s.story.paragraphs)
            .filter_map(|p| p.table.as_ref())
            .find(|t| t.self_id.as_deref() == Some(&table_id))
            .map_or(0, |t| t.columns.len());
        for col in 0..columns as u32 {
            m.apply_mutation(&Mutation::SetColumnWidth {
                story_id: story_id.clone(),
                table_id: table_id.clone(),
                col,
                width: Some(if col == 0 { 150.0 } else { 40.0 }),
            })
            .expect("a width");
        }
        Mutation::DistributeColumns { table_id }
    }));
    c.push(paints("RepairConstraint", "geometry", |m| {
        let label = serde_json::json!({ "v": 1, "data": { "constraints": [{
            "id": "row", "kind": "align", "members": two(m), "params": { "edge": "left" },
        }] } });
        m.apply_mutation(&Mutation::SetDocumentMetadata {
            key: paged_canvas::constraints::LABEL.into(),
            value: Some(label.to_string()),
            caller: None,
        })
        .expect("the label");
        Mutation::RepairConstraint {
            constraint_id: "row".into(),
        }
    }));
    c.push(inert(
        "CreateCellStyleFrom",
        "tables",
        "a cell style is a DEFINITION; no cell is put in it",
        |m| {
            Mutation::CreateCellStyleFrom(ops::CreateCellStyleFrom {
                cell: format!("cell:{}/0,0", first_table(m).1),
                name: "Sweep".into(),
                apply_to: Vec::new(),
            })
        },
    ));
}

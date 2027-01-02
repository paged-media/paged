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
use paged_canvas::lookup::{LookupAnswer, LookupQuery};
use paged_wire::artwork_ops as art;
use paged_wire::composite_ops as ops;
use paged_wire::live_paint_ops as paint;
use paged_wire::recipe_ops as recipe;
use paged_wire::vector_ops as draw;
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
pub(super) fn hexagon(m: &mut CanvasModel) -> ElementId {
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
    drawing(c);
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
    c.push(inert(
        "NameArtboard",
        "layout",
        "a name is a label of the page, which the renderer never reads",
        |m| {
            Mutation::NameArtboard(ops::NameArtboard {
                page: first_page(m),
                name: Some("Cover".into()),
            })
        },
    ));
    c.push(paints("AddArtboard", "layout", |_| {
        Mutation::AddArtboard(ops::AddArtboard {
            after: None,
            size: Some([300.0, 200.0]),
            at: None,
            name: None,
        })
    }));
    c.push(paints("OrderArtboard", "layout", |m| {
        Mutation::OrderArtboard(ops::OrderArtboard {
            page: m.page_ids().last().expect("a page").clone(),
            after: None,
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

fn corner(x: f32, y: f32) -> paged_mutate::operation::PathAnchorSpec {
    paged_mutate::operation::PathAnchorSpec {
        anchor: [x, y],
        left: [x, y],
        right: [x, y],
    }
}

/// Two overlapping open paths, painted with a wide line.
fn lines(m: &mut CanvasModel) -> [ElementId; 2] {
    let color = some_color(m);
    m.apply_mutation(&Mutation::SetDocumentDefaults {
        fill_color: None,
        stroke_color: Some(color),
        stroke_weight: Some(6.0),
    })
    .expect("set defaults");
    let page_id = first_page(m);
    [[300.0, 380.0], [420.0, 500.0]].map(|[from, to]| {
        let insert = Mutation::InsertPath {
            page_id: page_id.clone(),
            anchors: vec![corner(from, 420.0), corner(to, 440.0)],
            open: true,
            smooth: false,
        };
        let made = m.apply_mutation(&insert).expect("a line");
        made.created_id.expect("its id")
    })
}

fn drawing(c: &mut Vec<Case>) {
    // The arrowhead is on the other end then.
    c.push(paints("ReversePath", "geometry", |m| {
        let [item, _] = lines(m);
        m.apply_mutation(&Mutation::SetElementProperty {
            element_id: item.clone(),
            path: PropertyPath::FrameStrokeStartArrowhead,
            value: Value::Text("TriangleArrowHead".into()),
        })
        .expect("an arrowhead");
        Mutation::ReversePath { items: vec![item] }
    }));
    c.push(paints("CreateOutlines", "text", |m| {
        let frames = m.scene().spreads.iter().flat_map(|s| &s.spread.text_frames);
        let ids = frames.filter_map(|f| f.self_id.clone().map(ElementId::TextFrame));
        let whole = |id: &ElementId| {
            let text = m.text_outlines(id);
            text.is_some_and(|t| !t.runs.is_empty() && !t.overset && t.thread.is_empty())
        };
        let item = ids
            .into_iter()
            .find(whole)
            .expect("a frame that shows its text");
        Mutation::CreateOutlines { items: vec![item] }
    }));
    c.push(paints("AverageEndpoints", "geometry", |m| {
        Mutation::AverageEndpoints {
            items: lines(m).to_vec(),
        }
    }));
    c.push(paints("MakeCompoundPath", "geometry", |m| {
        Mutation::MakeCompoundPath { items: two(m) }
    }));
    c.push(paints("ReleaseCompoundPath", "geometry", |m| {
        let items = two(m);
        m.apply_mutation(&Mutation::MakeCompoundPath {
            items: items.clone(),
        })
        .expect("a compound path");
        Mutation::ReleaseCompoundPath {
            items: items[..1].to_vec(),
        }
    }));
    c.push(inert(
        "ConvertToPath",
        "geometry",
        "the path is the outline the item was drawn with",
        |m| Mutation::ConvertToPath { items: two(m) },
    ));
    c.push(paints("CutPathsAlong", "geometry", |m| {
        let item = hexagon(m);
        Mutation::CutPathsAlong(draw::CutPathsAlong {
            page: first_page(m),
            line: vec![[290.0, 450.0], [410.0, 450.0]],
            items: vec![item],
        })
    }));
    c.push(paints("ErasePathsAlong", "geometry", |m| {
        let items = lines(m).to_vec();
        Mutation::ErasePathsAlong(draw::ErasePathsAlong {
            page: first_page(m),
            line: vec![[340.0, 400.0], [340.0, 460.0]],
            width: Some(20.0),
            items,
        })
    }));
    c.push(paints("JoinPathsAlong", "geometry", |m| {
        let items = lines(m).to_vec();
        Mutation::JoinPathsAlong(draw::JoinPathsAlong {
            page: first_page(m),
            line: vec![[380.0, 440.0], [420.0, 420.0]],
            tolerance: None,
            items,
        })
    }));
    c.push(paints("BuildShapes", "geometry", |m| {
        Mutation::BuildShapes(draw::BuildShapes {
            items: two(m),
            line: vec![[350.0, 440.0]],
            regions: Vec::new(),
            remove: true,
        })
    }));
    c.push(paints("ReshapePath", "geometry", |m| {
        let [item, _] = lines(m);
        Mutation::ReshapePath(draw::ReshapePath {
            item,
            point: [300.0, 420.0],
            to: [280.0, 380.0],
            radius: None,
            tolerance: None,
        })
    }));
    recipes(c);
}

/// A hexagon beside its mirror image, and the recipe of the two.
fn mirrored(m: &mut CanvasModel) -> (ElementId, String) {
    let item = hexagon(m);
    let mirror = recipe::MakeRepeat {
        items: vec![item.clone()],
        settings: Some(recipe::RepeatSettings {
            kind: Some(recipe::RepeatKind::Mirror),
            ..Default::default()
        }),
        name: None,
    };
    m.apply_mutation(&Mutation::MakeRepeat(mirror))
        .expect("a repeat");
    (item, "rep-1".to_string())
}

fn recipes(c: &mut Vec<Case>) {
    live_paint(c);
    bent_and_in_perspective(c);
    c.push(paints("MakeRepeat", "geometry", |m| {
        Mutation::MakeRepeat(recipe::MakeRepeat {
            items: vec![hexagon(m)],
            settings: None,
            name: None,
        })
    }));
    c.push(paints("MakePattern", "geometry", |m| {
        Mutation::MakePattern(recipe::MakePattern {
            items: vec![hexagon(m)],
            settings: Some(recipe::PatternSettings {
                fit_to_artboard: Some(false),
                ..Default::default()
            }),
            name: None,
        })
    }));
    c.push(paints("MakeBlend", "geometry", |m| {
        Mutation::MakeBlend(recipe::MakeBlend {
            items: two(m),
            spine: None,
            settings: None,
            name: None,
        })
    }));
    c.push(paints("PutObjectsOnPath", "geometry", |m| {
        let [path, _] = lines(m);
        Mutation::PutObjectsOnPath(recipe::PutObjectsOnPath {
            items: vec![hexagon(m)],
            path,
            settings: None,
            name: None,
        })
    }));
    c.push(paints("UpdateRecipe", "geometry", |m| {
        Mutation::UpdateRecipe(Box::new(recipe::UpdateRecipe {
            recipe: mirrored(m).1,
            repeat: Some(recipe::RepeatSettings {
                offset_pt: Some(90.0),
                ..Default::default()
            }),
            ..Default::default()
        }))
    }));
    // The recipe follows what it was made from.
    c.push(paints("UpdateRecipes", "geometry", |m| {
        let (item, id) = mirrored(m);
        m.apply_mutation(&Mutation::SetElementProperty {
            element_id: item,
            path: PropertyPath::FrameOpacity,
            value: Value::Length(Some(30.0)),
        })
        .expect("another look");
        Mutation::UpdateRecipes(recipe::UpdateRecipes {
            recipes: vec![id],
            of: Vec::new(),
        })
    }));
    c.push(paints("ReleaseRecipe", "geometry", |m| {
        Mutation::ReleaseRecipe(recipe::ReleaseRecipe {
            recipe: mirrored(m).1,
            keep_artwork: false,
        })
    }));
    c.push(inert(
        "SavePatternSwatch",
        "geometry",
        "nothing is painted with the new swatch",
        |m| {
            let made = Mutation::MakePattern(recipe::MakePattern {
                items: vec![hexagon(m)],
                settings: Some(recipe::PatternSettings {
                    fit_to_artboard: Some(false),
                    ..Default::default()
                }),
                name: None,
            });
            m.apply_mutation(&made).expect("a pattern");
            Mutation::SavePatternSwatch(recipe::SavePatternSwatch {
                recipe: "pat-1".into(),
                settings: None,
                name: None,
                release: false,
            })
        },
    ));
}

fn live_paint_group(items: Vec<ElementId>, gap_size: f64) -> Mutation {
    Mutation::MakeLivePaint(paint::MakeLivePaint {
        items,
        settings: Some(paint::LivePaintSettings {
            gap_size: Some(gap_size),
        }),
        name: None,
    })
}

fn live_paint(c: &mut Vec<Case>) {
    c.push(inert(
        "MakeLivePaint",
        "geometry",
        "none of its regions is painted yet",
        |m| live_paint_group(two(m), 0.0),
    ));
    c.push(paints("PaintLivePaint", "geometry", |m| {
        let made = live_paint_group(two(m), 0.0);
        m.apply_mutation(&made).expect("a group");
        Mutation::PaintLivePaint(paint::PaintLivePaint {
            recipe: "lp-1".into(),
            faces: vec!["0-1#0".into()],
            fill: Some("Color/Black".into()),
            ..Default::default()
        })
    }));
    // Three sides of a square: its fourth is the gap.
    c.push(paints("CloseLivePaintGap", "geometry", |m| {
        let [line, _] = lines(m);
        let corners = [
            [300.0, 200.0],
            [400.0, 200.0],
            [400.0, 300.0],
            [300.0, 300.0],
        ];
        let insert = Mutation::InsertPath {
            page_id: first_page(m),
            anchors: corners.map(|[x, y]| corner(x, y)).to_vec(),
            open: true,
            smooth: false,
        };
        let open = m.apply_mutation(&insert).expect("a path").created_id;
        let made = live_paint_group(vec![open.expect("its id"), line], 0.0);
        m.apply_mutation(&made).expect("a group");
        let LookupAnswer::LivePaint(facts) = m.lookup(&LookupQuery::LivePaint {
            recipe: "lp-1".into(),
        }) else {
            panic!("a group");
        };
        Mutation::CloseLivePaintGap(paint::CloseLivePaintGap {
            recipe: "lp-1".into(),
            gaps: facts.gaps.iter().take(1).map(|g| g.id.clone()).collect(),
        })
    }));
}

fn bent_and_in_perspective(c: &mut Vec<Case>) {
    fn arched(m: &mut CanvasModel) -> ElementId {
        let item = hexagon(m);
        let bend = Mutation::MakeEnvelope(art::MakeEnvelope {
            items: vec![item.clone()],
            ..Default::default()
        });
        m.apply_mutation(&bend).expect("an envelope");
        item
    }
    fn grid(m: &mut CanvasModel) -> Mutation {
        Mutation::SetPerspectiveGrid(art::SetPerspectiveGrid {
            page: first_page(m),
            kind: Some(2),
            visible: None,
            locked: None,
            active_plane: Some(art::PerspectivePlane::Right),
            handle: None,
            to: None,
        })
    }
    fn put(m: &mut CanvasModel) -> (ElementId, Mutation) {
        let item = hexagon(m);
        let set = grid(m);
        m.apply_mutation(&set).expect("a grid");
        let put = Mutation::PutOnPerspective(art::PutOnPerspective {
            items: vec![item.clone()],
            plane: None,
            from: None,
            to: None,
        });
        (item, put)
    }
    fn on_plane(m: &mut CanvasModel) -> ElementId {
        let (item, put) = put(m);
        m.apply_mutation(&put).expect("on the plane");
        item
    }
    c.push(paints("MakeEnvelope", "geometry", |m| {
        Mutation::MakeEnvelope(art::MakeEnvelope {
            items: vec![hexagon(m)],
            ..Default::default()
        })
    }));
    c.push(inert(
        "ExpandEnvelope",
        "geometry",
        "the path is what the envelope drew",
        |m| Mutation::ExpandEnvelope {
            items: vec![arched(m)],
        },
    ));
    c.push(inert(
        "SetPerspectiveGrid",
        "geometry",
        "the grid is a guide of the editor",
        grid,
    ));
    c.push(paints("PutOnPerspective", "geometry", |m| put(m).1));
    c.push(paints("MoveOnPerspective", "geometry", |m| {
        Mutation::MoveOnPerspective(art::MoveOnPerspective {
            items: vec![on_plane(m)],
            from: [200.0, 300.0],
            to: [260.0, 340.0],
        })
    }));
    c.push(paints("DrawOnPerspective", "geometry", |m| {
        let set = grid(m);
        m.apply_mutation(&set).expect("a grid");
        Mutation::DrawOnPerspective(art::DrawOnPerspective {
            page: first_page(m),
            shape: art::PerspectiveShape::Ellipse,
            from: [320.0, 300.0],
            to: [420.0, 460.0],
            plane: None,
        })
    }));
    c.push(inert(
        "ReleaseFromPerspective",
        "geometry",
        "the artwork stays as it is seen",
        |m| Mutation::ReleaseFromPerspective {
            items: vec![on_plane(m)],
        },
    ));
}

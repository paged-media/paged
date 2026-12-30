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

//! ADR 132 — every non-element row of the catalog's `propertySchemas`
//! is SET through `Mutation::Set`, READ back through `get_property`,
//! and UNDONE, on a real fixture.
//!
//! The rows are the catalog's own (`property_schemas()`), not a list kept
//! here, so a virtual path added to the table is probed on the next run —
//! or this test names it as unprobeable. The element paths have their own
//! gate (`paged-introspect/tests/catalog_apply_parity.rs`).
//!
//! What the three steps prove: the row resolves to an op that exists and
//! accepts the schema's wire form (set), the read twin reads what the op
//! wrote (get), and the resolution kept the op's inverse (undo) — which
//! is the "no second apply path" claim made checkable.

use paged_canvas::{channel::Mutation, CanvasModel, CanvasOptions};
use paged_introspect::schema::{DefaultValue, ValueType, Wire};
use paged_introspect::virtual_paths::{property_schemas, SchemaRow};
use paged_mutate::{GradientStopSpec, Value};
use paged_wire::{ElementId, PageId, StyleFamily, VirtualTarget};

fn fixture(name: &str) -> Vec<u8> {
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../corpus/generated")
        .join(name);
    std::fs::read(&path).unwrap_or_else(|e| panic!("read {}: {e}", path.display()))
}

/// Rows whose op the engine keeps out of the undo log even through a
/// `Set`. The application-state lanes (colour management, proofing, inks,
/// document defaults) log a reversible record when a `Set` resolves to
/// them (v71); the session's view of hidden text (engine ADR 1397) is a
/// view, never saved and never undone, however it is set.
const NOT_UNDOABLE_OPS: &[&str] = &["setHiddenTextView"];

/// Every object kind a row can live on, minted or found in one document.
struct Targets {
    doc: VirtualTarget,
    page: String,
    layer: String,
    master: String,
    story: String,
    field: (String, u32),
    swatch: String,
    spot: String,
    gradient: String,
    color_group: String,
    numbering_list: String,
    styles: Vec<(StyleFamily, String)>,
    section: String,
    guide: String,
    condition: String,
    condition_set: String,
    text_variable: String,
    table: (String, String),
    frame: ElementId,
    group: ElementId,
    /// A text frame holding the probe story, and an empty one to thread
    /// it into (`nextTextFrame` / `previousTextFrame`).
    text_frame: String,
    empty_text_frame: String,
    /// A top-level rectangle on the frame's spread, to mask it with.
    mask_item: String,
    /// A closed four-point path (`points[i].*`; a minted rectangle
    /// carries no point array).
    path_item: ElementId,
}

fn apply(m: &mut CanvasModel, mutation: Mutation) {
    m.apply_mutation(&mutation)
        .unwrap_or_else(|e| panic!("setup {}: {e:?}", mutation.discriminant()));
}

fn build() -> (CanvasModel, Targets) {
    let mut m = CanvasModel::load("vp", &fixture("annual-base.idml"), CanvasOptions::default())
        .expect("load annual-base");
    let scene = m.scene();
    let page = scene
        .spreads
        .iter()
        .find_map(|s| s.spread.pages.first().and_then(|p| p.self_id.clone()))
        .expect("a page");
    let spread = scene.spreads[0].spread.self_id.clone().expect("spread id");
    let layer = scene.designmap.layers[0].self_id.clone();
    let master = scene
        .master_spreads
        .keys()
        .next()
        .cloned()
        .expect("a master");
    let swatch = scene
        .palette
        .colors
        .keys()
        .find(|k| k.starts_with("Color/") && !k.contains("Registration"))
        .cloned()
        .expect("a colour");
    let gradient = scene
        .palette
        .gradients
        .keys()
        .next()
        .cloned()
        .expect("a gradient");
    let color_group = scene
        .palette
        .color_groups
        .keys()
        .next()
        .cloned()
        .expect("a colour group");
    let condition = scene
        .styles
        .conditions
        .keys()
        .next()
        .cloned()
        .expect("condition");
    let condition_set = scene
        .styles
        .condition_sets
        .keys()
        .next()
        .cloned()
        .expect("condition set");
    let text_variable = scene
        .designmap
        .text_variables
        .iter()
        .find(|t| t.variable_type.as_deref() == Some("CustomTextType"))
        .or(scene.designmap.text_variables.first())
        .map(|t| t.self_id.clone())
        .expect("a text variable");
    let pick = |ids: Vec<&String>| ids.into_iter().find(|k| !k.contains("$ID")).cloned();
    let styles = vec![
        (
            StyleFamily::Paragraph,
            pick(scene.styles.paragraph_styles.keys().collect()).expect("pstyle"),
        ),
        (
            StyleFamily::Character,
            pick(scene.styles.character_styles.keys().collect()).expect("cstyle"),
        ),
        (
            StyleFamily::Object,
            pick(scene.styles.object_styles.keys().collect()).expect("ostyle"),
        ),
        (
            StyleFamily::Cell,
            pick(scene.styles.cell_styles.keys().collect()).expect("cellstyle"),
        ),
        (
            StyleFamily::Table,
            pick(scene.styles.table_styles.keys().collect()).expect("tstyle"),
        ),
    ];
    let group = scene
        .spreads
        .iter()
        .find_map(|s| s.spread.groups.first().and_then(|g| g.self_id.clone()));

    // Mint what the fixture lacks, through the engine's own doors.
    let text_frame = m
        .apply_mutation(&Mutation::InsertTextFrame {
            page_id: PageId(page.clone()),
            bounds: (10.0, 10.0, 200.0, 200.0),
        })
        .expect("text frame")
        .created_id
        .expect("its id")
        .raw_id()
        .to_string();
    let story = m
        .scene()
        .stories
        .last()
        .expect("minted story")
        .self_id
        .clone();
    let outcome = m
        .apply_mutation(&Mutation::InsertFrame {
            page_id: PageId(page.clone()),
            bounds: (220.0, 10.0, 300.0, 120.0),
        })
        .expect("graphic frame");
    let frame = outcome.created_id.expect("the frame's id");
    apply(
        &mut m,
        Mutation::InsertText {
            story_id: story.clone(),
            offset: 0,
            text: "Probe text".into(),
            cell: None,
        },
    );
    apply(
        &mut m,
        Mutation::InsertField {
            story_id: story.clone(),
            offset: 0,
            content_offset: None,
            field: paged_mutate::operation::FieldKind::Placeholder {
                plugin: "media.paged.probe".into(),
                key: "k".into(),
                value: Some("v".into()),
            },
        },
    );
    apply(
        &mut m,
        Mutation::InsertTable {
            story_id: story.clone(),
            rows: 2,
            cols: 2,
            header_rows: 0,
            footer_rows: 0,
            column_widths: vec![],
            row_heights: vec![],
            cell: None,
            word: None,
            paragraph: None,
        },
    );
    let table_id = m
        .scene()
        .stories
        .iter()
        .find(|s| s.self_id == story)
        .and_then(|s| s.story.paragraphs.iter().find_map(|p| p.table.as_ref()))
        .and_then(|t| t.self_id.clone())
        .expect("minted table");
    apply(
        &mut m,
        Mutation::CreateNumberingList {
            spec: paged_mutate::NumberingListSpec {
                levels: Default::default(),
                self_id: Some("NumberingList/probe".into()),
                name: Some("Probe".into()),
                continue_across_stories: None,
                continue_across_documents: None,
            },
        },
    );
    apply(
        &mut m,
        Mutation::InsertSection {
            at_page: PageId(page.clone()),
            prefix: None,
            numbering_style: None,
            start_at: None,
        },
    );
    let section = m
        .scene()
        .designmap
        .sections
        .iter()
        .find(|s| s.page_start.as_deref() == Some(page.as_str()))
        .map(|s| s.self_id.clone())
        .expect("minted section");
    apply(
        &mut m,
        Mutation::InsertGuide {
            spread_id: spread.clone(),
            orientation: paged_mutate::operation::GuideOrientationSpec::Vertical,
            position: 50.0,
            page_index: 0,
            spread: false,
        },
    );
    let gi = m.scene().spreads[0].spread.guides.len() - 1;
    let guide = format!("Guide/{spread}/{gi}");
    // A spot ink for the ink-manager rows, a registered profile for the
    // colour-management rows, and a group for `groupTransform`.
    apply(
        &mut m,
        Mutation::CreateSwatch {
            spec: paged_mutate::SwatchSpec {
                self_id: Some("Color/ProbeSpot".into()),
                name: Some("Probe spot".into()),
                space: "CMYK".into(),
                value: vec![0.0, 50.0, 100.0, 0.0],
                model: Some("Spot".into()),
                alternate_space: None,
                alternate_value: vec![],
                tint: None,
                alpha: None,
                pattern: None,
                theme_ref: None,
            },
        },
    );
    let icc = std::fs::read(
        std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../corpus/profiles/default_cmyk.icc"),
    )
    .expect("corpus/profiles/default_cmyk.icc (copy it from a full checkout)");
    m.register_color_profile(PROFILE.into(), icc);
    apply(
        &mut m,
        Mutation::SetProofSetup {
            profile_name: Some(PROFILE.into()),
            simulate_paper_white: false,
            intent: None,
        },
    );
    let second = m
        .apply_mutation(&Mutation::InsertFrame {
            page_id: PageId(page.clone()),
            bounds: (320.0, 10.0, 380.0, 120.0),
        })
        .expect("second frame")
        .created_id
        .expect("its id");
    let grouped = m
        .apply_mutation(&Mutation::CreateGroup {
            member_ids: vec![frame.clone(), second],
            clip: false,
        })
        .expect("group");
    let group = grouped
        .created_id
        .or(group.map(ElementId::Group))
        .expect("a group");
    let frame = m
        .apply_mutation(&Mutation::InsertFrame {
            page_id: PageId(page.clone()),
            bounds: (400.0, 10.0, 480.0, 120.0),
        })
        .expect("ungrouped frame")
        .created_id
        .expect("its id");
    let mask_item = m
        .apply_mutation(&Mutation::InsertFrame {
            page_id: PageId(page.clone()),
            bounds: (400.0, 130.0, 480.0, 240.0),
        })
        .expect("mask frame")
        .created_id
        .expect("its id")
        .raw_id()
        .to_string();
    let corner = |x: f32, y: f32| paged_mutate::operation::PathAnchorSpec {
        anchor: [x, y],
        left: [x, y],
        right: [x, y],
    };
    let path_item = m
        .apply_mutation(&Mutation::InsertPath {
            page_id: PageId(page.clone()),
            anchors: vec![
                corner(300.0, 300.0),
                corner(400.0, 300.0),
                corner(400.0, 400.0),
                corner(300.0, 400.0),
            ],
            open: false,
            smooth: false,
        })
        .expect("path")
        .created_id
        .expect("its id");
    let empty_text_frame = m
        .apply_mutation(&Mutation::InsertTextFrame {
            page_id: PageId(page.clone()),
            bounds: (500.0, 10.0, 600.0, 200.0),
        })
        .expect("empty text frame")
        .created_id
        .expect("its id")
        .raw_id()
        .to_string();
    (
        m,
        Targets {
            doc: VirtualTarget::Doc,
            page,
            layer,
            master,
            story: story.clone(),
            field: (story.clone(), 0),
            swatch,
            spot: "Color/ProbeSpot".into(),
            gradient,
            color_group,
            numbering_list: "NumberingList/probe".into(),
            styles,
            section,
            guide,
            condition,
            condition_set,
            text_variable,
            table: (story, table_id),
            frame,
            group,
            text_frame,
            empty_text_frame,
            mask_item,
            path_item,
        },
    )
}

fn targets_for(row: &SchemaRow, t: &Targets) -> Vec<VirtualTarget> {
    let one = |v: VirtualTarget| vec![v];
    match row.address_kind {
        "doc" => one(t.doc.clone()),
        "page" => one(VirtualTarget::Page {
            page_id: t.page.clone(),
        }),
        "layer" => one(VirtualTarget::Layer {
            layer_id: t.layer.clone(),
        }),
        "master" => one(VirtualTarget::Master {
            master_id: t.master.clone(),
        }),
        "story" => one(VirtualTarget::Story {
            story_id: t.story.clone(),
        }),
        "field" => one(VirtualTarget::Field {
            story_id: t.field.0.clone(),
            offset: t.field.1,
        }),
        "swatch" if matches!(row.path, "convertToProcess" | "inkAliasTo") => {
            one(VirtualTarget::Swatch {
                swatch_id: t.spot.clone(),
            })
        }
        "swatch" => one(VirtualTarget::Swatch {
            swatch_id: t.swatch.clone(),
        }),
        "gradient" => one(VirtualTarget::Gradient {
            gradient_id: t.gradient.clone(),
        }),
        "colorGroup" => one(VirtualTarget::ColorGroup {
            group_id: t.color_group.clone(),
        }),
        "numberingList" => one(VirtualTarget::NumberingList {
            list_id: t.numbering_list.clone(),
        }),
        "section" => one(VirtualTarget::Section {
            section_id: t.section.clone(),
        }),
        "guide" => one(VirtualTarget::Guide {
            guide_id: t.guide.clone(),
        }),
        "condition" => one(VirtualTarget::Condition {
            condition_id: t.condition.clone(),
        }),
        "textVariable" => one(VirtualTarget::TextVariable {
            variable_id: t.text_variable.clone(),
        }),
        "table" => one(VirtualTarget::Table {
            story_id: t.table.0.clone(),
            table_id: t.table.1.clone(),
        }),
        "cell" => one(VirtualTarget::Cell {
            story_id: t.table.0.clone(),
            table_id: t.table.1.clone(),
            row: 0,
            col: 0,
        }),
        // The thread rows live on text frames.
        "frame" if row.path == "nextTextFrame" => one(VirtualTarget::Element {
            element_id: ElementId::TextFrame(t.text_frame.clone()),
        }),
        "frame" if row.path == "previousTextFrame" => one(VirtualTarget::Element {
            element_id: ElementId::TextFrame(t.empty_text_frame.clone()),
        }),
        "frame" if row.path.starts_with("points[") => one(VirtualTarget::Element {
            element_id: t.path_item.clone(),
        }),
        "frame" => one(VirtualTarget::Element {
            element_id: t.frame.clone(),
        }),
        "group" => one(VirtualTarget::Element {
            element_id: t.group.clone(),
        }),
        "style" => t
            .styles
            .iter()
            .filter(|(f, _)| row.applies_to.is_empty() || row.applies_to.contains(&f.as_str()))
            .map(|(family, id)| VirtualTarget::Style {
                family: *family,
                style_id: id.clone(),
            })
            .collect(),
        other => panic!("no target for address kind {other:?} — add one to `Targets`"),
    }
}

fn concrete(path: &str) -> String {
    path.replace("[i]", "[0]")
        .replace("[key]", "[x-paged:media.paged.probe]")
}

/// A value of the row's type that differs from `current`.
fn sample(row: &SchemaRow, current: &Value, t: &Targets) -> Value {
    let ty = &row.value_type;
    // Rows whose value is a document object or a vocabulary the schema
    // cannot know.
    match (row.address_kind, row.path) {
        ("doc", "cmykProfile" | "outputIntentProfile" | "proofProfile") => {
            return Value::Text(PROFILE.into())
        }
        ("doc", "proofSimulatePaperWhite" | "proofIntent") => {
            // meaningful only with proofing on; the build turns it on.
        }
        ("paragraphBulletCharacter", _) | (_, "paragraphBulletCharacter") => {
            return Value::Text("\u{2022}".into())
        }
        ("doc", "activeConditionSet") => return Value::Ref(t.condition_set.clone()),
        ("page", "appliedMaster") => return Value::Ref(t.master.clone()),
        ("swatch", "inkAliasTo") => return Value::Ref(t.swatch.clone()),
        ("swatch", "value" | "alternateValue") => {
            let n = match current {
                Value::Lengths(v) if !v.is_empty() => v.len(),
                _ => 4,
            };
            return Value::Lengths(vec![12.0; n]);
        }
        // Keep the channel count valid: the probe swatch is CMYK, and so
        // is the space written back.
        ("swatch", "space" | "alternateSpace") => return Value::Enum("CMYK".into()),
        ("gradient", "stops") => {
            return Value::GradientStops(vec![
                GradientStopSpec {
                    stop_color: "Color/Black".into(),
                    location_pct: 0.0,
                    midpoint_pct: None,
                    opacity_pct: None,
                    color: None,
                },
                GradientStopSpec {
                    stop_color: t.swatch.clone(),
                    location_pct: 100.0,
                    midpoint_pct: None,
                    opacity_pct: None,
                    color: None,
                },
            ])
        }
        ("colorGroup", "members") => return Value::Text(t.swatch.clone()),
        ("frame", "imageUri") => return Value::Ref("data:,probe".into()),
        ("group", "groupTransform") => {
            return Value::Transform(Some([1.0, 0.0, 0.0, 1.0, 7.0, 5.0]))
        }
        ("style", "name") => return Value::Text("Probe name".into()),
        ("frame", "imageBytes") => return Value::Text(PNG_DATA_URI.into()),
        ("frame", "nextTextFrame") => return Value::Ref(t.empty_text_frame.clone()),
        ("frame", "previousTextFrame") => return Value::Ref(t.text_frame.clone()),
        ("frame", "opacityMask") => return Value::Ref(t.mask_item.clone()),
        ("frame", "points[i].anchor" | "points[i].left" | "points[i].right") => {
            let Value::Lengths(p) = current else {
                panic!("a point reads as [x, y], got {current:?}")
            };
            return Value::Lengths(vec![p[0] + 5.0, p[1] + 7.0]);
        }
        (_, "labels[key]") => return Value::Text(ENVELOPE.into()),
        _ => {}
    }
    let differs = |v: Value| v != *current;
    match ty.kind {
        ValueType::Bool => Value::Bool(!matches!(current, Value::Bool(true))),
        ValueType::Enum => {
            let pick = ty
                .members
                .iter()
                .find(|m| differs(Value::Text((**m).to_string())))
                .expect("an enum with one member");
            Value::Enum((*pick).to_string())
        }
        ValueType::Color => {
            let c = if differs(Value::ColorRef(Some("Color/Black".into())))
                && differs(Value::Text("Color/Black".into()))
            {
                "Color/Black"
            } else {
                t.swatch.as_str()
            };
            match row.wire {
                Wire::ColorRef => Value::ColorRef(Some(c.into())),
                _ => Value::Text(c.into()),
            }
        }
        ValueType::Ref => {
            let id = match ty.to {
                Some(paged_introspect::schema::RefKind::CellStyle) => t
                    .styles
                    .iter()
                    .find(|(f, _)| *f == StyleFamily::Cell)
                    .map(|(_, id)| id.clone())
                    .unwrap(),
                Some(paged_introspect::schema::RefKind::Swatch) => t.swatch.clone(),
                Some(paged_introspect::schema::RefKind::Master) => t.master.clone(),
                _ => "probe".into(),
            };
            Value::Ref(id)
        }
        ValueType::Text => Value::Text("probe".into()),
        // A span stays inside the probe's 2 × 2 table (finding SCR-8: a
        // span past the edge is refused).
        ValueType::Number if matches!(row.path, "rowSpan" | "columnSpan") => Value::Number(2.0),
        ValueType::Number | ValueType::Length => {
            let lo = row.range.as_ref().and_then(|r| r.min).unwrap_or(0.0);
            let hi = row.range.as_ref().and_then(|r| r.max).unwrap_or(500.0);
            let mut n = match row.default {
                Some(DefaultValue::Number(d)) => d + 1.0,
                _ => lo.max(0.0) + 3.0,
            };
            if n > hi {
                n = lo.max(hi - 1.0);
            }
            if differs(Value::Length(Some(n as f32))) {
                Value::Number(n)
            } else {
                Value::Number((n + 1.0).min(hi))
            }
        }
        ValueType::Bounds => Value::Bounds([0.0, 0.0, 700.0, 500.0]),
        ValueType::List if row.wire == Wire::TabStops => {
            Value::TabStops(vec![paged_mutate::operation::TabStopSpec {
                position: 36.0,
                alignment: Some("LeftAlign".into()),
                alignment_character: None,
                leader: None,
            }])
        }
        // Engine ADR 1011 — a page's place on the canvas, `[x, y]` pt.
        ValueType::List if row.path == "pageCanvasOrigin" => Value::Lengths(vec![900.0, 40.0]),
        // Engine ADR 1342 — the rulers' zero point, `[x, y]` pt.
        ValueType::List if row.path == "documentZeroPoint" => Value::Lengths(vec![10.0, 20.0]),
        ValueType::Transform => Value::Transform(Some([1.0, 0.0, 0.0, 1.0, 3.0, 4.0])),
        ValueType::Struct if row.wire == Wire::SwatchColor => {
            Value::SwatchColor(paged_mutate::SwatchColorSpec {
                space: "CMYK".into(),
                value: vec![10.0, 20.0, 30.0, 40.0],
                // the read twin reports the whole colour, model included
                model: Some("Process".into()),
                tint: None,
            })
        }
        // Engine ADR 1398 — the gradient feather of one effect target.
        ValueType::Struct if row.wire == Wire::GradientFeather => {
            Value::GradientFeather(Some(paged_mutate::operation::GradientFeatherSpec {
                gradient_type: Some("Linear".into()),
                start_point: None,
                end_point: None,
                angle_deg: Some(30.0),
                stops: Vec::new(),
            }))
        }
        _ => panic!(
            "{} {}: no sample for {:?}",
            row.address_kind, row.path, ty.kind
        ),
    }
}

/// A plugin-metadata label value: the engine checks the JSON envelope.
const PROFILE: &str = "Probe CMYK";

const ENVELOPE: &str = r#"{"v":1,"data":{"probe":1}}"#;

/// A 1×1 PNG, as the `imageBytes` row reads it back.
const PNG_DATA_URI: &str = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

/// Compare a read against what was written, through the wire forms the
/// typed values normalise to.
fn same(written: &Value, read: &Value) -> bool {
    let norm = |v: &Value| -> Value {
        match v.normalized().into_owned() {
            Value::ColorRef(Some(s)) => Value::Text(s),
            Value::ColorRef(None) | Value::Length(None) => Value::Text(String::new()),
            other => other,
        }
    };
    let (w, r) = (norm(written), norm(read));
    if w == r {
        return true;
    }
    // A count the engine keeps as text ("4" — the span split count also
    // takes "All") reads back as the string of the number.
    matches!((&w, &r), (Value::Length(Some(n)), Value::Text(s)) if s.parse::<f32>().ok() == Some(*n))
}

#[test]
fn every_virtual_row_sets_reads_back_and_undoes() {
    let rows: Vec<SchemaRow> = property_schemas()
        .into_iter()
        .filter(|r| r.virtual_op.is_some() && r.access == "readWrite")
        .collect();
    assert!(rows.len() >= 120, "only {} virtual rows", rows.len());
    let mut failures = Vec::new();
    let mut probed = 0usize;
    for row in &rows {
        let (mut m, t) = build();
        let path = concrete(row.path);
        for target in targets_for(row, &t) {
            let label = format!("{} {} on {target:?}", row.address_kind, path);
            // Editor ADR 309 — a mask's options need a mask to edit.
            if row.address_kind == "frame"
                && path.starts_with("opacityMask")
                && path != "opacityMask"
            {
                let mask = Mutation::Set {
                    address: target.clone().into(),
                    path: "opacityMask".into(),
                    value: Value::Ref(t.mask_item.clone()),
                };
                if let Err(e) = m.apply_mutation(&mask) {
                    failures.push(format!("{label}: make the mask: {e:?}"));
                    continue;
                }
            }
            let before = match m.get_property(&target, &path) {
                Ok(v) => v,
                Err(e) => {
                    failures.push(format!("{label}: read before: {e}"));
                    continue;
                }
            };
            let value = sample(row, &before, &t);
            let set = Mutation::Set {
                address: target.clone().into(),
                path: path.clone(),
                value: value.clone(),
            };
            if let Err(e) = m.apply_mutation(&set) {
                failures.push(format!("{label}: set {value:?}: {e:?}"));
                continue;
            }
            match m.get_property(&target, &path) {
                Ok(read) if same(&value, &read) => {}
                Ok(read) => {
                    failures.push(format!("{label}: wrote {value:?}, read {read:?}"));
                    continue;
                }
                Err(e) => {
                    failures.push(format!("{label}: read after: {e}"));
                    continue;
                }
            }
            let op = row.virtual_op.as_ref().map(|v| v.op).unwrap_or_default();
            if !NOT_UNDOABLE_OPS.contains(&op) {
                m.undo();
                let after_undo = m.get_property(&target, &path);
                if !after_undo.as_ref().is_ok_and(|v| same(&before, v)) {
                    failures.push(format!("{label}: undo left {after_undo:?}, was {before:?}"));
                    continue;
                }
            }
            probed += 1;
        }
    }
    assert!(
        failures.is_empty(),
        "{} of the virtual rows failed set/get/undo:\n  {}",
        failures.len(),
        failures.join("\n  ")
    );
    assert!(
        probed >= rows.len(),
        "probed {probed} of {} rows",
        rows.len()
    );
}

#[test]
fn a_set_inside_a_batch_takes_a_handle_and_is_one_undo_step() {
    let (mut m, t) = build();
    let swatch = VirtualTarget::Swatch {
        swatch_id: t.swatch.clone(),
    };
    let before_tint = m.get_property(&swatch, "tint").unwrap();
    let page = t.page.clone();
    let batch = Mutation::Batch {
        ops: vec![
            Mutation::InsertTextFrame {
                page_id: PageId(page),
                bounds: (300.0, 10.0, 400.0, 200.0),
            },
            Mutation::BindCreated { handle: "f".into() },
            Mutation::Set {
                // A whole-address handle: the bound kind wins.
                address: paged_wire::Address::parse("$h:f").unwrap(),
                path: "frameFillColor".into(),
                value: Value::ColorRef(Some("Color/Black".into())),
            },
            // Two Sets on one swatch: the second must merge against the
            // first, not against the pre-batch spec.
            Mutation::Set {
                address: swatch.clone().into(),
                path: "tint".into(),
                value: Value::Number(40.0),
            },
            Mutation::Set {
                address: swatch.clone().into(),
                path: "name".into(),
                value: Value::Text("Batch probe".into()),
            },
        ],
        label: None,
    };
    let frames_before = m
        .scene()
        .spreads
        .iter()
        .map(|s| s.spread.text_frames.len())
        .sum::<usize>();
    m.apply_mutation(&batch).expect("batch");
    assert_eq!(
        m.get_property(&swatch, "tint").unwrap(),
        Value::Length(Some(40.0))
    );
    assert_eq!(
        m.get_property(&swatch, "name").unwrap(),
        Value::Text("Batch probe".into())
    );
    m.undo().expect("one undo");
    assert_eq!(m.get_property(&swatch, "tint").unwrap(), before_tint);
    let frames_after = m
        .scene()
        .spreads
        .iter()
        .map(|s| s.spread.text_frames.len())
        .sum::<usize>();
    assert_eq!(frames_before, frames_after, "the whole batch is one step");
}

#[test]
fn the_schema_refuses_what_it_does_not_describe() {
    let (mut m, t) = build();
    let story_range = VirtualTarget::Element {
        element_id: ElementId::StoryRange {
            story_id: t.story.clone(),
            start: 0,
            end: 3,
            cell: None,
            paragraph: None,
        },
    };
    let refuse = |m: &mut CanvasModel, address: &VirtualTarget, path: &str, value: Value| {
        let r = m.apply_mutation(&Mutation::Set {
            address: address.clone().into(),
            path: path.into(),
            value,
        });
        assert!(r.is_err(), "{path} accepted a value its schema refuses");
    };
    refuse(
        &mut m,
        &story_range,
        "paragraphJustification",
        Value::Enum("Middle".into()),
    );
    refuse(
        &mut m,
        &t.doc.clone(),
        "documentBleedTop",
        Value::Bool(true),
    );
    refuse(
        &mut m,
        &VirtualTarget::Layer {
            layer_id: t.layer.clone(),
        },
        "frameOpacity",
        Value::Number(10.0),
    );
    refuse(
        &mut m,
        &VirtualTarget::Swatch {
            swatch_id: t.swatch.clone(),
        },
        "tint",
        Value::Number(140.0),
    );
    // …and the typed forms are taken where the old ones were.
    m.apply_mutation(&Mutation::Set {
        address: story_range.clone().into(),
        path: "paragraphJustification".into(),
        value: Value::Enum("CenterAlign".into()),
    })
    .expect("an enum member applies");
    m.apply_mutation(&Mutation::Set {
        address: story_range.into(),
        path: "characterFontSize".into(),
        value: Value::Number(18.0),
    })
    .expect("a Number applies on a length path");
}

#[test]
fn a_native_label_is_readable_whatever_its_namespace() {
    let (mut m, t) = build();
    let frame = VirtualTarget::Element {
        element_id: t.frame.clone(),
    };
    // Written the only way a script may (x-paged:), read back through the
    // same path…
    m.apply_mutation(&Mutation::Set {
        address: frame.clone().into(),
        path: "labels[x-paged:media.paged.probe]".into(),
        value: Value::Text(ENVELOPE.into()),
    })
    .expect("x-paged label");
    assert_eq!(
        m.get_property(&frame, "labels[x-paged:media.paged.probe]")
            .unwrap(),
        Value::Text(ENVELOPE.into())
    );
    // …and a native key cannot be written, but an absent one reads null.
    assert!(m
        .apply_mutation(&Mutation::Set {
            address: frame.clone().into(),
            path: "labels[Label]".into(),
            value: Value::Text("x".into()),
        })
        .is_err());
    assert_eq!(
        m.get_property(&frame, "labels[Label]").unwrap(),
        Value::Length(None)
    );
}

/// v71 — a `Set` is one undo step whatever op it resolves to. The colour
/// settings (and the other application-state lanes) are not logged when
/// written by their own mutation, but a `Set` promises its caller one
/// step: the write must undo, and redo, as one.
#[test]
fn a_set_of_colour_settings_is_one_undo_step() {
    let (mut m, t) = build();
    let before = m.get_property(&t.doc, "renderingIntent").unwrap();
    let log = m.applied_log_len();
    let next = if before == Value::Text("Perceptual".into()) {
        "Saturation"
    } else {
        "Perceptual"
    };
    m.apply_mutation(&Mutation::Set {
        address: t.doc.clone().into(),
        path: "renderingIntent".into(),
        value: Value::Enum(next.into()),
    })
    .expect("set renderingIntent");
    assert_eq!(
        m.get_property(&t.doc, "renderingIntent").unwrap(),
        Value::Text(next.into())
    );
    assert_eq!(m.applied_log_len(), log + 1, "the write is one undo step");
    m.undo().expect("undo");
    assert_eq!(
        m.get_property(&t.doc, "renderingIntent").unwrap(),
        before,
        "undo restores the colour settings"
    );
    m.redo().expect("redo");
    assert_eq!(
        m.get_property(&t.doc, "renderingIntent").unwrap(),
        Value::Text(next.into())
    );
}

/// A cell answers `cellFillTint` (`null`: no tint of its own — its
/// style's, else the swatch at 100 %), stores a write and undoes it: the
/// `<Cell FillTint>` is modelled (ADR 152).
#[test]
fn a_cell_answers_its_fill_tint() {
    let (mut m, t) = build();
    let cell = VirtualTarget::Cell {
        story_id: t.table.0.clone(),
        table_id: t.table.1.clone(),
        row: 0,
        col: 0,
    };
    let before = m.get_property(&cell, "cellFillTint");
    assert!(before.is_ok(), "cellFillTint on a cell: {before:?}");
    m.apply_mutation(&Mutation::Set {
        address: cell.clone().into(),
        path: "cellFillTint".into(),
        value: Value::Number(40.0),
    })
    .expect("set cellFillTint");
    let after = m.get_property(&cell, "cellFillTint").unwrap();
    assert!(
        matches!(after, Value::Number(n) if (n - 40.0).abs() < 1e-6)
            || matches!(after, Value::Length(Some(n)) if (n - 40.0).abs() < 1e-6),
        "read back {after:?}"
    );
    m.undo().expect("undo");
    assert_eq!(m.get_property(&cell, "cellFillTint"), before);
}

/// v71 polish — the schema says a nullable row clears with `null`, so the
/// wire takes `{ type, value: null }` for every nullable text-carried row
/// kind (text, enum, ref), and it does EXACTLY what the empty string (the
/// engine's "no override") does: same outcome, same read-back. And every
/// non-element nullable row does clear.
#[test]
fn null_clears_every_nullable_text_enum_and_ref_row() {
    let kinds = [
        "doc",
        "page",
        "layer",
        "master",
        "story",
        "field",
        "swatch",
        "gradient",
        "colorGroup",
        "numberingList",
        "section",
        "guide",
        "condition",
        "textVariable",
        "table",
        "cell",
        "frame",
        "group",
        "style",
    ];
    let rows: Vec<SchemaRow> = property_schemas()
        .into_iter()
        .filter(|r| {
            r.access == "readWrite"
                && r.nullable
                && r.wire == Wire::Text
                && matches!(
                    r.value_type.kind,
                    ValueType::Text | ValueType::Enum | ValueType::Ref
                )
                && kinds.contains(&r.address_kind)
        })
        .collect();
    let mut by_kind = std::collections::BTreeMap::<&str, usize>::new();
    let mut failures = Vec::new();
    let (mut m, t) = build();
    for row in &rows {
        let path = concrete(row.path);
        for target in targets_for(row, &t) {
            let address: paged_wire::Address = target.clone().into();
            let tag = match row.value_type.kind {
                ValueType::Enum => "enum",
                ValueType::Ref => "ref",
                _ => "text",
            };
            // Apply, read back, undo: the outcome of one clear.
            let mut clear = |value: serde_json::Value| -> Result<String, String> {
                let json = serde_json::json!({
                    "op": "set",
                    "args": { "address": address.to_string(), "path": path, "value": value }
                });
                let set: Mutation = serde_json::from_value(json)
                    .map_err(|e| format!("the wire refused it: {e}"))?;
                // A value the row already has leaves no undo step (engine
                // ADR 1520): undo what this write made, nothing before it.
                let steps = m.applied_log_len();
                m.apply_mutation(&set)
                    .map_err(|e| format!("apply: {e:?}"))?;
                let read = m.get_property(&target, &path);
                if m.applied_log_len() > steps {
                    m.undo();
                }
                read.map(|v| format!("{v:?}"))
                    .map_err(|e| format!("read: {e}"))
            };
            let empty = clear(serde_json::json!({ "type": "text", "value": "" }));
            for ty in ["text", tag] {
                let label = format!("{} {path} {{type:{ty},value:null}}", row.address_kind);
                let null = clear(serde_json::json!({ "type": ty, "value": null }));
                if null.as_ref().is_err_and(|e| e.starts_with("the wire")) {
                    failures.push(format!("{label}: {}", null.unwrap_err()));
                    continue;
                }
                if null != empty {
                    failures.push(format!("{label}: null gave {null:?}, \"\" gave {empty:?}"));
                    continue;
                }
                if row.virtual_op.is_some() {
                    if let Err(e) = &null {
                        failures.push(format!("{label}: a nullable row does not clear: {e}"));
                        continue;
                    }
                }
                *by_kind.entry(tag).or_default() += 1;
            }
        }
    }
    assert!(
        failures.is_empty(),
        "{} null clears failed:\n  {}",
        failures.len(),
        failures.join("\n  ")
    );
    for k in ["text", "enum", "ref"] {
        assert!(
            by_kind.get(k).copied().unwrap_or(0) > 0,
            "no nullable {k} row probed: {by_kind:?}"
        );
    }
}

/// The four bindable gaps closed in v71: a `null` on a thread link, a mask
/// or the content is a real clear (the op the row names as `clearOp`, or
/// an empty payload), not a refusal, and each clear is one undo step.
#[test]
fn null_unlinks_releases_and_clears_content() {
    let (mut m, t) = build();
    let set = |m: &mut CanvasModel, target: &VirtualTarget, path: &str, value: Value| {
        m.apply_mutation(&Mutation::Set {
            address: target.clone().into(),
            path: path.into(),
            value,
        })
        .unwrap_or_else(|e| panic!("{path}: {e:?}"));
    };
    let get = |m: &CanvasModel, target: &VirtualTarget, path: &str| {
        m.get_property(target, path)
            .unwrap_or_else(|e| panic!("{path}: {e}"))
    };
    let none = Value::Text(String::new());

    // Threads: link through `nextTextFrame`, read it from both ends,
    // unlink through `previousTextFrame: null`.
    let head = VirtualTarget::Element {
        element_id: ElementId::TextFrame(t.text_frame.clone()),
    };
    let tail = VirtualTarget::Element {
        element_id: ElementId::TextFrame(t.empty_text_frame.clone()),
    };
    // An address names the frame as well as its bare id.
    set(
        &mut m,
        &head,
        "nextTextFrame",
        Value::Ref(format!("textFrame:{}", t.empty_text_frame)),
    );
    assert_eq!(
        get(&m, &head, "nextTextFrame"),
        Value::Text(t.empty_text_frame.clone())
    );
    assert_eq!(
        get(&m, &tail, "previousTextFrame"),
        Value::Text(t.text_frame.clone())
    );
    let log = m.applied_log_len();
    set(&mut m, &tail, "previousTextFrame", Value::Length(None));
    assert_eq!(m.applied_log_len(), log + 1, "an unlink is one step");
    assert_eq!(get(&m, &head, "nextTextFrame"), none);
    assert_eq!(get(&m, &tail, "previousTextFrame"), none);
    m.undo().expect("undo the unlink");
    assert_eq!(
        get(&m, &head, "nextTextFrame"),
        Value::Text(t.empty_text_frame.clone())
    );
    // A thread target must be a text frame.
    assert!(m
        .apply_mutation(&Mutation::Set {
            address: head.clone().into(),
            path: "nextTextFrame".into(),
            value: Value::Ref(t.mask_item.clone()),
        })
        .is_err());

    // Mask: apply, then `null` releases.
    let frame = VirtualTarget::Element {
        element_id: t.frame.clone(),
    };
    set(
        &mut m,
        &frame,
        "opacityMask",
        Value::Ref(format!("rectangle:{}", t.mask_item)),
    );
    assert_eq!(
        get(&m, &frame, "opacityMask"),
        Value::Text(t.mask_item.clone())
    );
    set(&mut m, &frame, "opacityMask", Value::Length(None));
    assert_eq!(get(&m, &frame, "opacityMask"), none);
    m.undo().expect("undo the release");
    assert_eq!(
        get(&m, &frame, "opacityMask"),
        Value::Text(t.mask_item.clone())
    );

    // Content: bytes in, `null` clears, and anything that is not base64
    // is refused before it reaches the op.
    set(
        &mut m,
        &frame,
        "imageBytes",
        Value::Text(PNG_DATA_URI.into()),
    );
    assert_eq!(
        get(&m, &frame, "imageBytes"),
        Value::Text(PNG_DATA_URI.into())
    );
    set(&mut m, &frame, "imageBytes", Value::Length(None));
    assert_eq!(get(&m, &frame, "imageBytes"), none);
    assert!(m
        .apply_mutation(&Mutation::Set {
            address: frame.clone().into(),
            path: "imageBytes".into(),
            value: Value::Text("data:image/png;base64,***".into()),
        })
        .is_err());

    // Points: an index past the path is not found, a point is two numbers.
    let path = VirtualTarget::Element {
        element_id: t.path_item.clone(),
    };
    assert!(m.get_property(&path, "points[99].anchor").is_err());
    assert!(m
        .apply_mutation(&Mutation::Set {
            address: path.clone().into(),
            path: "points[0].anchor".into(),
            value: Value::Lengths(vec![1.0, 2.0, 3.0]),
        })
        .is_err());
    set(
        &mut m,
        &path,
        "points[1].curveType",
        Value::Enum("Smooth".into()),
    );
    assert_eq!(
        get(&m, &path, "points[1].curveType"),
        Value::Text("Smooth".into())
    );
}

/// Extensions ADR 332 — every derived row reads, on its target, what the
/// collection the plugin SDK used to read it from reports, and a `Set`
/// on one is refused as read-only.
#[test]
fn every_derived_row_reads_what_its_collection_reports() {
    use paged_introspect::virtual_paths::DERIVED_PATHS;
    let (mut m, t) = build();
    let spread = m.spreads().into_iter().next().expect("a spread");
    let page = m
        .pages()
        .into_iter()
        .find(|p| p.self_id == t.page)
        .expect("the page");
    let master = m
        .master_pages()
        .into_iter()
        .find(|p| p.self_id == t.master)
        .expect("the master");
    let story = m
        .stories()
        .into_iter()
        .find(|s| s.self_id == t.story)
        .expect("the story");
    let swatch = m
        .swatches()
        .into_iter()
        .find(|s| s.self_id == t.swatch)
        .expect("the swatch");
    let n = |n: u32| Value::Length(Some(n as f32));
    let spread_target = VirtualTarget::Spread {
        spread_id: spread.self_id.clone(),
    };
    let story_target = VirtualTarget::Story {
        story_id: t.story.clone(),
    };
    let table_target = VirtualTarget::Table {
        story_id: t.table.0.clone(),
        table_id: t.table.1.clone(),
    };
    let mut checked = 0usize;
    for row in DERIVED_PATHS {
        let (target, want): (VirtualTarget, Option<Value>) = match (row.address_kind, row.path) {
            ("doc", "pageCount") => (t.doc.clone(), Some(n(m.pages().len() as u32))),
            ("page", "index") => (
                VirtualTarget::Page {
                    page_id: t.page.clone(),
                },
                Some(n(page.index)),
            ),
            ("spread", "label") => (
                spread_target.clone(),
                Some(Value::Text(spread.label.clone())),
            ),
            ("spread", "pageCount") => (spread_target.clone(), Some(n(spread.page_count))),
            ("master", "label") => (
                VirtualTarget::Master {
                    master_id: t.master.clone(),
                },
                Some(Value::Text(master.label.clone())),
            ),
            ("master", "pageCount") => (
                VirtualTarget::Master {
                    master_id: t.master.clone(),
                },
                Some(n(master.page_count)),
            ),
            ("story", "characterCount") => (story_target.clone(), Some(n(story.character_count))),
            ("story", "paragraphCount") => (story_target.clone(), Some(n(story.paragraph_count))),
            ("story", "overset") => (story_target.clone(), Some(Value::Bool(story.overset))),
            ("swatch", "swatchKind") => (
                VirtualTarget::Swatch {
                    swatch_id: t.swatch.clone(),
                },
                Some(Value::Text(swatch.kind.clone())),
            ),
            ("table", _) => (table_target.clone(), None),
            // Engine ADR 1348 — a cell's text and its story.
            ("cell", _) => (
                VirtualTarget::Cell {
                    story_id: t.table.0.clone(),
                    table_id: t.table.1.clone(),
                    row: 0,
                    col: 0,
                },
                None,
            ),
            // A frame that places no PDF reads no page count (ADR 1003;
            // `placed_pdf_page.rs` reads one that does).
            ("frame", "pdfPageCount") => (
                VirtualTarget::Element {
                    element_id: t.frame.clone(),
                },
                Some(Value::Length(None)),
            ),
            // Engine ADR 1322 — what an item, a page and a story are part
            // of: the reads the frame chain and the geometry report.
            ("story", "frames") => {
                let chain: Vec<String> = m
                    .frame_chain(&t.story)
                    .into_iter()
                    .map(|l| l.frame_id)
                    .collect();
                (story_target.clone(), Some(Value::Text(chain.join(" "))))
            }
            ("frame", "story" | "frameText" | "overflows") => {
                let link = m
                    .frame_chain(&t.story)
                    .into_iter()
                    .last()
                    .expect("the story has a frame");
                let target = VirtualTarget::Element {
                    element_id: paged_wire::ElementId::TextFrame(link.frame_id.clone()),
                };
                let want = match row.path {
                    "story" => Some(Value::Text(t.story.clone())),
                    "overflows" => Some(Value::Bool(link.overflow)),
                    _ => None,
                };
                (target, want)
            }
            // Engine ADR 1397 — the paint of the text a frame shows needs
            // that text laid out: probed on a document with its font, read
            // and written back as it was.
            ("frame", "frameTextFillColor" | "frameTextFillTint") => {
                let mut text = crate::core_gaps::model();
                let target = VirtualTarget::Element {
                    element_id: paged_wire::ElementId::TextFrame("tf".into()),
                };
                let label = format!("{} {}", row.address_kind, row.path);
                let read = text
                    .get_property(&target, row.path)
                    .unwrap_or_else(|e| panic!("{label}: {e}"));
                text.apply_mutation(&Mutation::Set {
                    address: target.clone().into(),
                    path: row.path.to_string(),
                    value: read.clone(),
                })
                .unwrap_or_else(|e| panic!("{label}: {e:?}"));
                assert_eq!(
                    text.get_property(&target, row.path).expect("read back"),
                    read,
                    "{label}"
                );
                checked += 1;
                continue;
            }
            ("frame", "page") => {
                let page = m
                    .element_geometry(std::slice::from_ref(&t.frame))
                    .into_iter()
                    .next()
                    .and_then(|g| g.page_id)
                    .map_or(Value::Length(None), |p| Value::Text(p.0));
                (
                    VirtualTarget::Element {
                        element_id: t.frame.clone(),
                    },
                    Some(page),
                )
            }
            // Engine ADR 1340 — an item's spread and the group holding it
            // (the probe's frame is on a page, in no group).
            ("frame", "spread") => {
                let spread = m
                    .element_geometry(std::slice::from_ref(&t.frame))
                    .into_iter()
                    .next()
                    .and_then(|g| g.spread_id)
                    .map_or(Value::Length(None), Value::Text);
                (
                    VirtualTarget::Element {
                        element_id: t.frame.clone(),
                    },
                    Some(spread),
                )
            }
            ("frame", "group") => (
                VirtualTarget::Element {
                    element_id: t.frame.clone(),
                },
                Some(Value::Length(None)),
            ),
            // Engine ADR 1342 — the path's bounds grown by the stroke
            // outside it: the probe's frame has none.
            ("frame", "visibleBounds") => {
                let props = m.element_read_properties(&t.frame).expect("the frame");
                let bounds = props
                    .entries
                    .into_iter()
                    .find(|e| e.path == paged_mutate::PropertyPath::FrameBounds)
                    .and_then(|e| e.value);
                (
                    VirtualTarget::Element {
                        element_id: t.frame.clone(),
                    },
                    bounds,
                )
            }
            ("page", "spread" | "name") => (
                VirtualTarget::Page {
                    page_id: t.page.clone(),
                },
                Some(Value::Text(if row.path == "name" {
                    page.name.clone()
                } else {
                    page.spread_id.clone().unwrap_or_default()
                })),
            ),
            ("style", "basedOn") => {
                // Every family's definition answers it; probed on each.
                for (family, id) in &t.styles {
                    let target = VirtualTarget::Style {
                        family: *family,
                        style_id: id.clone(),
                    };
                    let collection = match family {
                        StyleFamily::Paragraph => paged_mutate::StyleCollection::Paragraph,
                        StyleFamily::Character => paged_mutate::StyleCollection::Character,
                        StyleFamily::Object => paged_mutate::StyleCollection::Object,
                        StyleFamily::Cell => paged_mutate::StyleCollection::Cell,
                        StyleFamily::Table => paged_mutate::StyleCollection::Table,
                    };
                    let want = m
                        .style_properties(collection, id)
                        .and_then(|p| p.based_on)
                        .unwrap_or_default();
                    assert_eq!(
                        m.get_property(&target, "basedOn"),
                        Ok(Value::Text(want)),
                        "{family:?} basedOn"
                    );
                }
                let (family, id) = t.styles.first().expect("a style");
                (
                    VirtualTarget::Style {
                        family: *family,
                        style_id: id.clone(),
                    },
                    None,
                )
            }
            other => panic!("derived row {other:?} has no probe here"),
        };
        let label = format!("{} {}", row.address_kind, row.path);
        let read = m
            .get_property(&target, row.path)
            .unwrap_or_else(|e| panic!("{label}: {e}"));
        if let Some(want) = want {
            assert_eq!(read, want, "{label}");
        }
        let set = Mutation::Set {
            address: target.clone().into(),
            path: row.path.to_string(),
            value: read.clone(),
        };
        // Engine ADRs 1345 and 1348 — a written derived row (the text a
        // frame shows, a cell's text) takes its own value back.
        if !row.schema.read_only {
            m.apply_mutation(&set)
                .unwrap_or_else(|e| panic!("{label}: {e:?}"));
            checked += 1;
            continue;
        }
        let refused = m.apply_mutation(&set).expect_err(&label);
        assert!(
            format!("{refused:?}").contains("read-only"),
            "{label}: {refused:?}"
        );
        checked += 1;
    }
    assert_eq!(checked, DERIVED_PATHS.len());
    // Edit state is not a document property: the doc has no `dirty` row.
    assert!(m.get_property(&t.doc, "dirty").is_err());
}

/// Extensions ADR 332 — the reserved `content` path: a story's text and a
/// range's read; a write replaces the characters (paragraphs split on
/// `\n`) in one undo step; `null` empties them. The probe story ends in
/// an empty paragraph, which sits past its last character: a text write
/// cannot address it (offsets count characters, not paragraph marks), so
/// it stays — what the SDK's `deleteRange` + `insertText` did before.
#[test]
fn content_reads_writes_and_undoes_as_one_step() {
    let (mut m, t) = build();
    let story = VirtualTarget::Story {
        story_id: t.story.clone(),
    };
    let before = m.get_property(&story, "content").expect("content");
    assert_eq!(m.get_property(&story, "text"), Ok(before.clone()));
    let Value::Text(before_text) = &before else {
        panic!("content is text: {before:?}")
    };
    assert!(before_text.ends_with('\n'), "{before_text:?}");
    let set = |m: &mut CanvasModel, target: &VirtualTarget, v: Value| {
        m.apply_mutation(&Mutation::Set {
            address: target.clone().into(),
            path: "content".into(),
            value: v,
        })
        .unwrap_or_else(|e| panic!("set content: {e:?}"));
    };
    let text = |s: &str| Ok(Value::Text(s.into()));
    set(&mut m, &story, Value::Text("Hello\nworld".into()));
    assert_eq!(m.get_property(&story, "content"), text("Hello\nworld\n"));
    let range = VirtualTarget::Element {
        element_id: ElementId::StoryRange {
            story_id: t.story.clone(),
            start: 0,
            end: 5,
            cell: None,
            paragraph: None,
        },
    };
    assert_eq!(m.get_property(&range, "content"), text("Hello"));
    set(&mut m, &range, Value::Text("Howdy".into()));
    assert_eq!(m.get_property(&story, "content"), text("Howdy\nworld\n"));
    m.undo();
    assert_eq!(m.get_property(&story, "content"), text("Hello\nworld\n"));
    m.undo();
    assert_eq!(m.get_property(&story, "content"), Ok(before));
    set(&mut m, &story, Value::Length(None));
    assert_eq!(m.get_property(&story, "content"), text("\n"));
}

/// Engine ADR 1315 — a value outside an enum is refused, or, on an open
/// vocabulary, kept as given: never taken and lost. `paged.set(frame,
/// "frameCornerOptionTopLeft", "Rounded")` answered true and stored no
/// corner at all, because the model's corner option has no "Rounded".
///
/// Every enum row of the catalog (element, style and virtual), on every
/// probe target it applies to: each member lands through `Set` and reads
/// back, and a stranger is refused by a closed enum and read back as given
/// by an open one. An element or style row is also written with the raw
/// `SetElementProperty` / `SetStyleProperty` a wire client may send without
/// the schema: there the stranger is refused or kept, never lost.
#[test]
fn every_enum_row_refuses_a_stranger_and_keeps_its_members() {
    const STRANGER: &str = "NotAMember";
    let rows: Vec<SchemaRow> = property_schemas()
        .into_iter()
        .filter(|r| r.access == "readWrite" && r.value_type.kind == ValueType::Enum)
        .collect();
    assert!(rows.len() >= 60, "only {} enum rows", rows.len());
    let (mut m, t) = build();
    // An anchored frame, for the anchored-object rows: in the empty text
    // frame's story, so the probe story's ranges stay as they were.
    let host_story = m
        .scene()
        .spreads
        .iter()
        .flat_map(|s| &s.spread.text_frames)
        .find(|f| f.self_id.as_deref() == Some(t.empty_text_frame.as_str()))
        .and_then(|f| f.parent_story.clone())
        .expect("the empty frame's story");
    apply(
        &mut m,
        Mutation::InsertText {
            story_id: host_story.clone(),
            offset: 0,
            text: "Host".into(),
            cell: None,
        },
    );
    let anchored = m
        .apply_mutation(&Mutation::InsertAnchoredFrame {
            story_id: host_story,
            offset: 2,
            width: 40.0,
            height: 20.0,
            image_uri: None,
            paragraph: None,
            kind: None,
            layout: None,
            cell: None,
        })
        .expect("anchored frame")
        .created_id
        .expect("its id");
    let element = |e: ElementId| VirtualTarget::Element { element_id: e };
    let targets = |row: &SchemaRow| -> Vec<VirtualTarget> {
        match row.address_kind {
            // The anchored-object rows live on the anchored frame alone (and
            // its other rows do not read back on it).
            "frame" if row.path.starts_with("anchor") => vec![element(anchored.clone())],
            "frame" => vec![
                element(t.frame.clone()),
                element(ElementId::TextFrame(t.text_frame.clone())),
                element(t.path_item.clone()),
                element(t.group.clone()),
            ],
            "storyRange" => vec![element(ElementId::StoryRange {
                story_id: t.story.clone(),
                start: 0,
                end: 3,
                cell: None,
                paragraph: None,
            })],
            _ => targets_for(row, &t),
        }
    };
    let text = |s: &str| Value::Text(s.to_string());
    let mut failures = Vec::new();
    let mut unprobed = Vec::new();
    for row in &rows {
        let path = concrete(row.path);
        let mut probed = false;
        for target in targets(row) {
            let label = format!("{} {path} on {target:?}", row.address_kind);
            // Editor ADR 309 — a mask's options need a mask to edit.
            let masked = path.starts_with("opacityMask")
                && path != "opacityMask"
                && m.apply_mutation(&Mutation::Set {
                    address: target.clone().into(),
                    path: "opacityMask".into(),
                    value: Value::Ref(t.mask_item.clone()),
                })
                .is_ok();
            let set = |m: &mut CanvasModel, value: Value| {
                m.apply_mutation(&Mutation::Set {
                    address: target.clone().into(),
                    path: path.clone(),
                    value,
                })
            };
            // Each member lands and reads back as given (the default may
            // read back as the cleared "", which stands for it).
            let default = match row.default {
                Some(DefaultValue::Text(d)) => Some(d),
                _ => None,
            };
            let mut landed = Vec::new();
            let mut refused = Vec::new();
            for member in row.value_type.members {
                match set(&mut m, Value::Enum((*member).to_string())) {
                    Ok(_) => {
                        let read = m.get_property(&target, &path);
                        let as_given = read.as_ref().is_ok_and(|r| {
                            same(&text(member), r) || (default == Some(*member) && *r == text(""))
                        });
                        if !as_given {
                            failures.push(format!("{label}: member {member:?} read back {read:?}"));
                        }
                        m.undo();
                        landed.push(*member);
                    }
                    Err(e) => refused.push(format!("{member:?} ({e:?})")),
                }
            }
            if landed.is_empty() {
                // The row does not live on this target.
                if masked {
                    m.undo();
                }
                continue;
            }
            probed = true;
            if !refused.is_empty() {
                failures.push(format!("{label}: members refused: {}", refused.join(", ")));
            }
            // A stranger: refused by a closed enum, kept by an open one.
            let before = m.get_property(&target, &path);
            match set(&mut m, Value::Enum(STRANGER.into())) {
                Err(_) if !row.value_type.open => {}
                Err(e) => failures.push(format!("{label}: an open enum refused a stranger: {e:?}")),
                Ok(_) => {
                    let read = m.get_property(&target, &path);
                    if row.value_type.open {
                        if read != Ok(text(STRANGER)) {
                            failures.push(format!("{label}: took {STRANGER:?} and read {read:?}"));
                        }
                    } else {
                        failures.push(format!("{label}: a closed enum took {STRANGER:?}"));
                    }
                    m.undo();
                }
            }
            if m.get_property(&target, &path) != before {
                failures.push(format!("{label}: the stranger left a change behind"));
            }
            // The raw op a wire client may send, past the schema.
            let raw = match (&target, paged_introspect::lookup_path(row.path)) {
                (VirtualTarget::Element { element_id }, Some(p)) => {
                    Some(Mutation::SetElementProperty {
                        element_id: element_id.clone(),
                        path: p,
                        value: text(STRANGER),
                    })
                }
                (VirtualTarget::Style { family, style_id }, Some(p)) => {
                    Some(Mutation::SetStyleProperty {
                        collection: match family {
                            StyleFamily::Paragraph => paged_mutate::StyleCollection::Paragraph,
                            StyleFamily::Character => paged_mutate::StyleCollection::Character,
                            StyleFamily::Object => paged_mutate::StyleCollection::Object,
                            StyleFamily::Cell => paged_mutate::StyleCollection::Cell,
                            StyleFamily::Table => paged_mutate::StyleCollection::Table,
                        },
                        style_id: style_id.clone(),
                        path: p,
                        value: text(STRANGER),
                    })
                }
                _ => None,
            };
            if let Some(raw) = raw {
                if m.apply_mutation(&raw).is_ok() {
                    let read = m.get_property(&target, &path);
                    if read != Ok(text(STRANGER)) {
                        failures.push(format!(
                            "{label}: the raw op took {STRANGER:?} and read {read:?}"
                        ));
                    }
                    m.undo();
                }
                if m.get_property(&target, &path) != before {
                    failures.push(format!("{label}: the raw op left a change behind"));
                }
            }
            if masked {
                m.undo();
            }
        }
        if !probed {
            unprobed.push(format!("{} {path}", row.address_kind));
        }
    }
    assert!(
        failures.is_empty(),
        "{} enum probes failed:\n  {}",
        failures.len(),
        failures.join("\n  ")
    );
    assert!(
        unprobed.is_empty(),
        "enum rows no probe target takes: {unprobed:?}"
    );
}

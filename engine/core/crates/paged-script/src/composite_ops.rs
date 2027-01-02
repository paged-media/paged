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

//! The script functions of the composite operations (engine ADR 1529): each
//! reads its arguments into one wire mutation, and the engine works out the
//! edits it is made of.

pub(crate) mod structure;

use super::item_ops::{apply_items, read, read_items, refuse, Native};
use super::*;
use paged_canvas::element_selection::ElementId;
use paged_wire::composite_ops::{
    AddArtboard, AnchorEdit, ArrangeArtboards, CreateCellStyleFrom, CreateGuides,
    CreateParagraphStyleFrom, CutPathAt, EditAnchors, FormatText, GuideFit, InsertBarcode,
    InsertPolygon, MakeAlternates, MergeCells, MergedText, MoveSwatchesToGroup, NameArtboard,
    OrderArtboard, RedefineStyle, ReplaceMaster, ResizeArtboard, SetTemplateField, TextExtent,
    TextWrite,
};
use paged_wire::{Address, PageId, TextCellAddr};

/// The functions here, by their name in the `paged` namespace.
pub(crate) fn functions(
    on_document: fn(Native) -> boa_engine::NativeFunction,
) -> [(&'static str, boa_engine::NativeFunction, usize); 25] {
    [
        ("mergeCells", on_document(merge_cells), 6),
        ("distributeColumns", on_document(distribute_columns), 1),
        ("repairConstraint", on_document(repair_constraint), 1),
        (
            "createCellStyleFrom",
            on_document(create_cell_style_from),
            3,
        ),
        ("createGuides", on_document(create_guides), 2),
        ("moveGuide", on_document(move_guide), 3),
        (
            "moveSwatchesToGroup",
            on_document(move_swatches_to_group),
            2,
        ),
        ("replaceMaster", on_document(replace_master), 3),
        ("makeClippingMask", on_document(make_clipping_mask), 1),
        ("releaseClippingMask", on_document(release_clipping_mask), 1),
        ("clearOverrides", on_document(clear_overrides), 1),
        ("insertPolygon", on_document(insert_polygon), 4),
        ("editAnchors", on_document(edit_anchors), 3),
        ("arrangeArtboards", on_document(arrange_artboards), 2),
        ("resizeArtboard", on_document(resize_artboard), 2),
        ("nameArtboard", on_document(name_artboard), 2),
        ("addArtboard", on_document(add_artboard), 1),
        ("orderArtboard", on_document(order_artboard), 2),
        ("setTemplateField", on_document(set_template_field), 2),
        ("makeAlternates", on_document(make_alternates), 2),
        ("cutPathAt", on_document(cut_path_at), 3),
        ("insertBarcode", on_document(insert_barcode), 4),
        ("redefineStyle", on_document(redefine_style), 2),
        (
            "createParagraphStyleFrom",
            on_document(create_paragraph_style_from),
            3,
        ),
        ("formatText", on_document(format_text), 5),
    ]
}

/// Argument 0 as one page item.
pub(crate) fn read_item(args: &[JsValue], ctx: &mut Context) -> JsResult<ElementId> {
    let address: String = read(args, 0, "item", ctx)?;
    parse_element_id(&address).ok_or_else(|| refuse(format!("{address}: not a page item")))
}

/// `paged.mergeCells(tableId, row, col, rows, columns, { keep? })`.
fn merge_cells(_this: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    #[derive(Default, serde::Deserialize)]
    #[serde(default, deny_unknown_fields)]
    struct Options {
        keep: MergedText,
    }
    let options = read::<Option<Options>>(args, 5, "options", ctx)?.unwrap_or_default();
    apply_items(&Mutation::MergeCells(MergeCells {
        table_id: read(args, 0, "tableId", ctx)?,
        row: read(args, 1, "row", ctx)?,
        col: read(args, 2, "col", ctx)?,
        rows: read(args, 3, "rows", ctx)?,
        columns: read(args, 4, "columns", ctx)?,
        keep: options.keep,
    }))
}

/// `paged.distributeColumns(tableId)`.
fn distribute_columns(_this: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    apply_items(&Mutation::DistributeColumns {
        table_id: read(args, 0, "tableId", ctx)?,
    })
}

/// `paged.repairConstraint(constraintId)`.
fn repair_constraint(_this: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    apply_items(&Mutation::RepairConstraint {
        constraint_id: read(args, 0, "constraintId", ctx)?,
    })
}

/// `paged.createCellStyleFrom(cell, name, applyTo?)`.
fn create_cell_style_from(
    _this: &JsValue,
    args: &[JsValue],
    ctx: &mut Context,
) -> JsResult<JsValue> {
    apply_items(&Mutation::CreateCellStyleFrom(CreateCellStyleFrom {
        cell: read(args, 0, "cell", ctx)?,
        name: read(args, 1, "name", ctx)?,
        apply_to: read::<Option<_>>(args, 2, "applyTo", ctx)?.unwrap_or_default(),
    }))
}

/// `paged.createGuides(pageId, { rows?, rowGutter?, columns?, columnGutter?,
/// fit? })`.
fn create_guides(_this: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    #[derive(serde::Deserialize)]
    #[serde(default, deny_unknown_fields, rename_all = "camelCase")]
    struct Grid {
        rows: u32,
        row_gutter: f32,
        columns: u32,
        column_gutter: f32,
        fit: GuideFit,
    }
    impl Default for Grid {
        fn default() -> Self {
            Self {
                rows: 1,
                row_gutter: 0.0,
                columns: 1,
                column_gutter: 0.0,
                fit: GuideFit::Margins,
            }
        }
    }
    let grid: Grid = read(args, 1, "grid", ctx)?;
    apply_items(&Mutation::CreateGuides(CreateGuides {
        page: PageId(read(args, 0, "pageId", ctx)?),
        rows: grid.rows,
        row_gutter: grid.row_gutter,
        columns: grid.columns,
        column_gutter: grid.column_gutter,
        fit: grid.fit,
    }))
}

/// `paged.moveGuide(guideId, position, pageId?)`: `false` when the guide is
/// locked or gone; a page the guide cannot go to is an error.
fn move_guide(_this: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let page = read::<Option<String>>(args, 2, "pageId", ctx)?.map(PageId);
    let to_page = page.is_some();
    let mutation = Mutation::MoveGuide {
        guide_id: read(args, 0, "guideId", ctx)?,
        position: read(args, 1, "position", ctx)?,
        page,
    };
    if to_page {
        apply_items(&mutation)
    } else {
        Ok(apply_bool(&mutation))
    }
}

/// `paged.moveSwatchesToGroup(swatches, { group? | newGroup? }?)`.
fn move_swatches_to_group(
    _this: &JsValue,
    args: &[JsValue],
    ctx: &mut Context,
) -> JsResult<JsValue> {
    #[derive(Default, serde::Deserialize)]
    #[serde(default, deny_unknown_fields, rename_all = "camelCase")]
    struct To {
        group: Option<String>,
        new_group: Option<String>,
    }
    let to = read::<Option<To>>(args, 1, "to", ctx)?.unwrap_or_default();
    apply_items(&Mutation::MoveSwatchesToGroup(MoveSwatchesToGroup {
        swatches: read(args, 0, "swatches", ctx)?,
        group: to.group,
        new_group: to.new_group,
    }))
}

/// `paged.replaceMaster(master, with | null, { delete? }?)`.
fn replace_master(_this: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    #[derive(Default, serde::Deserialize)]
    #[serde(default, deny_unknown_fields)]
    struct Options {
        delete: bool,
    }
    let options = read::<Option<Options>>(args, 2, "options", ctx)?.unwrap_or_default();
    apply_items(&Mutation::ReplaceMaster(ReplaceMaster {
        master: read(args, 0, "master", ctx)?,
        with: read(args, 1, "with", ctx)?,
        delete: options.delete,
    }))
}

/// `paged.makeClippingMask(items)`.
fn make_clipping_mask(_this: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let items = read_items(args, ctx)?;
    apply_items(&Mutation::MakeClippingMask { items })
}

/// `paged.releaseClippingMask(items)`.
fn release_clipping_mask(
    _this: &JsValue,
    args: &[JsValue],
    ctx: &mut Context,
) -> JsResult<JsValue> {
    let items = read_items(args, ctx)?;
    apply_items(&Mutation::ReleaseClippingMask { items })
}

/// `paged.clearOverrides(address)`.
fn clear_overrides(_this: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    apply_items(&Mutation::ClearOverrides {
        address: read(args, 0, "address", ctx)?,
    })
}

/// `paged.insertPolygon(pageId, [t, l, b, r], sides, starInset?)`: the new
/// polygon's address.
fn insert_polygon(_this: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let polygon = Mutation::InsertPolygon(InsertPolygon {
        page_id: PageId(read(args, 0, "pageId", ctx)?),
        bounds: read(args, 1, "bounds", ctx)?,
        sides: read(args, 2, "sides", ctx)?,
        star_inset: read::<Option<_>>(args, 3, "starInset", ctx)?.unwrap_or_default(),
    });
    Ok(apply_insert(&polygon))
}

/// `paged.editAnchors(item, anchors, edit)`: `edit` is `{ move: [dx, dy] }`,
/// `{ lineUp: "horizontal" | "vertical" }`, `{ smooth: bool }` or `"remove"`.
fn edit_anchors(_this: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    apply_items(&Mutation::EditAnchors(EditAnchors {
        item: read_item(args, ctx)?,
        anchors: read(args, 1, "anchors", ctx)?,
        edit: read::<AnchorEdit>(args, 2, "edit", ctx)?,
    }))
}

/// `paged.arrangeArtboards(columns, spacing)`.
fn arrange_artboards(_this: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    apply_items(&Mutation::ArrangeArtboards(ArrangeArtboards {
        columns: read(args, 0, "columns", ctx)?,
        spacing: read(args, 1, "spacing", ctx)?,
    }))
}

/// `paged.resizeArtboard(pageId, [x, y, width, height])`.
fn resize_artboard(_this: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    apply_items(&Mutation::ResizeArtboard(ResizeArtboard {
        page: PageId(read(args, 0, "pageId", ctx)?),
        rect: read(args, 1, "rect", ctx)?,
    }))
}

/// `paged.nameArtboard(pageId, name | null)`.
fn name_artboard(_this: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    apply_items(&Mutation::NameArtboard(NameArtboard {
        page: PageId(read(args, 0, "pageId", ctx)?),
        name: read(args, 1, "name", ctx)?,
    }))
}

/// `paged.addArtboard({ after?, size?, at?, name? }?)`: its page id.
fn add_artboard(_this: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    #[derive(Default, serde::Deserialize)]
    #[serde(default, deny_unknown_fields)]
    struct Options {
        after: Option<String>,
        size: Option<[f32; 2]>,
        at: Option<[f32; 2]>,
        name: Option<String>,
    }
    let options: Option<Options> = read(args, 0, "options", ctx)?;
    let options = options.unwrap_or_default();
    structure::apply_making_page(&Mutation::AddArtboard(AddArtboard {
        after: options.after.map(PageId),
        size: options.size,
        at: options.at,
        name: options.name,
    }))
}

/// `paged.orderArtboard(pageId, after | null)`.
fn order_artboard(_this: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let after: Option<String> = read(args, 1, "after", ctx)?;
    apply_items(&Mutation::OrderArtboard(OrderArtboard {
        page: PageId(read(args, 0, "pageId", ctx)?),
        after: after.map(PageId),
    }))
}

/// `paged.setTemplateField(item, policy | null)`.
fn set_template_field(_this: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    apply_items(&Mutation::SetTemplateField(SetTemplateField {
        item: read_item(args, ctx)?,
        policy: read(args, 1, "policy", ctx)?,
    }))
}

/// `paged.makeAlternates(items, field)`.
fn make_alternates(_this: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let items = read_items(args, ctx)?;
    apply_items(&Mutation::MakeAlternates(MakeAlternates {
        items,
        field: read(args, 1, "field", ctx)?,
    }))
}

/// `paged.cutPathAt(item, [x, y], { page?, tolerance? }?)`.
fn cut_path_at(_this: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    #[derive(Default, serde::Deserialize)]
    #[serde(default, deny_unknown_fields)]
    struct Options {
        page: Option<String>,
        tolerance: Option<f32>,
    }
    let options = read::<Option<Options>>(args, 2, "options", ctx)?.unwrap_or_default();
    apply_items(&Mutation::CutPathAt(CutPathAt {
        item: read_item(args, ctx)?,
        point: read(args, 1, "point", ctx)?,
        page: options.page.map(PageId),
        tolerance: options.tolerance,
    }))
}

/// `paged.insertBarcode(pageId, symbology, data, { quietZone?, width?,
/// height?, center? }?)`: the address of the group that holds its shapes.
fn insert_barcode(_this: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    #[derive(Default, serde::Deserialize)]
    #[serde(default, deny_unknown_fields, rename_all = "camelCase")]
    struct Options {
        quiet_zone: Option<u32>,
        width: Option<f32>,
        height: Option<f32>,
        center: Option<[f32; 2]>,
    }
    let options = read::<Option<Options>>(args, 3, "options", ctx)?.unwrap_or_default();
    let barcode = Mutation::InsertBarcode(InsertBarcode {
        page_id: PageId(read(args, 0, "pageId", ctx)?),
        symbology: read(args, 1, "symbology", ctx)?,
        data: read(args, 2, "data", ctx)?,
        quiet_zone: options.quiet_zone,
        width: options.width,
        height: options.height,
        center: options.center,
    });
    Ok(apply_insert(&barcode))
}

/// `paged.redefineStyle(text, style?)`.
fn redefine_style(_this: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    apply_items(&Mutation::RedefineStyle(RedefineStyle {
        text: read(args, 0, "text", ctx)?,
        style: read(args, 1, "style", ctx)?,
    }))
}

/// `paged.createParagraphStyleFrom(text, name, { apply? }?)`.
fn create_paragraph_style_from(
    _this: &JsValue,
    args: &[JsValue],
    ctx: &mut Context,
) -> JsResult<JsValue> {
    #[derive(Default, serde::Deserialize)]
    #[serde(default, deny_unknown_fields)]
    struct Options {
        apply: bool,
    }
    let options = read::<Option<Options>>(args, 2, "options", ctx)?.unwrap_or_default();
    apply_items(&Mutation::CreateParagraphStyleFrom(
        CreateParagraphStyleFrom {
            text: read(args, 0, "text", ctx)?,
            name: read(args, 1, "name", ctx)?,
            apply: options.apply,
        },
    ))
}

/// One property a script writes to a text, its value as `paged.set` takes one.
#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Write {
    path: String,
    value: serde_json::Value,
    extent: Option<TextExtent>,
}

/// `writes` with the kind of value each path takes on a text of `story`.
pub(crate) fn typed_writes(writes: Vec<Write>, story: &str) -> JsResult<Vec<TextWrite>> {
    // Any range says what kind of value a path takes.
    let text = Address::StoryRange {
        story_id: story.to_string(),
        start: 0,
        end: 0,
        cell: None,
        paragraph: None,
    };
    let typed = |w: Write| {
        let value = plan::SetValue::Json(w.value);
        let planned = with_model(|m| plan::set_value(m, &text, &w.path, value));
        let value = match planned {
            Ok(Mutation::Set { value, .. } | Mutation::SetElementProperty { value, .. }) => value,
            Err(SetRefusal::Value(why)) => return Err(refuse(format!("{}: {why}", w.path))),
            _ => return Err(refuse(format!("{}: not a property of text", w.path))),
        };
        Ok(TextWrite {
            path: w.path,
            value,
            extent: w.extent,
        })
    };
    writes.into_iter().map(typed).collect()
}

/// `paged.formatText(storyId, start, end, writes, { cell? }?)`; a write is
/// `{ path, value, extent? }`, its value as `paged.set` takes one.
fn format_text(_this: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    #[derive(Default, serde::Deserialize)]
    #[serde(default, deny_unknown_fields)]
    struct Options {
        cell: Option<TextCellAddr>,
    }
    let story_id: String = read(args, 0, "storyId", ctx)?;
    let writes: Vec<Write> = read(args, 3, "writes", ctx)?;
    let options = read::<Option<Options>>(args, 4, "options", ctx)?.unwrap_or_default();
    let writes = typed_writes(writes, &story_id)?;
    apply_items(&Mutation::FormatText(FormatText {
        story_id,
        start: read(args, 1, "start", ctx)?,
        end: read(args, 2, "end", ctx)?,
        cell: options.cell,
        writes,
    }))
}

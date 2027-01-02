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

//! The script functions of a slide deck (engine ADR 1580) and of a document's
//! structure (engine ADR 1581): each reads its arguments into one wire
//! mutation, and the engine works out the edits it is made of. A refusal is
//! thrown, in the engine's words.

use super::{read_item, typed_writes, Write};
use crate::item_ops::{apply_items, read, refuse, Native};
use crate::*;
use paged_canvas::element_selection::ElementId;
use paged_wire::slide_ops::{
    InsertPlaceholder, InsertSlide, SetPlaceholderStyle, SetSlideLayout, SetSlideSection,
    SetSmartArtText,
};
use paged_wire::structure_ops::{
    InsertBreak, InsertMedia, ReplaceItem, SetPageSetup, SetSectionHeaders,
};
use paged_wire::{ByteBuf, PageId};

/// The functions here, by their name in the `paged` namespace.
pub(crate) fn functions(
    on_document: fn(Native) -> boa_engine::NativeFunction,
) -> [(&'static str, boa_engine::NativeFunction, usize); 15] {
    [
        ("insertSlide", on_document(insert_slide), 1),
        ("deleteSlides", on_document(delete_slides), 1),
        ("setSlideLayout", on_document(set_slide_layout), 2),
        ("resetSlides", on_document(reset_slides), 1),
        ("setSlideSection", on_document(set_slide_section), 2),
        ("insertPlaceholder", on_document(insert_placeholder), 3),
        ("deletePlaceholder", on_document(delete_placeholder), 1),
        ("setPlaceholderStyle", on_document(set_placeholder_style), 2),
        ("applySlideTheme", on_document(apply_slide_theme), 1),
        ("setSmartArtText", on_document(set_smart_art_text), 3),
        ("insertBreak", on_document(insert_break), 3),
        ("setPageSetup", on_document(set_page_setup), 2),
        ("setSectionHeaders", on_document(set_section_headers), 2),
        ("insertMedia", on_document(insert_media), 3),
        ("replaceItem", on_document(replace_item), 2),
    ]
}

/// Argument `i` as pages.
fn read_pages(args: &[JsValue], i: usize, ctx: &mut Context) -> JsResult<Vec<PageId>> {
    let ids: Vec<String> = read(args, i, "slides", ctx)?;
    Ok(ids.into_iter().map(PageId).collect())
}

/// Argument `i` as options: absent, none of them.
fn read_options<T: Default + serde::de::DeserializeOwned>(
    args: &[JsValue],
    i: usize,
    ctx: &mut Context,
) -> JsResult<T> {
    Ok(read::<Option<T>>(args, i, "options", ctx)?.unwrap_or_default())
}

/// Apply `mutation` and answer the address of the item it made; it is selected
/// then. A lock or a permission answers `null`.
fn apply_making(mutation: &Mutation) -> JsResult<JsValue> {
    use paged_canvas::channel::WorkerError;
    let made = with_model(|m| {
        let made = m.apply_mutation(mutation)?.created_id;
        if let Some(id) = &made {
            m.element_selection.ids = vec![id.clone()];
        }
        Ok(made)
    });
    match made {
        Ok(Some(id)) => Ok(JsValue::from(js_string!(element_id_to_address(&id)))),
        Err(WorkerError::NotImplemented { what }) => Err(refuse(what)),
        _ => Ok(JsValue::null()),
    }
}

/// Apply `mutation` and answer the id of the page it made.
pub(super) fn apply_making_page(mutation: &Mutation) -> JsResult<JsValue> {
    use paged_canvas::channel::WorkerError;
    match with_model(|m| m.apply_mutation(mutation)) {
        Ok(made) => Ok(made.created_pages.first().map_or(JsValue::null(), |page| {
            JsValue::from(js_string!(page.0.clone()))
        })),
        Err(WorkerError::NotImplemented { what }) => Err(refuse(what)),
        Err(_) => Ok(JsValue::null()),
    }
}

/// `paged.insertSlide({ after?, layout? }?)`: the new slide's page id.
fn insert_slide(_this: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    #[derive(Default, serde::Deserialize)]
    #[serde(default, deny_unknown_fields)]
    struct Options {
        after: Option<String>,
        layout: Option<String>,
    }
    let options: Options = read_options(args, 0, ctx)?;
    let insert = Mutation::InsertSlide(InsertSlide {
        after_page_id: options.after.map(PageId),
        layout: options.layout,
    });
    apply_making_page(&insert)
}

/// `paged.deleteSlides(slides)`.
fn delete_slides(_this: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let slides = read_pages(args, 0, ctx)?;
    apply_items(&Mutation::DeleteSlides { slides })
}

/// `paged.setSlideLayout(slides, layout)`.
fn set_slide_layout(_this: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    apply_items(&Mutation::SetSlideLayout(SetSlideLayout {
        slides: read_pages(args, 0, ctx)?,
        layout: read(args, 1, "layout", ctx)?,
    }))
}

/// `paged.resetSlides(slides)`.
fn reset_slides(_this: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let slides = read_pages(args, 0, ctx)?;
    apply_items(&Mutation::ResetSlides { slides })
}

/// `paged.setSlideSection(slide, name | null)`.
fn set_slide_section(_this: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    apply_items(&Mutation::SetSlideSection(SetSlideSection {
        slide: PageId(read(args, 0, "slide", ctx)?),
        name: read(args, 1, "name", ctx)?,
    }))
}

/// `paged.insertPlaceholder(layout, role, [t, l, b, r]?)`: its address.
fn insert_placeholder(_this: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    apply_making(&Mutation::InsertPlaceholder(InsertPlaceholder {
        layout: read(args, 0, "layout", ctx)?,
        role: read(args, 1, "role", ctx)?,
        bounds: read(args, 2, "bounds", ctx)?,
    }))
}

/// `paged.deletePlaceholder(item)`.
fn delete_placeholder(_this: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let item = read_item(args, ctx)?;
    apply_items(&Mutation::DeletePlaceholder { item })
}

/// `paged.setPlaceholderStyle(item, writes)`; a write is `{ path, value }`,
/// its value as `paged.set` takes one.
fn set_placeholder_style(
    _this: &JsValue,
    args: &[JsValue],
    ctx: &mut Context,
) -> JsResult<JsValue> {
    let item = read_item(args, ctx)?;
    let writes: Vec<Write> = read(args, 1, "writes", ctx)?;
    apply_items(&Mutation::SetPlaceholderStyle(SetPlaceholderStyle {
        item,
        writes: typed_writes(writes, "")?,
    }))
}

/// `paged.applySlideTheme({ name, colors, major, minor, variant? })`.
fn apply_slide_theme(_this: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let theme = read(args, 0, "theme", ctx)?;
    apply_items(&Mutation::ApplySlideTheme { theme })
}

/// `paged.setSmartArtText(item, point, text)`.
fn set_smart_art_text(_this: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    apply_items(&Mutation::SetSmartArtText(SetSmartArtText {
        item: read_item(args, ctx)?,
        point: read(args, 1, "point", ctx)?,
        text: read(args, 2, "text", ctx)?,
    }))
}

/// `paged.insertBreak(storyId, offset, kind)`.
fn insert_break(_this: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    apply_items(&Mutation::InsertBreak(InsertBreak {
        story_id: read(args, 0, "storyId", ctx)?,
        offset: read(args, 1, "offset", ctx)?,
        kind: read(args, 2, "kind", ctx)?,
    }))
}

/// `paged.setPageSetup(pageId, { size?, margins?, columns?, gutter? })`.
fn set_page_setup(_this: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    #[derive(Default, serde::Deserialize)]
    #[serde(default, deny_unknown_fields)]
    struct Options {
        size: Option<[f32; 2]>,
        margins: Option<[f32; 4]>,
        columns: Option<u32>,
        gutter: Option<f32>,
    }
    let setup: Options = read_options(args, 1, ctx)?;
    apply_items(&Mutation::SetPageSetup(SetPageSetup {
        page: PageId(read(args, 0, "pageId", ctx)?),
        size: setup.size,
        margins: setup.margins,
        columns: setup.columns,
        gutter: setup.gutter,
    }))
}

/// `paged.setSectionHeaders(storyId, { differentFirstPage?, differentOddEven?,
/// linkToPrevious? })`.
fn set_section_headers(_this: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    #[derive(Default, serde::Deserialize)]
    #[serde(default, deny_unknown_fields, rename_all = "camelCase")]
    struct Options {
        different_first_page: Option<bool>,
        different_odd_even: Option<bool>,
        link_to_previous: Option<bool>,
    }
    let options: Options = read_options(args, 1, ctx)?;
    apply_items(&Mutation::SetSectionHeaders(SetSectionHeaders {
        story_id: read(args, 0, "storyId", ctx)?,
        different_first_page: options.different_first_page,
        different_odd_even: options.different_odd_even,
        link_to_previous: options.link_to_previous,
    }))
}

/// `paged.insertMedia(pageId, media, { poster?, size?, center? }?)`: the
/// frame's address. `media` is what `frameMedia` holds, `poster` a picture
/// file's bytes.
fn insert_media(_this: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    #[derive(Default, serde::Deserialize)]
    #[serde(default, deny_unknown_fields)]
    struct Options {
        poster: Option<Vec<u8>>,
        size: Option<[f32; 2]>,
        center: Option<[f32; 2]>,
    }
    let options: Options = read_options(args, 2, ctx)?;
    apply_making(&Mutation::InsertMedia(InsertMedia {
        page_id: PageId(read(args, 0, "pageId", ctx)?),
        media: read(args, 1, "media", ctx)?,
        poster: options.poster.map(ByteBuf),
        size: options.size,
        center: options.center,
    }))
}

/// `paged.replaceItem(item, snippet)`: the new item's address.
fn replace_item(_this: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let item: ElementId = read_item(args, ctx)?;
    apply_making(&Mutation::ReplaceItem(ReplaceItem {
        item,
        snippet: read(args, 1, "snippet", ctx)?,
    }))
}

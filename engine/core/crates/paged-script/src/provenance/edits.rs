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

//! The Direct Layout panels' edits (engine ADR 1394), as `paged.*`
//! functions: the same wire mutations the editor's panels send, each one
//! undo step.

use boa_engine::{Context, JsArgs, JsResult, JsValue};
use paged_canvas::channel::Mutation;

use super::Native;

/// `paged.replaceFont({ family, style?, withFamily, withStyle? })` → `true`
/// when every use of the family (of its face `style` only, when given) is
/// now set in `withFamily` (`withStyle`, when given): the styles that hold
/// the face and the runs that still ask for it, one undo step. `false` when
/// nothing asks for the face or the spec is no spec.
pub(crate) fn replace_font(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    #[derive(serde::Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Spec {
        family: String,
        #[serde(default)]
        style: Option<String>,
        with_family: String,
        #[serde(default)]
        with_style: Option<String>,
    }
    let Some(spec) = crate::from_js::<Spec>(args.get_or_undefined(0), ctx) else {
        return Ok(JsValue::from(false));
    };
    Ok(crate::apply_bool(&Mutation::ReplaceFont {
        family: spec.family,
        style: spec.style,
        with_family: spec.with_family,
        with_style: spec.with_style,
    }))
}

fn string_arg(args: &[JsValue], i: usize, ctx: &mut Context) -> JsResult<String> {
    Ok(args
        .get_or_undefined(i)
        .to_string(ctx)?
        .to_std_string_escaped())
}

/// `paged.setBookmarkDestination(bookmarkId, { page?, destination? })` →
/// `true` when the bookmark now goes to page `page` (through a page
/// destination of its own) or to the destination `destination`; its name,
/// place and children stay (engine ADR 1394).
pub(crate) fn re_aim_bookmark(
    _: &JsValue,
    args: &[JsValue],
    ctx: &mut Context,
) -> JsResult<JsValue> {
    #[derive(Default, serde::Deserialize)]
    #[serde(default)]
    struct Spec {
        page: Option<String>,
        destination: Option<String>,
    }
    let bookmark_id = string_arg(args, 0, ctx)?;
    let spec = crate::from_js::<Spec>(args.get_or_undefined(1), ctx).unwrap_or_default();
    Ok(crate::apply_bool(&Mutation::SetBookmarkDestination {
        bookmark_id,
        page: spec.page.map(paged_canvas::PageId),
        destination: spec.destination,
    }))
}

/// `paged.createArticle(name, { members?, index? })` → the new article's
/// id, or `null` when a member is no page item. `members` are page item
/// ids in reading order (engine ADR 1394).
pub(crate) fn create_article(
    _: &JsValue,
    args: &[JsValue],
    ctx: &mut Context,
) -> JsResult<JsValue> {
    #[derive(Default, serde::Deserialize)]
    #[serde(default)]
    struct Spec {
        members: Vec<String>,
        index: Option<u32>,
    }
    let name = string_arg(args, 0, ctx)?;
    let spec = crate::from_js::<Spec>(args.get_or_undefined(1), ctx).unwrap_or_default();
    let ids = |m: &paged_canvas::CanvasModel| -> Vec<String> {
        m.articles().into_iter().map(|a| a.self_id).collect()
    };
    let minted = crate::with_model(|m| {
        let before = ids(m);
        m.apply_mutation(&Mutation::CreateArticle {
            name,
            members: spec.members,
            index: spec.index,
        })
        .ok()?;
        ids(m).into_iter().find(|id| !before.contains(id))
    });
    Ok(minted.map_or(JsValue::null(), |id| {
        JsValue::from(boa_engine::js_string!(id))
    }))
}

/// `paged.renameArticle(articleId, name)` → `true` when renamed.
pub(crate) fn rename_article(
    _: &JsValue,
    args: &[JsValue],
    ctx: &mut Context,
) -> JsResult<JsValue> {
    let article_id = string_arg(args, 0, ctx)?;
    let name = string_arg(args, 1, ctx)?;
    Ok(crate::apply_bool(&Mutation::RenameArticle {
        article_id,
        name,
    }))
}

/// `paged.deleteArticle(articleId)` → `true` when deleted; its members
/// stay on their pages.
pub(crate) fn delete_article(
    _: &JsValue,
    args: &[JsValue],
    ctx: &mut Context,
) -> JsResult<JsValue> {
    let article_id = string_arg(args, 0, ctx)?;
    Ok(crate::apply_bool(&Mutation::DeleteArticle { article_id }))
}

/// `paged.addArticleMember(articleId, itemId, index?)` → `true` when the
/// page item joined the article's reading order at `index` (the end when
/// absent); `false` when it is already a member or no page item.
pub(crate) fn add_article_member(
    _: &JsValue,
    args: &[JsValue],
    ctx: &mut Context,
) -> JsResult<JsValue> {
    let article_id = string_arg(args, 0, ctx)?;
    let item = string_arg(args, 1, ctx)?;
    let index = crate::from_js::<u32>(args.get_or_undefined(2), ctx);
    Ok(crate::apply_bool(&Mutation::AddArticleMember {
        article_id,
        item,
        index,
    }))
}

/// `paged.removeArticleMember(articleId, itemId)` → `true` when the item
/// left the article.
pub(crate) fn remove_article_member(
    _: &JsValue,
    args: &[JsValue],
    ctx: &mut Context,
) -> JsResult<JsValue> {
    let article_id = string_arg(args, 0, ctx)?;
    let item = string_arg(args, 1, ctx)?;
    Ok(crate::apply_bool(&Mutation::RemoveArticleMember {
        article_id,
        item,
    }))
}

/// `paged.moveArticleMember(articleId, itemId, index)` → `true` when the
/// member now stands at `index` in the reading order (clamped).
pub(crate) fn move_article_member(
    _: &JsValue,
    args: &[JsValue],
    ctx: &mut Context,
) -> JsResult<JsValue> {
    let article_id = string_arg(args, 0, ctx)?;
    let item = string_arg(args, 1, ctx)?;
    let Some(index) = crate::from_js::<u32>(args.get_or_undefined(2), ctx) else {
        return Ok(JsValue::from(false));
    };
    Ok(crate::apply_bool(&Mutation::MoveArticleMember {
        article_id,
        item,
        index,
    }))
}

/// `paged.anchorFrame(frameId, storyId, offset, { position?, xOffset?,
/// yOffset?, paragraph? })` → `true` when the frame (a text or graphic
/// frame on a page) is now an anchored object of the story at `offset`:
/// inline, or `position: "custom"` placed from the anchor by the offsets,
/// InDesign's X Offset and Y Offset (engine ADRs 1394, 1500).
pub(crate) fn anchor_frame(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    #[derive(Default, serde::Deserialize)]
    #[serde(default, rename_all = "camelCase")]
    struct Spec {
        position: Option<String>,
        x_offset: f32,
        y_offset: f32,
        paragraph: Option<u32>,
    }
    let frame_id = string_arg(args, 0, ctx)?;
    let story_id = string_arg(args, 1, ctx)?;
    let Some(offset) = crate::from_js::<u32>(args.get_or_undefined(2), ctx) else {
        return Ok(JsValue::from(false));
    };
    let spec = crate::from_js::<Spec>(args.get_or_undefined(3), ctx).unwrap_or_default();
    Ok(crate::apply_bool(&Mutation::AnchorFrame {
        frame_id,
        story_id,
        offset,
        paragraph: spec.paragraph,
        position: spec.position,
        x_offset: spec.x_offset,
        y_offset: spec.y_offset,
    }))
}

/// `paged.setStyleExportTag(styleId, exportType, { tag?, class? })` →
/// `true` when the style's export tag for `PDF` or `EPUB` is set (neither
/// removes it); a paragraph style takes its PDF tag only (engine ADR
/// 1394).
pub(crate) fn set_style_export_tag(
    _: &JsValue,
    args: &[JsValue],
    ctx: &mut Context,
) -> JsResult<JsValue> {
    #[derive(Default, serde::Deserialize)]
    #[serde(default)]
    struct Spec {
        tag: Option<String>,
        class: Option<String>,
    }
    let style_id = string_arg(args, 0, ctx)?;
    let export_type = string_arg(args, 1, ctx)?;
    let spec = crate::from_js::<Spec>(args.get_or_undefined(2), ctx).unwrap_or_default();
    Ok(crate::apply_bool(&Mutation::SetStyleExportTag {
        style_id,
        export_type,
        tag: spec.tag,
        class: spec.class,
    }))
}

/// `paged.releaseAnchoredFrame(frameId)` → `true` when the anchored object
/// (a text or graphic frame on a page) now stands on its spread where it
/// was drawn and its marker is gone (engine ADR 1500).
pub(crate) fn release_anchored(
    _: &JsValue,
    args: &[JsValue],
    ctx: &mut Context,
) -> JsResult<JsValue> {
    let frame_id = string_arg(args, 0, ctx)?;
    Ok(crate::apply_bool(&Mutation::ReleaseAnchoredFrame {
        frame_id,
    }))
}

/// `paged.applyFieldRemedy(field, frameId, remedy?)` → `true` when the
/// remedy the field's author approves (`{ kind: "lines", lines }`) is in
/// force on the field's target `frameId`; no `remedy` takes the one there
/// away (engine ADR 1399).
pub(crate) fn apply_field_remedy(
    _: &JsValue,
    args: &[JsValue],
    ctx: &mut Context,
) -> JsResult<JsValue> {
    let field = string_arg(args, 0, ctx)?;
    let frame_id = string_arg(args, 1, ctx)?;
    let remedy = match args.get(2) {
        None => None,
        Some(v) if v.is_null_or_undefined() => None,
        Some(v) => Some(
            crate::from_js::<paged_mutate::OverflowRemedy>(v, ctx).ok_or_else(|| {
                boa_engine::JsNativeError::typ()
                    .with_message("applyFieldRemedy: remedy is {kind: \"lines\", lines}")
            })?,
        ),
    };
    Ok(crate::apply_bool(&Mutation::ApplyFieldRemedy {
        field,
        frame_id,
        remedy,
    }))
}

/// The edits' table, defined by [`super::install`].
/// `paged.removePicture(frame)` → `true` when the graphic frame `frame` (an
/// address or id) no longer holds its picture: its link, bytes, image
/// element and the picture's transform gone, the frame kept, one undo step
/// (engine ADR 1397). `false` for a frame that shows no picture.
pub(crate) fn remove_picture(
    _: &JsValue,
    args: &[JsValue],
    ctx: &mut Context,
) -> JsResult<JsValue> {
    Ok(crate::apply_bool(&Mutation::RemovePicture {
        element_id: string_arg(args, 0, ctx)?,
    }))
}

/// `paged.setHiddenTextView(show?)` → `true`: the session shows hidden text
/// (`true`), hides it (`false`) or follows the document's preference (no
/// argument), whatever the document says; the layout honours it. View
/// state: nothing to undo, nothing saved (engine ADR 1397).
pub(crate) fn set_hidden_text_view(
    _: &JsValue,
    args: &[JsValue],
    _: &mut Context,
) -> JsResult<JsValue> {
    let show = args.get_or_undefined(0).as_boolean();
    Ok(crate::apply_bool(&Mutation::SetHiddenTextView { show }))
}

/// `paged.duplicateSpread(spread)` → `true` when the whole spread `spread`
/// (its id or one of its pages') has a copy right after it, every page of
/// it, one undo step (engine ADR 1397).
pub(crate) fn duplicate_spread(
    _: &JsValue,
    args: &[JsValue],
    ctx: &mut Context,
) -> JsResult<JsValue> {
    Ok(crate::apply_bool(&Mutation::DuplicateSpread {
        spread: string_arg(args, 0, ctx)?,
    }))
}

pub(super) fn functions(
    on_document: fn(Native) -> boa_engine::NativeFunction,
) -> Vec<(&'static str, boa_engine::NativeFunction, usize)> {
    vec![
        ("replaceFont", on_document(replace_font), 1),
        ("setBookmarkDestination", on_document(re_aim_bookmark), 2),
        ("createArticle", on_document(create_article), 2),
        ("renameArticle", on_document(rename_article), 2),
        ("deleteArticle", on_document(delete_article), 1),
        ("addArticleMember", on_document(add_article_member), 3),
        ("removeArticleMember", on_document(remove_article_member), 2),
        ("moveArticleMember", on_document(move_article_member), 3),
        ("anchorFrame", on_document(anchor_frame), 4),
        ("releaseAnchoredFrame", on_document(release_anchored), 1),
        ("setStyleExportTag", on_document(set_style_export_tag), 3),
        // Engine ADR 1397.
        ("removePicture", on_document(remove_picture), 1),
        ("setHiddenTextView", on_document(set_hidden_text_view), 1),
        ("duplicateSpread", on_document(duplicate_spread), 1),
        ("applyFieldRemedy", on_document(apply_field_remedy), 3),
    ]
}

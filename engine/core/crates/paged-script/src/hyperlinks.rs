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

//! Hyperlinks (ADR 164, engine ADR 1394): `paged.insertHyperlink`,
//! `paged.deleteHyperlink` and `paged.editHyperlink`, to a URL, a page or
//! a text anchor.

use super::*;

/// `paged.insertHyperlink(storyId, start, end, url, pageId?, anchorId?)` — make
/// a character range a clickable link (`Mutation::InsertHyperlink`); with
/// `pageId` it goes to that page (v70), with `anchorId` to that text anchor
/// (v92), and `url` may be empty. The read side is
/// `paged.collection("hyperlinks")` — NOT `paged.links()`, which is the
/// placed-asset link list and stays empty here.
pub(crate) fn paged_insert_hyperlink(
    _this: &JsValue,
    args: &[JsValue],
    ctx: &mut Context,
) -> JsResult<JsValue> {
    let story_id = args
        .get_or_undefined(0)
        .to_string(ctx)?
        .to_std_string_escaped();
    let start = args.get_or_undefined(1).to_number(ctx)? as u32;
    let end = args.get_or_undefined(2).to_number(ctx)? as u32;
    let url = args
        .get_or_undefined(3)
        .to_string(ctx)?
        .to_std_string_escaped();
    let page = opt_string(args.get_or_undefined(4), ctx).map(PageId);
    let anchor = opt_string(args.get_or_undefined(5), ctx);
    Ok(apply_bool(&Mutation::InsertHyperlink {
        story_id,
        start,
        end,
        url,
        page,
        anchor,
    }))
}

/// `paged.deleteHyperlink(hyperlinkId)` — delete a hyperlink of any origin
/// by its `Hyperlink` id (`Mutation::DeleteHyperlink`, ADR 164): its text
/// stops linking. Ids come from `paged.collection("hyperlinks")`.
pub(crate) fn paged_delete_hyperlink(
    _this: &JsValue,
    args: &[JsValue],
    ctx: &mut Context,
) -> JsResult<JsValue> {
    let hyperlink_id = args
        .get_or_undefined(0)
        .to_string(ctx)?
        .to_std_string_escaped();
    Ok(apply_bool(&Mutation::DeleteHyperlink { hyperlink_id }))
}

/// `paged.editHyperlink(hyperlinkId, { name?, url?, pageId?, anchor? })` —
/// rename a hyperlink or send it somewhere new (`Mutation::EditHyperlink`,
/// ADR 164); `anchor` (a text anchor, v92) wins over `pageId`, `pageId`
/// over `url`, and an empty `name` clears the name.
pub(crate) fn paged_edit_hyperlink(
    _this: &JsValue,
    args: &[JsValue],
    ctx: &mut Context,
) -> JsResult<JsValue> {
    let hyperlink_id = args
        .get_or_undefined(0)
        .to_string(ctx)?
        .to_std_string_escaped();
    let (mut name, mut url, mut page, mut anchor) = (None, None, None, None);
    if let Some(o) = args.get_or_undefined(1).as_object() {
        let raw = o.get(js_string!("name"), ctx)?;
        if !raw.is_undefined() && !raw.is_null() {
            name = Some(raw.to_string(ctx)?.to_std_string_escaped());
        }
        (url, anchor) = (prop_string(&o, "url", ctx), prop_string(&o, "anchor", ctx));
        page = prop_string(&o, "pageId", ctx).map(PageId);
    }
    let edit = Mutation::EditHyperlink {
        hyperlink_id,
        name,
        url,
        page,
        anchor,
    };
    Ok(apply_bool(&edit))
}

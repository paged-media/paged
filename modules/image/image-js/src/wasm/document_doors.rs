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

//! What the session needs to answer exactly for the document it holds
//! (image ADR 489): a preview taken back without a trace, and the
//! resolution a PSD declares.

use std::cell::RefCell;

use super::*;
use crate::layers::history::HistoryMark;

thread_local! {
    /// The image and the state a preview started from.
    static MARK: RefCell<Option<(u32, HistoryMark)>> = const { RefCell::new(None) };
}

/// Remember the open stack as it is, its redo list included, for
/// [`layers_history_restore`]. A second mark replaces the first.
#[wasm_bindgen]
pub fn layers_history_mark() -> Result<(), JsValue> {
    with_stack(|d| {
        MARK.with(|m| *m.borrow_mut() = Some((d.handle, d.stack.history_mark())));
        Ok(())
    })
}

/// Put the stack back exactly as [`layers_history_mark`] found it: layers,
/// selection, undo and redo. The mark stays for the next preview. `false`
/// without a mark of this image.
#[wasm_bindgen]
pub async fn layers_history_restore() -> Result<bool, JsValue> {
    with_stack_async(|mut doc| async move {
        let mark = MARK.with(|m| {
            let b = m.borrow();
            b.as_ref()
                .filter(|(h, _)| *h == doc.handle)
                .map(|(_, mark)| mark.clone())
        });
        let Some(mark) = mark else {
            return (doc, Ok(false));
        };
        doc.stack.history_restore(mark);
        let out = after_history_move(&mut doc, String::new()).await;
        (doc, out.map(|_| true))
    })
    .await
}

/// Forget the mark (the preview was kept, or its image closed).
#[wasm_bindgen]
pub fn layers_history_release() {
    MARK.with(|m| *m.borrow_mut() = None);
}

/// Declare `ppi` as the retained PSD's resolution (image resource 1005).
/// The same value leaves the file's bytes alone. Answers whether it
/// changed.
#[wasm_bindgen]
pub fn psd_write_ppi(psd_handle: u32, ppi: f64) -> Result<bool, JsValue> {
    PSDS.with(|m| {
        let mut map = m.borrow_mut();
        let file = map
            .get_mut(&psd_handle)
            .ok_or_else(|| JsValue::from_str(&format!("unknown psd handle {psd_handle}")))?;
        Ok(file.resources.set_ppi(ppi))
    })
}

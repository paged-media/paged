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

//! The WebGPU presenter of one canvas, and how it is asked of the browser.

use std::cell::RefCell;
use std::rc::Rc;

use wasm_bindgen::prelude::*;

/// Where `initGpu` puts the presenter once the browser has answered.
///
/// No exported method may be an `async fn`: wasm-bindgen takes the
/// method's `&self` / `&mut self` borrow inside the future, on its first
/// poll, and holds it until the future settles. Every other call on the
/// worker in that window — a render tick, the gesture drain, the
/// editor's debounced resolver — then throws "recursive use of an object
/// detected which would lead to unsafe aliasing in rust", and the worker
/// dies. So the methods that wait on the browser return a
/// `js_sys::Promise` whose future owns this `Rc` (or a
/// [`paged_gpu::PendingReadback`]) and no borrow of the worker, and the
/// `RefCell` is only ever borrowed synchronously.
/// (`tests/it/no_async_exports.rs` keeps it that way.)
pub(crate) type GpuSlot = Rc<RefCell<Option<paged_gpu::SurfacePresenter>>>;

/// Bind `canvas` to a device of its own and put the presenter in `slot`.
pub(crate) fn open_presenter(
    slot: GpuSlot,
    canvas: web_sys::OffscreenCanvas,
    width: u32,
    height: u32,
) -> js_sys::Promise {
    wasm_bindgen_futures::future_to_promise(async move {
        match paged_gpu::SurfacePresenter::new_offscreen(canvas, width, height).await {
            Ok(p) => {
                *slot.borrow_mut() = Some(p);
                Ok(JsValue::TRUE)
            }
            Err(e) => {
                web_sys::console::warn_1(&format!("no GPU surface: {e}").into());
                Ok(JsValue::FALSE)
            }
        }
    })
}

pub(crate) fn destroy_device_of(slot: &GpuSlot) -> bool {
    match slot.borrow().as_ref() {
        Some(p) => {
            p.destroy_device();
            true
        }
        None => false,
    }
}

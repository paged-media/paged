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

//! A canvas a module's own frames are drawn on, beside the pages' (engine ADR
//! 1584).

use wasm_bindgen::prelude::*;

use crate::by_turns;
use crate::gpu_slot::{destroy_device_of, open_presenter, GpuSlot};
use crate::wasm::CanvasWorker;

/// One canvas and what it keeps between frames. Its device is its own: several
/// show at once, and losing one leaves the others drawing. A frame is
/// `paged-view-scene` bytes, in points; its text is set in the faces of the
/// `engine` it is drawn with, which needs no document open.
#[wasm_bindgen]
#[derive(Default)]
pub struct ViewCanvas {
    view: paged_canvas::view_surface::ViewSurface,
    presenter: GpuSlot,
}

#[wasm_bindgen]
impl ViewCanvas {
    /// Draw on `canvas` with the GPU. Sizes are device pixels. Resolves
    /// `false` when the browser grants no device.
    #[wasm_bindgen(unchecked_return_type = "Promise<boolean>")]
    pub fn init(
        &self,
        canvas: web_sys::OffscreenCanvas,
        width: u32,
        height: u32,
    ) -> js_sys::Promise {
        open_presenter(self.presenter.clone(), canvas, width, height)
    }

    pub fn resize(&mut self, width: u32, height: u32) {
        if let Some(p) = self.presenter.borrow_mut().as_mut() {
            p.resize(width, height);
        }
    }

    /// Show a frame. `zoom` is 1 at 100 % (96 CSS pixels an inch). Returns
    /// `false` when there is no device to draw with.
    pub fn present(
        &mut self,
        engine: &CanvasWorker,
        scene: &[u8],
        zoom: f32,
        dpr: f32,
    ) -> Result<bool, JsValue> {
        let mut presenter = self.presenter.borrow_mut();
        let Some(presenter) = presenter.as_mut().filter(|p| p.lost_reason().is_none()) else {
            return Ok(false);
        };
        let frame = self
            .view
            .frame(scene, engine.core.view_fonts())
            .map_err(|e| JsValue::from_str(&e.to_string()))?;
        let viewport = paged_gpu::Viewport {
            base_scale: 96.0 / 72.0,
            zoom,
            pan_x: 0.0,
            pan_y: 0.0,
            dpr,
        };
        let texts: Vec<_> = frame.texts.iter().filter_map(stamp_of).collect();
        match presenter.present_view(&frame.list, &texts, viewport, frame.background) {
            Ok(()) => Ok(true),
            Err(e) => {
                web_sys::console::warn_1(&format!("a module's frame: {e}").into());
                Ok(false)
            }
        }
    }

    /// [`Self::present`] where there is no GPU: the frame as `width` x
    /// `height` device pixels, opaque RGBA.
    pub fn paint(
        &mut self,
        engine: &CanvasWorker,
        scene: &[u8],
        width: u32,
        height: u32,
        zoom: f32,
        dpr: f32,
    ) -> Result<wasm_bindgen::Clamped<Vec<u8>>, JsValue> {
        let scale = 96.0 / 72.0 * zoom * dpr;
        self.view
            .raster(scene, engine.core.view_fonts(), (width, height), scale)
            .map(wasm_bindgen::Clamped)
            .map_err(|e| JsValue::from_str(&e.to_string()))
    }

    /// Give the canvas a picture, as its file has it, under the key its
    /// frames name it with. Returns `false` when the engine cannot read it;
    /// it is then not asked for again. It is kept until it is forgotten.
    #[wasm_bindgen(js_name = setPicture)]
    pub fn set_picture(&mut self, key: &str, bytes: &[u8]) -> bool {
        self.view.set_picture(key, bytes)
    }

    /// Let every picture go.
    #[wasm_bindgen(js_name = forgetPictures)]
    pub fn forget_pictures(&mut self) {
        self.view.forget_picture(None);
    }

    /// The keys of the pictures the last frame shows and was never given.
    #[wasm_bindgen(js_name = picturesWanted)]
    pub fn pictures_wanted(&self) -> Vec<String> {
        self.view.pictures_wanted().to_vec()
    }

    /// [`CanvasWorker::stand_ins_wanted`] of the last frame.
    #[wasm_bindgen(js_name = standInsWanted)]
    pub fn stand_ins_wanted(&self) -> Vec<String> {
        by_turns(self.view.stand_ins_wanted())
    }

    /// Why the GPU device was lost; `undefined` while it serves.
    #[wasm_bindgen(js_name = lostReason)]
    pub fn lost_reason(&self) -> Option<String> {
        let presenter = self.presenter.borrow();
        presenter.as_ref().and_then(|p| p.lost_reason())
    }

    /// After a loss: a new device on the same canvas. Resolves `false` when
    /// the browser grants none now; the canvas is kept, so it can be asked
    /// again.
    #[wasm_bindgen(unchecked_return_type = "Promise<boolean>")]
    pub fn recover(&self) -> js_sys::Promise {
        let slot = self.presenter.clone();
        wasm_bindgen_futures::future_to_promise(async move {
            let Some(old) = slot.borrow_mut().take() else {
                return Ok(JsValue::FALSE);
            };
            let (presenter, drawing) = match old.try_recover().await {
                Ok(p) => (p, true),
                Err(failed) => (failed.0, false),
            };
            *slot.borrow_mut() = Some(presenter);
            Ok(JsValue::from_bool(drawing))
        })
    }

    /// Lose the device on purpose (tests).
    #[wasm_bindgen(js_name = simulateLoss)]
    pub fn simulate_loss(&self) -> bool {
        destroy_device_of(&self.presenter)
    }
}

/// A frame's text, as the presenter keeps it.
fn stamp_of(
    placed: &paged_canvas::view_surface::PlacedText,
) -> Option<paged_gpu::view_frame::Stamp<'_>> {
    Some(paged_gpu::view_frame::Stamp {
        before: placed.before,
        id: placed.text.id,
        shape: placed.text.outline()?,
        color: placed.color,
        at: placed.at,
        turn: placed.turn,
    })
}

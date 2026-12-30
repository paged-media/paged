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

//! The module's actions (`image_engine::actions`, image ADR 496) for the
//! bundle, which registers them with the host's action registry.

use paged_action::{ActionError, ActionValue};
use serde_json::{Map, Value};

use super::*;
use crate::actions::{actions, cut_out, picture, REMOVE_BACKGROUND};

/// An action's answer: an encoded picture, or a value as JSON.
#[wasm_bindgen]
pub struct ActionOut {
    bytes: Option<Vec<u8>>,
    media_type: String,
    value: Option<String>,
}

#[wasm_bindgen]
impl ActionOut {
    #[wasm_bindgen(getter)]
    pub fn bytes(&self) -> Option<js_sys::Uint8Array> {
        self.bytes.as_deref().map(js_sys::Uint8Array::from)
    }

    #[wasm_bindgen(getter)]
    pub fn media_type(&self) -> String {
        self.media_type.clone()
    }

    #[wasm_bindgen(getter)]
    pub fn value(&self) -> Option<String> {
        self.value.clone()
    }
}

/// An action's refusal, worded as the registry words it.
fn failed(action: &str, message: String) -> JsValue {
    let e = ActionError::Failed {
        action: action.to_string(),
        message,
    };
    js_sys::Error::new(&e.to_string()).into()
}

fn out(action: &str, r: Result<ActionValue, String>) -> Result<ActionOut, JsValue> {
    match r.map_err(|e| failed(action, e))? {
        ActionValue::Asset { bytes, media_type } => Ok(ActionOut {
            bytes: Some(bytes),
            media_type,
            value: None,
        }),
        ActionValue::Value(v) => Ok(ActionOut {
            bytes: None,
            media_type: String::new(),
            value: Some(v.to_string()),
        }),
        other => Err(failed(action, format!("gave {}", other.kind().name()))),
    }
}

fn params_of(action: &str, params: &str) -> Result<Map<String, Value>, JsValue> {
    serde_json::from_str(params).map_err(|e| failed(action, e.to_string()))
}

/// Run the action `id` on an encoded picture; `params` is JSON.
#[wasm_bindgen]
pub fn run_action(
    id: &str,
    bytes: Vec<u8>,
    media_type: String,
    params: &str,
) -> Result<ActionOut, JsValue> {
    let action = actions()
        .into_iter()
        .find(|a| a.id() == id)
        .ok_or_else(|| JsValue::from(js_sys::Error::new(&format!("no action {id}"))))?;
    let params = params_of(id, params)?;
    out(
        id,
        action.run(&ActionValue::Asset { bytes, media_type }, &params),
    )
}

/// The picture a model cuts out for `remove-background`: straight RGBA8.
#[wasm_bindgen]
pub struct ActionPixels {
    pub width: u32,
    pub height: u32,
    rgba: js_sys::Uint8Array,
}

#[wasm_bindgen]
impl ActionPixels {
    #[wasm_bindgen(getter)]
    pub fn rgba(&self) -> js_sys::Uint8Array {
        self.rgba.clone()
    }
}

/// Decode `remove-background`'s input for the model.
#[wasm_bindgen]
pub fn background_picture(bytes: &[u8], media_type: &str) -> Result<ActionPixels, JsValue> {
    let p = picture(bytes, media_type).map_err(|e| failed(REMOVE_BACKGROUND, e))?;
    Ok(ActionPixels {
        width: p.image.width,
        height: p.image.height,
        rgba: js_sys::Uint8Array::from(&p.image.rgba.to_rgba8()[..]),
    })
}

/// `remove-background` with the model's foreground `mask` (255 keeps, 0
/// clears).
#[wasm_bindgen]
pub fn cut_out_background(
    bytes: &[u8],
    media_type: &str,
    mask: &[u8],
    params: &str,
) -> Result<ActionOut, JsValue> {
    let id = REMOVE_BACKGROUND;
    let params = params_of(id, params)?;
    out(
        id,
        picture(bytes, media_type).and_then(|p| cut_out(&p, mask, &params)),
    )
}

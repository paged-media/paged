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

//! The typed commands that name what they change, as operations of the
//! object model. The module's other commands act on the image open in the
//! editor.

use serde_json::{json, Map, Value};

use super::canvas::QUARTER_TURNS;

/// The module's addresses begin with this.
pub const PREFIX: &str = "plugin:media.paged.image/";
const COMMAND: &str = "media.paged.image.command.";

/// What an operation needs to know of the image it changes.
#[derive(Debug, Clone, Copy, Default)]
pub struct Facts {
    pub width: u32,
    pub height: u32,
    pub next_layer: u32,
}

/// The image a command acts on when it needs [`Facts`] of it.
pub fn asks(command: &str, args: &Map<String, Value>) -> Option<String> {
    match command.strip_prefix(COMMAND)? {
        "addLayerMaskHideAll" => {
            let layer = args.get("layer")?.as_str()?;
            let (frame, _) = layer
                .strip_prefix(PREFIX)?
                .strip_prefix("layer/")?
                .split_once('/')?;
            Some(format!("{PREFIX}image/{frame}"))
        }
        "applyAdjustment" => {
            args.get("name")?;
            Some(args.get("image")?.as_str()?.to_string())
        }
        _ => None,
    }
}

/// The operations `command` is, one undo step together; `None` for a
/// command that acts on the image open in the editor.
pub fn ops(
    command: &str,
    args: &Map<String, Value>,
    facts: Facts,
) -> Option<Result<Vec<Value>, String>> {
    let name = command.strip_prefix(COMMAND)?;
    let arg = |k: &str| args.get(k).cloned().unwrap_or(Value::Null);
    let given = |k: &str| args.get(k).filter(|v| !v.is_null()).cloned();
    let kind = |k: &str| format!("{PREFIX}{k}");
    let create = |k: &str, within: Value, props: Value| json!({ "op": "create", "kind": kind(k), "within": within, "props": props });
    let set = |address: Value, path: &str, value: Value| json!({ "op": "set", "address": address, "path": path, "value": value });
    // The layer named, as `<frame>/<layer id>`.
    let on = || {
        let address = arg("layer");
        let layer = address.as_str().and_then(|a| a.strip_prefix(PREFIX));
        match layer.and_then(|l| l.strip_prefix("layer/")) {
            Some(rest) => Ok(rest.to_string()),
            None => Err(format!(
                "{} is not a paged.image layer",
                address.as_str().unwrap_or("this")
            )),
        }
    };
    let one = |op: Value| Some(Ok(vec![op]));
    let on_layer = |f: &dyn Fn(String) -> Vec<Value>| Some(on().map(f));
    match name {
        "addLayer" => one(create(
            "layer",
            arg("image"),
            json!({ "name": arg("name") }),
        )),
        "addLayerMask" => on_layer(&|_| vec![create("mask", arg("layer"), json!({}))]),
        "addLayerMaskHideAll" => on_layer(&|layer| {
            let mask = json!(kind(&format!("mask/{layer}")));
            vec![
                create("mask", arg("layer"), json!({})),
                set(mask, "content", json!(hidden(facts))),
            ]
        }),
        "convertLayerToSmart" => {
            on_layer(&|_| vec![create("smartObject", arg("layer"), json!({}))])
        }
        "cropImage" => one(set(arg("image"), "crop", arg("bounds"))),
        "canvasSize" => {
            let mut size = args.clone();
            size.remove("image");
            one(set(arg("image"), "canvasSize", Value::Object(size)))
        }
        "applyAdjustment" => {
            let image = arg("image");
            let named = image.as_str().unwrap_or("this");
            let Some(frame) = named.strip_prefix(&kind("image/")) else {
                return Some(Err(format!("{named} is not a paged.image image")));
            };
            let mut ops = vec![create("adjustment", image.clone(), arg("params"))];
            if let Some(name) = given("name") {
                let layer = kind(&format!("layer/{frame}/{}", facts.next_layer));
                ops.push(set(json!(layer), "name", name));
            }
            Some(Ok(ops))
        }
        "filterRegion" => {
            let mut filter = args.clone();
            filter.remove("layer");
            on_layer(&|_| vec![set(arg("layer"), "filter", Value::Object(filter.clone()))])
        }
        "replaceLayerPixels" => one(set(arg("layer"), "pixelSource", arg("source"))),
        turn if QUARTER_TURNS.iter().any(|(n, _)| *n == turn) => {
            one(set(given("image")?, "transform", json!(turn)))
        }
        _ => None,
    }
}

/// A mask that hides everything, as the picture its content is (base64).
fn hidden(facts: Facts) -> String {
    use base64::Engine as _;
    let n = facts.width as usize * facts.height as usize;
    let black = [0, 0, 0, 255].repeat(n);
    let png = crate::saveback::encode_rgba8(
        &black,
        facts.width,
        facts.height,
        crate::saveback::RasterFormat::Png,
    );
    base64::engine::general_purpose::STANDARD.encode(png.unwrap_or_default())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(command: &str, args: Value) -> Option<Result<Vec<Value>, String>> {
        let args = args.as_object().cloned().unwrap_or_default();
        let facts = Facts {
            width: 2,
            height: 1,
            next_layer: 7,
        };
        ops(&format!("{COMMAND}{command}"), &args, facts)
    }

    #[test]
    fn a_command_is_the_operations_it_stands_for() {
        let image = format!("{PREFIX}image/u5");
        let layer = format!("{PREFIX}layer/u5/3");
        let turn = run("rotateCw", json!({ "image": image })).unwrap().unwrap();
        assert_eq!(turn[0]["value"], "rotateCw");
        assert!(run("rotateCw", json!({})).is_none(), "on the open image");
        assert!(run("addGuide", json!({})).is_none());
        let named = json!({ "image": image, "name": "Warm", "params": { "exposure.ev": 1 } });
        let named = run("applyAdjustment", named).unwrap().unwrap();
        assert_eq!(named[1]["address"], format!("{PREFIX}layer/u5/7"));
        let hidden = run("addLayerMaskHideAll", json!({ "layer": layer }))
            .unwrap()
            .unwrap();
        assert_eq!(hidden[1]["address"], format!("{PREFIX}mask/u5/3"));
        let why = run("addLayerMask", json!({ "layer": image }))
            .unwrap()
            .unwrap_err();
        assert!(why.ends_with("is not a paged.image layer"), "{why}");
        let args = json!({ "layer": layer }).as_object().cloned().unwrap();
        let of = asks(&format!("{COMMAND}addLayerMaskHideAll"), &args);
        assert_eq!(of, Some(image));
    }
}

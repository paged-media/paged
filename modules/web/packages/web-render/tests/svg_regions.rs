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

//! An SVG in a web frame, inline or as a picture, whose pattern, mask or
//! filter region leaves the f32 range on its shape: the paint, mask or filter
//! is skipped and the frame still renders. The published usvg 0.46 unwraps
//! the region, and a panic ends the wasm renderer (`vendor/README.md`).

use web_render::capture::render_and_lower;

/// (what overflows, the `<defs>`, the shape).
const CASES: &[(&str, &str, &str)] = &[
    (
        "a pattern on its shape",
        r##"<pattern id="p" width="1e30" height="1e-9"><rect width="1" height="1" fill="#f00"/></pattern>"##,
        r##"<rect width="1e9" height="1e9" fill="url(#p)"/>"##,
    ),
    (
        "a mask on its shape",
        r##"<mask id="p" width="1e30" height="1"><rect width="1" height="1" fill="#fff"/></mask>"##,
        r##"<rect width="1e9" height="1e9" mask="url(#p)"/>"##,
    ),
    (
        "a filter on its shape",
        r##"<filter id="p" width="1e30" height="1"><feGaussianBlur stdDeviation="1"/></filter>"##,
        r##"<rect width="1e9" height="1e9" filter="url(#p)"/>"##,
    ),
    (
        "a filter function",
        "",
        r##"<rect width="3e38" height="3e38" filter="blur(2)"/>"##,
    ),
    (
        "a flood on its shape",
        r##"<filter id="p" primitiveUnits="objectBoundingBox"><feFlood width="1e30" height="1"/></filter>"##,
        r##"<rect width="1e9" height="1e9" filter="url(#p)"/>"##,
    ),
    (
        "a primitive in its filter",
        r##"<filter id="p" filterUnits="userSpaceOnUse" x="0" y="0" width="1e9" height="1e9" primitiveUnits="objectBoundingBox"><feGaussianBlur width="1e30" height="1" stdDeviation="1"/></filter>"##,
        r##"<rect width="10" height="10" filter="url(#p)"/>"##,
    ),
];

#[test]
fn a_region_out_of_range_is_skipped_and_the_frame_renders() {
    let mut panicked = Vec::new();
    for (what, defs, shape) in CASES {
        let svg = format!(
            r#"<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><defs>{defs}</defs>{shape}</svg>"#
        );
        let uri = svg
            .replace('%', "%25")
            .replace('#', "%23")
            .replace('"', "'");
        for (lane, html) in [
            ("inline", format!("<p>before</p>{svg}")),
            (
                "img",
                format!(r#"<p>before</p><img src="data:image/svg+xml,{uri}">"#),
            ),
        ] {
            // A fresh thread: the font context is per engine thread.
            let run = std::thread::spawn(move || {
                let low = render_and_lower(&html, 400, 300);
                serde_json::to_string(&low.layer).unwrap()
            });
            match run.join() {
                Ok(layer) => assert!(layer.contains("before"), "{what}, {lane}: {layer}"),
                Err(_) => panicked.push(format!("{what}, {lane}")),
            }
        }
    }
    assert!(panicked.is_empty(), "panicked: {panicked:#?}");
}

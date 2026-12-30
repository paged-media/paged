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

//! Place as vectors (publish ADR 658): a page lowered into an engine
//! snippet (`paged_scene::snippet::ItemSnippet`) that the engine's own paste
//! (`InsertSnippet`, engine ADR 193) grafts onto a document. These read the
//! snippet itself: the paste and its undo are the engine's, tested there, and
//! this workspace must not link the mutation engine (it would build the
//! unpatched flo_curves, see the publish workflow's guard).

mod support;

use paged_scene::snippet::{ItemSnippet, SNIPPET_FORMAT};
use pdf_import::snippet::{place, PlaceRequest};
use support::{obj, pdf, Obj};

fn request(page: usize) -> PlaceRequest {
    serde_json::from_value(serde_json::json!({
        "page": page,
        "placement": [1.0, 0.0, 0.0, 1.0, 50.0, 60.0],
        "name": "art"
    }))
    .expect("request")
}

/// The snippet a placement wrote, as the engine reads it.
fn snippet(json: &str) -> ItemSnippet {
    let s: ItemSnippet = serde_json::from_str(json).expect("a snippet");
    assert_eq!(s.format, SNIPPET_FORMAT);
    s
}

const ART: &str = "1 0 0 rg 10 10 100 50 re f 0 0 1 RG 2 w 10 100 m 100 150 l S q 120 20 m 180 20 l 150 80 l h W n 0 1 0 rg 100 0 100 100 re f 1 1 0 rg 0 0 300 30 re f Q";

#[test]
#[allow(non_snake_case)]
fn a_page_lowers_to_native_items_in_one_group__feat__editor_shell_import_svg_pdf_vectors() {
    let bytes = pdf(200.0, 200.0, "", ART, &[]);
    let r = place(&bytes, &request(0)).expect("placed");
    assert_eq!(r.counts.clip_groups, 1, "{:?}", r.counts);
    assert!(r.counts.paths >= 3);
    // One group wraps what landed, named after the file.
    let s = snippet(&r.snippet);
    let spread = &s.spread;
    assert_eq!(spread.frames_in_order.len(), 1);
    assert!(
        spread.groups.iter().any(|g| g.clip),
        "the clip group landed"
    );
    assert!(spread.item_names.values().any(|n| n == "art"));
    // The red rectangle sits at the placement: (10, 200-10-50) + (50, 60).
    let red = spread
        .polygons
        .iter()
        .find(|p| p.fill_color.as_deref() == Some("Color/pdf_255_0_0"))
        .expect("the red rectangle");
    assert_eq!(red.bounds.left, 60.0);
    assert_eq!(red.bounds.top, 200.0);
    assert!(s.resources.colors.contains_key("Color/pdf_255_0_0"));
}

#[test]
#[allow(non_snake_case)]
fn a_gradient_lands_with_its_ramp_where_the_pdf_drew_it__feat__editor_shell_import_svg_pdf_vectors()
{
    let sh = "<< /ShadingType 2 /ColorSpace /DeviceRGB /Coords [20 0 180 0] /Extend [true true] /Function << /FunctionType 2 /Domain [0 1] /C0 [1 0 0] /C1 [0 0 1] /N 1 >> >>";
    let bytes = pdf(
        200.0,
        200.0,
        &format!("/Shading << /Sh0 {} 0 R >>", obj(1, 0)),
        "q 20 50 160 100 re W n /Sh0 sh Q",
        &[Obj(sh.into())],
    );
    let r = place(&bytes, &request(0)).expect("placed");
    assert_eq!(r.counts.gradients, 1);
    let s = snippet(&r.snippet);
    let p = &s.spread.polygons[0];
    let id = p.fill_color.as_deref().expect("filled");
    assert!(id.starts_with("Gradient/pdf_"), "{id}");
    assert_eq!(p.gradient_fill_start, Some([70.0, 260.0]));
    assert_eq!(p.gradient_fill_length, Some(160.0));
    assert_eq!(p.gradient_fill_angle, Some(0.0));
    assert!(s.resources.gradients.contains_key(id));
}

#[test]
#[allow(non_snake_case)]
fn a_soft_mask_lands_as_an_opacity_mask__feat__editor_shell_import_svg_pdf_vectors() {
    let mask_form = "<< /Type /XObject /Subtype /Form /BBox [0 0 200 200] /Group << /S /Transparency /CS /DeviceRGB >> /Length 26 >>\nstream\n1 1 1 rg 40 40 80 80 re f\nendstream";
    let gs = format!(
        "<< /Type /ExtGState /SMask << /S /Luminosity /G {} 0 R >> >>",
        obj(1, 1)
    );
    let bytes = pdf(
        200.0,
        200.0,
        &format!("/ExtGState << /G0 {} 0 R >>", obj(1, 0)),
        "/G0 gs 1 0 0 rg 0 0 200 200 re f",
        &[Obj(gs), Obj(mask_form.into())],
    );
    let r = place(&bytes, &request(0)).expect("placed");
    assert_eq!(r.counts.opacity_masks, 1, "{:?}", r.losses);
    let s = snippet(&r.snippet);
    let spread = &s.spread;
    assert_eq!(
        spread.opacity_masks.len(),
        1,
        "the snippet carries the mask"
    );
    let (target, mask) = spread.opacity_masks.iter().next().expect("one");
    assert!(spread
        .polygons
        .iter()
        .any(|p| p.self_id.as_deref() == Some(target)));
    assert!(spread
        .polygons
        .iter()
        .any(|p| p.self_id.as_deref() == Some(mask.mask_item.as_str())));
    assert!(!spread
        .frames_in_order
        .iter()
        .any(|r| matches!(r, paged_model::FrameRef::Polygon(i) if spread.polygons[*i].self_id.as_deref() == Some(mask.mask_item.as_str()))));
}

#[test]
#[allow(non_snake_case)]
fn text_frames_land_where_their_runs_paint__feat__editor_shell_import_svg_pdf_vectors() {
    // A rectangle, two lines of text, a rectangle over them: the text lands
    // as one frame between the two.
    let bytes = pdf(
        200.0,
        200.0,
        "/Font << /F0 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >>",
        "0.9 g 0 0 200 200 re f 0 g BT /F0 12 Tf 14 TL 20 150 Td (Hello there) Tj T* (again) Tj ET \
         1 0 0 rg 20 20 10 10 re f",
        &[],
    );
    let mut req = request(0);
    req.placement = [2.0, 0.0, 0.0, 2.0, 50.0, 60.0];
    let r = place(&bytes, &req).expect("placed");
    assert_eq!(r.counts.text_frames, 1);
    assert_eq!(r.fonts.iter().collect::<Vec<_>>(), ["Helvetica"]);
    let s = snippet(&r.snippet);
    let paragraph = &s.stories[0].story.paragraphs[0];
    // Its look is on the text: the document it lands in has other styles.
    assert_eq!(paragraph.paragraph_style, None);
    let run = &paragraph.runs[0];
    assert!(run.text.starts_with("Hello there"), "{:?}", run.text);
    assert_eq!(run.font.as_deref(), Some("Helvetica"));
    assert_eq!(run.point_size, Some(24.0));
    let order = &s.spread.groups.last().expect("the group").members;
    assert!(
        matches!(
            order.as_slice(),
            [
                paged_model::FrameRef::Polygon(_),
                paged_model::FrameRef::TextFrame(_),
                paged_model::FrameRef::Polygon(_)
            ]
        ),
        "{order:?}"
    );

    // A family the host lacks: the same text as outlines.
    req.missing_fonts = vec!["Helvetica".into()];
    let r = place(&bytes, &req).expect("placed");
    assert_eq!((r.counts.text_frames, r.counts.paths > 2), (0, true));
}

#[test]
#[allow(non_snake_case)]
fn a_clip_outline_crops_a_converted_frame__feat__editor_shell_import_svg_pdf_vectors() {
    let bytes = pdf(200.0, 200.0, "", ART, &[]);
    let mut req = request(0);
    req.clip = Some(vec![
        [50.0, 60.0],
        [150.0, 60.0],
        [150.0, 160.0],
        [50.0, 160.0],
    ]);
    let r = place(&bytes, &req).expect("placed");
    let s = snippet(&r.snippet);
    let spread = &s.spread;
    let root = spread.frames_in_order.last().copied().expect("root");
    let paged_model::FrameRef::Group(gi) = root else {
        panic!("{root:?}");
    };
    assert!(spread.groups[gi].clip, "the root clips to the frame");
}

#[test]
#[allow(non_snake_case)]
fn a_bad_request_is_refused__feat__editor_shell_import_svg_pdf_vectors() {
    let bytes = pdf(200.0, 200.0, "", ART, &[]);
    let mut req = request(0);
    req.placement = [0.0, 0.0, 0.0, 0.0, 0.0, 0.0];
    assert_eq!(place(&bytes, &req).unwrap_err().code(), "invalidRequest");
    assert_eq!(place(&bytes, &request(3)).unwrap_err().code(), "noSuchPage");
    let empty = pdf(200.0, 200.0, "", "", &[]);
    assert_eq!(place(&empty, &request(0)).unwrap_err().code(), "empty");
}

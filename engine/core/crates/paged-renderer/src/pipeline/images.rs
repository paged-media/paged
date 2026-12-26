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

//! Placed-image emission for rectangle / polygon / oval hosts:
//! link resolution (URI, inline base64, decode-failure triage),
//! fit/crop transforms, clipping, and the per-page image cache.

use super::*;

/// The intent and black-point compensation a placed picture's colours
/// convert with: the frame's `ImageRenderingIntent` when it names one,
/// else the document's Color Settings intent; BPC is the document's (an
/// IDML picture carries no BPC of its own).
pub(super) fn image_rendering(
    options: &PipelineOptions,
    meta: Option<&paged_model::ImageMetadata>,
) -> paged_color::cms::Rendering {
    let intent = meta
        .and_then(|m| m.explicit_rendering_intent())
        .and_then(paged_color::Intent::from_name)
        .unwrap_or(options.cmyk_intent);
    paged_color::cms::Rendering::new(intent, options.cmyk_bpc)
}

/// The cache key of a picture decoded with `rendering`: the plain key for
/// the engine default (so every existing lookup by link or element still
/// finds it), a suffixed one otherwise, so a picture decoded under two
/// renderings is two entries and a Color Settings change never serves a
/// stale conversion.
pub(super) fn rendering_key(
    base: &str,
    rendering: paged_color::cms::Rendering,
) -> std::borrow::Cow<'_, str> {
    if rendering == paged_color::cms::Rendering::default() {
        std::borrow::Cow::Borrowed(base)
    } else {
        std::borrow::Cow::Owned(format!(
            "{base}#rendering={}/{}",
            rendering.intent.name(),
            if rendering.bpc { "bpc" } else { "nobpc" }
        ))
    }
}

/// The decoded picture the build cached for `base` (a link, or
/// [`inline_image_cache_key`]'s key), whichever rendering it was decoded
/// under: a document whose Color Settings name another intent caches it
/// only under [`rendering_key`]'s suffixed key. The original file and the
/// pixel size, what a reader outside the build asks for, are the same in
/// every entry; the plain key wins, then the first suffixed one by name.
pub fn cached_picture<'c>(
    cache: &'c HashMap<String, paged_compose::DecodedImage>,
    base: &str,
) -> Option<&'c paged_compose::DecodedImage> {
    cache.get(base).or_else(|| {
        cache
            .iter()
            .filter(|(key, _)| {
                key.strip_prefix(base)
                    .is_some_and(|rest| rest.starts_with("#rendering="))
            })
            .min_by(|a, b| a.0.cmp(b.0))
            .map(|(_, img)| img)
    })
}

/// Record a render diagnostic for a placed image that didn't resolve.
/// Shared by the rectangle / polygon / oval image emitters so the
/// "missing link" / "decode failed" signals are reported consistently.
/// A no-op for `Resolved`, for non-image frames, and for the inline-PDF
/// fall-through (which intentionally renders the frame fill instead of a
/// placeholder). Pushes onto `page.diagnostics`; the document-level
/// aggregator backfills `page_index`.
fn report_image_resolution(
    page: &mut BuiltPage,
    resolution: &ImageResolution,
    has_image_element: bool,
    has_inline_unrasterizable: bool,
    uri: Option<&str>,
    frame_id: Option<&str>,
) {
    let (code, msg) = match resolution {
        ImageResolution::Resolved(Placed::Raster(id), ..)
            if page
                .list
                .image(*id)
                .is_some_and(|d| super::image_decode::is_eps(&d.encoded)) =>
        {
            (
                DiagnosticCode::ImageDrawnFromPreview,
                "placed EPS drawn from its low-resolution preview (no PostScript interpreter)",
            )
        }
        ImageResolution::DecodeFailed if has_image_element => (
            DiagnosticCode::ImageDecodeFailed,
            "placed image could not be decoded; frame fill used instead",
        ),
        // A frame that names a link is an image frame for this report
        // whether or not it nests a parsed `<Image>`: a picture placed
        // through the authoring doors (`PlaceImage`) sets only the link,
        // and a link that resolves to nothing is missing either way
        // (SCR-14, engine ADR 198).
        ImageResolution::LinkMissing
            if (has_image_element || uri.is_some()) && !has_inline_unrasterizable =>
        {
            (
                DiagnosticCode::ImageLinkMissing,
                "placed image link could not be resolved; placeholder drawn",
            )
        }
        _ => return,
    };
    let mut d = Diagnostic::new(code, msg);
    if let Some(u) = uri {
        d = d.with_uri(u);
    }
    if let Some(f) = frame_id {
        d = d.with_frame(f);
    }
    page.diagnostics.push(d);
}

/// Report a placed PDF that was drawn without something it holds.
fn report_left_out(
    page: &mut BuiltPage,
    left_out: bool,
    uri: Option<&str>,
    frame_id: Option<&str>,
) {
    if !left_out {
        return;
    }
    let mut d = Diagnostic::new(
        DiagnosticCode::ImageContentUnrenderable,
        "part of the placed PDF is not drawn: a tiling pattern, a mesh shading, a Type 3 font or an unusual mask",
    );
    if let Some(u) = uri {
        d = d.with_uri(u);
    }
    if let Some(f) = frame_id {
        d = d.with_frame(f);
    }
    page.diagnostics.push(d);
}

/// A4 — record the inline-EPS/PDF fall-through as
/// `ImageContentUnrenderable`. Only called from the
/// `degraded_asset_markers` branch (alongside the ghost-cross emit) so
/// the default path's diagnostics stay byte-identical to before.
fn report_unrenderable_content(page: &mut BuiltPage, frame_id: Option<&str>) {
    let mut d = Diagnostic::new(
        DiagnosticCode::ImageContentUnrenderable,
        "inline EPS/PDF content cannot be rasterised; frame fill rendered with a ghost-cross marker",
    );
    if let Some(f) = frame_id {
        d = d.with_frame(f);
    }
    page.diagnostics.push(d);
}

/// Resolve, decode, and emit a placed image for a rectangle. Skips
/// silently if `assets` is unset, the resolver returns `None`, or
/// decoding fails — IDMLs without their linked assets should still
/// produce a usable render of the surrounding geometry.
///
/// Two placement paths:
///   1. *Inner* `<Image ItemTransform="...">` present (the
///      InDesign-export shape). The image's pixel rect (0..w, 0..h)
///      maps through that transform into the frame's inner coord
///      space, then through the frame's ItemTransform into spread
///      coords. The image is then *clipped* to the frame's path so
///      cropping / partial-frame placements (a thin slice, a square
///      crop, etc.) match InDesign.
///   2. No inner transform (synthetic IDMLs that omit it, a picture
///      placed through the authoring doors). A named fit with no
///      crops resolves to its transform ([`named_fit_transform`]);
///      otherwise the picture is stretched over the frame bounds minus
///      the `<FrameFittingOption>` crops ([`crop_box_transform`]). Both
///      are transforms and take path 1, clip included: InDesign clips a
///      placed picture to its frame whatever placed it, and an IDML
///      export of the frame spells exactly this transform, so the two
///      must draw the same pixels.
///   3. A picture with no pixel size (nothing to scale) keeps the
///      rect placement without a clip.
///
/// `shadow` is the picture's own drop shadow (R-10: the `<Image>`'s
/// `<TransparencySetting><DropShadowSetting>`, the frame's content
/// target), stamped under the picture's placed box.
pub(super) fn emit_rectangle_image(
    page: &mut BuiltPage,
    rect: &Rectangle,
    options: &PipelineOptions,
    page_image_cache: &mut HashMap<String, paged_compose::ImageId>,
    decoded_cache: &mut HashMap<String, paged_compose::DecodedImage>,
    shadow: Option<paged_compose::DropShadow>,
    rendering: paged_color::cms::Rendering,
) {
    // Routing: a `<Image>`-bearing frame whose link is *missing*
    // gets InDesign's 50% grey + diagonal-X placeholder. A link that
    // resolves but whose payload our decoder can't handle (Q-14) is
    // a different case — InDesign still rasterises it, so we fall
    // through to the frame's intrinsic FillColor instead of stamping
    // a "missing image" badge over what should be real content.
    //
    // Q-03: inline base64 `<Image><Contents>` bytes take precedence
    // over `LinkResourceURI` — when the IDML embeds the JPEG directly
    // we decode straight from those bytes regardless of whether an
    // asset resolver is wired up.
    let resolved = if let Some(bytes) = rect.image_bytes.as_ref() {
        resolve_inline_image_bytes(
            rect.self_id.as_deref(),
            bytes,
            &mut page.list,
            page_image_cache,
            decoded_cache,
            rendering,
            options,
        )
    } else {
        match rect.image_link.as_deref() {
            Some(uri) => resolve_image_id(
                uri,
                options,
                &mut page.list,
                page_image_cache,
                decoded_cache,
                rendering,
            ),
            None => ImageResolution::LinkMissing,
        }
    };
    let resolved = view_pdf_page(resolved, rect.placed_pdf.as_ref());
    report_image_resolution(
        page,
        &resolved,
        rect.has_image_element,
        rect.has_inline_pdf || rect.has_inline_eps,
        rect.image_link.as_deref(),
        rect.self_id.as_deref(),
    );
    if crate::resource_provider::module_shows_the_picture(rect.self_id.as_deref(), options) {
        return;
    }
    let outer = frame_outer_transform(page, rect.item_transform);
    let (id, img_w, img_h) = match resolved {
        ImageResolution::Resolved(id, w, h) => (id, w, h),
        ImageResolution::DecodeFailed => return,
        ImageResolution::LinkMissing => {
            // Q-06: inline `<PDF>` / `<EPS>` content we can't decode
            // (no PDF decoder, no PostScript interpreter) → fall
            // through to the frame's intrinsic FillColor (already
            // emitted by the earlier shape-fill pass) rather than
            // stamping the grey-X missing-image placeholder over it.
            if rect.has_image_element
                && !(rect.has_inline_pdf || rect.has_inline_eps)
                && options.missing_image_placeholder
            {
                emit_rectangle_missing_image_placeholder(page, rect, outer);
            } else if rect.has_image_element
                && (rect.has_inline_pdf || rect.has_inline_eps)
                && options.degraded_asset_markers
            {
                // A4 — interactive builds mark the deliberate fall-
                // through with a stroke-only ghost-cross (no grey
                // fill: content exists, we just can't rasterise it).
                emit_unrenderable_content_ghost_cross(page, rect.bounds, outer);
                report_unrenderable_content(page, rect.self_id.as_deref());
            }
            return;
        }
    };

    let image_t = rect
        .image_item_transform
        .or_else(|| named_fit_transform(rect, img_w, img_h))
        .or_else(|| crop_box_transform(rect, img_w, img_h));
    let id = adjusted_placement(
        page,
        id,
        &rect.image_adjustments,
        &picture_key(
            rect.self_id.as_deref(),
            rect.image_bytes.as_deref(),
            rect.image_link.as_deref(),
            rendering,
        ),
        pt_per_source_px(outer, image_t, rect.bounds, img_w, img_h),
        options,
        page_image_cache,
        decoded_cache,
    );
    if let Some(image_t) = image_t {
        // Path 1: honour the inner Image[ItemTransform] — or, for a
        // frame that names a fit but carries no transform yet (a
        // picture placed through the authoring doors), the transform
        // that fit resolves to: a uniform cover for FillProportionally,
        // clipped by the frame like any other overflow. The image's
        // natural pixel rect (0..w, 0..h) — IDML treats placed-image
        // pixels as 1pt at 72ppi — maps through `image_t` into
        // frame-inner coords, then through `outer` (= page_origin ·
        // frame.ItemTransform) into spread → page coords.
        //
        // `Transform::for_rect_in(rect, t)` builds
        //   t · scale(rect.w, rect.h) · translate(rect.x, rect.y)
        // so passing rect=(0,0,w,h) plus a composed `outer ∘ image_t`
        // gives us exactly the placement we need.
        let composed = outer.compose(&Transform(image_t));
        let img_rect = Rect {
            x: 0.0,
            y: 0.0,
            w: img_w,
            h: img_h,
        };
        // Clip to the frame's rectangular path (in inner coords).
        // We use the rectangle's `bounds` AABB: IDML rectangles are
        // axis-aligned in inner space by definition, so the AABB
        // equals the path. Any rotation/shear lives on `outer`,
        // which we share with the image emission below. Polygon-
        // hosted images (curved frames) aren't part of this slice.
        let clip_rect = paged_compose::Rect {
            x: rect.bounds.left,
            y: rect.bounds.top,
            w: rect.bounds.width(),
            h: rect.bounds.height(),
        };
        // W1.21: an optional detached clipping path, masked on top of
        // the frame box. Its anchors are in image-pixel space, so it
        // rides the same `composed` transform as the image itself.
        let extra_clip = resolve_image_clip(
            page,
            rect.image_clip.as_ref(),
            composed,
            img_w,
            img_h,
            rect.image_link.as_deref(),
            rect.self_id.as_deref(),
        );
        if let Some(shadow) = shadow {
            emit_blended_shadow(page, &shadow, |page| {
                paged_compose::emit_drop_shadow_rect_transformed(
                    img_rect,
                    composed,
                    shadow,
                    &mut page.list,
                )
            });
        }
        let left_out = emit_clipped_image(
            &mut page.list,
            clip_rect,
            outer,
            img_rect,
            composed,
            &id,
            extra_clip,
            options,
        );
        report_left_out(
            page,
            left_out,
            rect.image_link.as_deref(),
            rect.self_id.as_deref(),
        );
    } else {
        // Path 3: a picture with no pixel size, which no transform can
        // scale: the image fills the frame's bounds minus the
        // FrameFitting crops, as it always did.
        let frame_left = rect.bounds.left;
        let frame_top = rect.bounds.top;
        let frame_w = rect.bounds.width();
        let frame_h = rect.bounds.height();
        let (left_crop, top_crop, right_crop, bottom_crop) = rect
            .frame_fitting
            .as_ref()
            .map(|f| {
                (
                    f.left_crop.unwrap_or(0.0),
                    f.top_crop.unwrap_or(0.0),
                    f.right_crop.unwrap_or(0.0),
                    f.bottom_crop.unwrap_or(0.0),
                )
            })
            .unwrap_or((0.0, 0.0, 0.0, 0.0));
        let r = Rect {
            x: frame_left + left_crop,
            y: frame_top + top_crop,
            w: (frame_w - left_crop - right_crop).max(0.0),
            h: (frame_h - top_crop - bottom_crop).max(0.0),
        };
        // W1.21: a clip path on a no-inner-transform placement would
        // need an image-pixel→frame mapping we don't synthesise here
        // (real InDesign exports always carry the inner ItemTransform).
        // Record the defer so the clip isn't silently dropped.
        report_clip_for_untransformed_image(
            page,
            rect.image_clip.as_ref(),
            rect.image_link.as_deref(),
            rect.self_id.as_deref(),
        );
        if let Some(shadow) = shadow {
            emit_blended_shadow(page, &shadow, |page| {
                paged_compose::emit_drop_shadow_rect_transformed(r, outer, shadow, &mut page.list)
            });
        }
        match &id {
            Placed::Raster(image) => paged_compose::emit_image_at(r, outer, *image, &mut page.list),
            Placed::Pdf(bytes, view) => {
                let t = Transform::for_rect_in(r, outer)
                    .compose(&Transform::scale(1.0 / img_w, 1.0 / img_h));
                let start = page.list.paths.len();
                let drawn = super::placed_pdf::draw_placed_pdf(
                    bytes,
                    *view,
                    t,
                    super::color_paint::cmyk_transform(options).as_deref(),
                    &mut page.list,
                );
                page.list.mark_placed(start);
                let left_out = drawn.is_some_and(|d| d.left_out);
                report_left_out(
                    page,
                    left_out,
                    rect.image_link.as_deref(),
                    rect.self_id.as_deref(),
                );
            }
            Placed::Svg(art) => {
                let t = Transform::for_rect_in(r, outer)
                    .compose(&Transform::scale(1.0 / img_w, 1.0 / img_h));
                let start = page.list.paths.len();
                super::placed_svg::draw(art, t, &mut page.list);
                page.list.mark_placed(start);
            }
            Placed::Eps(art) => {
                let t = Transform::for_rect_in(r, outer)
                    .compose(&Transform::scale(1.0 / img_w, 1.0 / img_h));
                let start = page.list.paths.len();
                super::placed_eps::draw(art, t, &mut page.list);
                page.list.mark_placed(start);
            }
        }
    }
}

/// The inner transform a Rectangle's NAMED fit resolves to, for a
/// frame that has none stored. Only when the frame's fitting carries no
/// crops: crops are the resolved placement InDesign bakes out (and the
/// synthetic fixtures author), and they keep driving the legacy
/// crop-rect placement. A `FittingOnEmptyFrame` the engine does not
/// model as a content fit (`None`, `FrameToContent`) also keeps the
/// legacy placement.
fn named_fit_transform(rect: &Rectangle, img_w: f32, img_h: f32) -> Option<[f32; 6]> {
    named_fit(rect.frame_fitting.as_ref(), rect.bounds, img_w, img_h)
}

/// [`named_fit_transform`] for any frame's fitting option and bounds: an
/// oval's or a polygon's named fit (engine ADR 1398) is the same placement,
/// clipped by the frame's outline.
fn named_fit(
    ff: Option<&paged_model::FrameFittingOption>,
    bounds: paged_model::Bounds,
    img_w: f32,
    img_h: f32,
) -> Option<[f32; 6]> {
    let ff = ff?;
    let mode = paged_model::fitting::FitMode::from_idml(ff.fitting_on_empty_frame.as_deref()?)?;
    let cropped = [ff.left_crop, ff.top_crop, ff.right_crop, ff.bottom_crop]
        .iter()
        .any(|c| c.is_some_and(|v| v != 0.0));
    if cropped {
        return None;
    }
    paged_model::fitting::fit_transform(mode, ff.reference_point.as_deref(), bounds, img_w, img_h)
}

/// The inner transform of a Rectangle's picture when it has neither its
/// own nor a crop-less named fit: stretched over the frame's bounds
/// minus its `<FrameFittingOption>` crops (a negative crop grows the
/// box past the frame edge). As a transform it takes the clipped path
/// like every other placement. The rect-only emission it replaces drew
/// a negative crop's overhang outside the frame — InDesign clips it —
/// and set the frame's edge pixels opaque where the clipped emission
/// covers them partly, so the same frame read back from an IDML export
/// (which spells this transform, `idml-export`'s `images::placement`)
/// differed along every fractional edge. The arithmetic matches that
/// writer's operation for operation, so both produce the same `f32`s.
/// `None` for a picture with no pixel size.
fn crop_box_transform(rect: &Rectangle, img_w: f32, img_h: f32) -> Option<[f32; 6]> {
    if !(img_w > 0.0 && img_h > 0.0) {
        return None;
    }
    let (left_crop, top_crop, right_crop, bottom_crop) = rect
        .frame_fitting
        .as_ref()
        .map(|f| {
            (
                f.left_crop.unwrap_or(0.0),
                f.top_crop.unwrap_or(0.0),
                f.right_crop.unwrap_or(0.0),
                f.bottom_crop.unwrap_or(0.0),
            )
        })
        .unwrap_or((0.0, 0.0, 0.0, 0.0));
    let b = rect.bounds;
    let box_w = (b.right - b.left - left_crop - right_crop).max(0.0);
    let box_h = (b.bottom - b.top - top_crop - bottom_crop).max(0.0);
    Some([
        box_w / img_w,
        0.0,
        0.0,
        box_h / img_h,
        b.left + left_crop,
        b.top + top_crop,
    ])
}

/// Polygon-hosted placed image. Mirrors [`emit_rectangle_image`] but
/// uses the polygon's curved `PathPointType` anchors as the clip
/// shape so the image hugs the polygon's outline rather than its
/// bounding rectangle. When the polygon has no anchors (synthetic
/// IDMLs declaring a polygon via `GeometricBounds` only), the
/// rectangle path falls through to a flat AABB clip — visually
/// identical to the rectangle case.
pub(super) fn emit_polygon_image(
    page: &mut BuiltPage,
    poly: &Polygon,
    options: &PipelineOptions,
    page_image_cache: &mut HashMap<String, paged_compose::ImageId>,
    decoded_cache: &mut HashMap<String, paged_compose::DecodedImage>,
    rendering: paged_color::cms::Rendering,
) {
    let resolved = if let Some(bytes) = poly.image_bytes.as_ref() {
        resolve_inline_image_bytes(
            poly.self_id.as_deref(),
            bytes,
            &mut page.list,
            page_image_cache,
            decoded_cache,
            rendering,
            options,
        )
    } else {
        match poly.image_link.as_deref() {
            Some(uri) => resolve_image_id(
                uri,
                options,
                &mut page.list,
                page_image_cache,
                decoded_cache,
                rendering,
            ),
            None => ImageResolution::LinkMissing,
        }
    };
    let resolved = view_pdf_page(resolved, poly.placed_pdf.as_ref());
    report_image_resolution(
        page,
        &resolved,
        poly.has_image_element,
        poly.has_inline_pdf || poly.has_inline_eps,
        poly.image_link.as_deref(),
        poly.self_id.as_deref(),
    );
    if crate::resource_provider::module_shows_the_picture(poly.self_id.as_deref(), options) {
        return;
    }
    let outer = frame_outer_transform(page, poly.item_transform);
    let (id, img_w, img_h) = match resolved {
        ImageResolution::Resolved(id, w, h) => (id, w, h),
        ImageResolution::DecodeFailed => return,
        ImageResolution::LinkMissing => {
            if poly.has_image_element
                && !(poly.has_inline_pdf || poly.has_inline_eps)
                && options.missing_image_placeholder
            {
                emit_polygon_missing_image_placeholder(page, poly, outer);
            } else if poly.has_image_element
                && (poly.has_inline_pdf || poly.has_inline_eps)
                && options.degraded_asset_markers
            {
                emit_unrenderable_content_ghost_cross(page, poly.bounds, outer);
                report_unrenderable_content(page, poly.self_id.as_deref());
            }
            return;
        }
    };
    // Engine ADR 1398 — with no stored inner transform, a named fit
    // places the picture, clipped by the outline, as on a rectangle.
    let inner = poly
        .image_item_transform
        .or_else(|| named_fit(poly.frame_fitting.as_ref(), poly.bounds, img_w, img_h));
    let id = adjusted_placement(
        page,
        id,
        &poly.image_adjustments,
        &picture_key(
            poly.self_id.as_deref(),
            poly.image_bytes.as_deref(),
            poly.image_link.as_deref(),
            rendering,
        ),
        pt_per_source_px(outer, inner, poly.bounds, img_w, img_h),
        options,
        page_image_cache,
        decoded_cache,
    );

    // Build (or reuse) the polygon's clip path. Falls back to the
    // bounds AABB when the polygon carries no Bezier anchors. Honours
    // `subpath_open` so open contours don't get auto-closed when used
    // as an image clip (P-15).
    let clip_path_id = if !poly.anchors.is_empty() {
        // B-23: the image masks to the outline the polygon PAINTS, so a
        // rounded-corner polygon crops its placed image along the
        // rounded edge. Shares the fill path's cache key, so the two
        // must build the same geometry.
        let path = super::text_path::polygon_outline_path(
            &poly.anchors,
            &poly.subpath_starts,
            &poly.subpath_open,
            super::shapes::uniform_corner(&poly.corners),
        )
        .with_fill_rule(crate::module::list_fill_rule(poly.fill_rule));
        let cache_key = match poly.self_id.as_deref() {
            Some(sid) => fnv_1a_u64(sid.as_bytes()),
            None => path_signature(&poly.anchors),
        };
        let (id, _) = page.list.paths.intern(cache_key, path);
        id
    } else {
        // Anchor-less polygon: synthesise the AABB unit rect path
        // (same key as rectangles use, so both share one entry).
        const CLIP_UNIT_RECT_KEY: u64 = 0x1d_4c_69_70_5f_72_65_63;
        let path = paged_compose::PathData::new(vec![
            paged_compose::PathSegment::MoveTo { x: 0.0, y: 0.0 },
            paged_compose::PathSegment::LineTo { x: 1.0, y: 0.0 },
            paged_compose::PathSegment::LineTo { x: 1.0, y: 1.0 },
            paged_compose::PathSegment::LineTo { x: 0.0, y: 1.0 },
            paged_compose::PathSegment::Close,
        ]);
        let (id, _) = page.list.paths.intern(CLIP_UNIT_RECT_KEY, path);
        id
    };

    // Pick a clip transform: anchor-bearing polygons keep their path
    // in inner coords (already in the right space) so `outer` maps
    // directly. Anchor-less polygons need the unit-rect-to-bounds
    // scale baked in — same shape as `emit_clipped_image`.
    let clip_transform = if !poly.anchors.is_empty() {
        outer
    } else {
        let clip_rect = paged_compose::Rect {
            x: poly.bounds.left,
            y: poly.bounds.top,
            w: poly.bounds.width(),
            h: poly.bounds.height(),
        };
        Transform::for_rect_in(clip_rect, outer)
    };

    let img_rect = Rect {
        x: 0.0,
        y: 0.0,
        w: img_w,
        h: img_h,
    };
    let image_transform = if let Some(image_t) = inner {
        outer.compose(&Transform(image_t))
    } else {
        // Stretch the image across the polygon's bounds (same fallback
        // as the synthetic rectangle case).
        let frame_rect = Rect {
            x: poly.bounds.left,
            y: poly.bounds.top,
            w: poly.bounds.width(),
            h: poly.bounds.height(),
        };
        // Compose the bounds-scale into outer so emit_image_under_clip
        // ends up with `outer ∘ scale(w,h) ∘ translate(left,top)`.
        Transform::for_rect_in(frame_rect, outer)
    };
    // When no inner image transform is present, `image_transform`
    // already encodes the for_rect_in math; for_rect_in below would
    // double-scale. Branch: pass a unit rect so emit_image_under_clip
    // doesn't multiply by img_w/img_h again.
    if inner.is_some() {
        // W1.21: clip anchors are in image-pixel space → same
        // `image_transform` (= outer ∘ image_t) as the image.
        let extra_clip = resolve_image_clip(
            page,
            poly.image_clip.as_ref(),
            image_transform,
            img_w,
            img_h,
            poly.image_link.as_deref(),
            poly.self_id.as_deref(),
        );
        let left_out = emit_image_under_clip(
            &mut page.list,
            clip_path_id,
            clip_transform,
            img_rect,
            image_transform,
            &id,
            extra_clip,
            options,
        );
        report_left_out(
            page,
            left_out,
            poly.image_link.as_deref(),
            poly.self_id.as_deref(),
        );
    } else {
        report_clip_for_untransformed_image(
            page,
            poly.image_clip.as_ref(),
            poly.image_link.as_deref(),
            poly.self_id.as_deref(),
        );
        let unit = Rect {
            x: 0.0,
            y: 0.0,
            w: 1.0,
            h: 1.0,
        };
        let left_out = emit_image_under_clip(
            &mut page.list,
            clip_path_id,
            clip_transform,
            unit,
            image_transform,
            &id,
            None,
            options,
        );
        report_left_out(
            page,
            left_out,
            poly.image_link.as_deref(),
            poly.self_id.as_deref(),
        );
    }
}

/// Mirror of `emit_polygon_image` for `<Oval>` frames hosting placed
/// images. The clip path is the unit ellipse (interned at a stable
/// key so multiple ovals share the same path); the image fits the
/// oval's bounds unless the inner `<Image ItemTransform>` overrides
/// it (P-16).
pub(super) fn emit_oval_image(
    page: &mut BuiltPage,
    oval: &Oval,
    options: &PipelineOptions,
    page_image_cache: &mut HashMap<String, paged_compose::ImageId>,
    decoded_cache: &mut HashMap<String, paged_compose::DecodedImage>,
    rendering: paged_color::cms::Rendering,
) {
    // Engine ADR 1047 — a pie's picture is clipped to the wedge.
    if let Some(twin) = paged_model::live_shape::pie_polygon(oval) {
        return emit_polygon_image(
            page,
            &twin,
            options,
            page_image_cache,
            decoded_cache,
            rendering,
        );
    }
    let resolved = if let Some(bytes) = oval.image_bytes.as_ref() {
        resolve_inline_image_bytes(
            oval.self_id.as_deref(),
            bytes,
            &mut page.list,
            page_image_cache,
            decoded_cache,
            rendering,
            options,
        )
    } else {
        match oval.image_link.as_deref() {
            Some(uri) => resolve_image_id(
                uri,
                options,
                &mut page.list,
                page_image_cache,
                decoded_cache,
                rendering,
            ),
            None => ImageResolution::LinkMissing,
        }
    };
    let resolved = view_pdf_page(resolved, oval.placed_pdf.as_ref());
    report_image_resolution(
        page,
        &resolved,
        oval.has_image_element,
        oval.has_inline_pdf || oval.has_inline_eps,
        oval.image_link.as_deref(),
        oval.self_id.as_deref(),
    );
    if crate::resource_provider::module_shows_the_picture(oval.self_id.as_deref(), options) {
        return;
    }
    let outer = frame_outer_transform(page, oval.item_transform);
    let (id, img_w, img_h) = match resolved {
        ImageResolution::Resolved(id, w, h) => (id, w, h),
        ImageResolution::DecodeFailed => return,
        ImageResolution::LinkMissing => {
            if oval.has_image_element
                && !(oval.has_inline_pdf || oval.has_inline_eps)
                && options.missing_image_placeholder
            {
                emit_oval_missing_image_placeholder(page, oval, outer);
            } else if oval.has_image_element
                && (oval.has_inline_pdf || oval.has_inline_eps)
                && options.degraded_asset_markers
            {
                emit_unrenderable_content_ghost_cross(page, oval.bounds, outer);
                report_unrenderable_content(page, oval.self_id.as_deref());
            }
            return;
        }
    };
    // Engine ADR 1398 — with no stored inner transform, a named fit
    // places the picture, clipped by the outline, as on a rectangle.
    let inner = oval
        .image_item_transform
        .or_else(|| named_fit(oval.frame_fitting.as_ref(), oval.bounds, img_w, img_h));
    let id = adjusted_placement(
        page,
        id,
        &oval.image_adjustments,
        &picture_key(
            oval.self_id.as_deref(),
            oval.image_bytes.as_deref(),
            oval.image_link.as_deref(),
            rendering,
        ),
        pt_per_source_px(outer, inner, oval.bounds, img_w, img_h),
        options,
        page_image_cache,
        decoded_cache,
    );

    // Clip to the oval's parametric ellipse (unit-rect-scaled to the
    // frame's bounds via the outer affine). UNIT_ELLIPSE_KEY is the
    // same interner key the fill / stroke paths use, so the path is
    // shared across all ovals.
    let bounds = oval.bounds;
    let clip_rect = paged_compose::Rect {
        x: bounds.left,
        y: bounds.top,
        w: bounds.width(),
        h: bounds.height(),
    };
    let (clip_path_id, _) = page
        .list
        .paths
        .intern(paged_compose::UNIT_ELLIPSE_KEY, unit_ellipse_path());
    let clip_transform = Transform::for_rect_in(clip_rect, outer);

    let img_rect = Rect {
        x: 0.0,
        y: 0.0,
        w: img_w,
        h: img_h,
    };
    let image_transform = if let Some(image_t) = inner {
        outer.compose(&Transform(image_t))
    } else {
        Transform::for_rect_in(clip_rect, outer)
    };
    if inner.is_some() {
        let extra_clip = resolve_image_clip(
            page,
            oval.image_clip.as_ref(),
            image_transform,
            img_w,
            img_h,
            oval.image_link.as_deref(),
            oval.self_id.as_deref(),
        );
        let left_out = emit_image_under_clip(
            &mut page.list,
            clip_path_id,
            clip_transform,
            img_rect,
            image_transform,
            &id,
            extra_clip,
            options,
        );
        report_left_out(
            page,
            left_out,
            oval.image_link.as_deref(),
            oval.self_id.as_deref(),
        );
    } else {
        report_clip_for_untransformed_image(
            page,
            oval.image_clip.as_ref(),
            oval.image_link.as_deref(),
            oval.self_id.as_deref(),
        );
        let unit = Rect {
            x: 0.0,
            y: 0.0,
            w: 1.0,
            h: 1.0,
        };
        let left_out = emit_image_under_clip(
            &mut page.list,
            clip_path_id,
            clip_transform,
            unit,
            image_transform,
            &id,
            None,
            options,
        );
        report_left_out(
            page,
            left_out,
            oval.image_link.as_deref(),
            oval.self_id.as_deref(),
        );
    }
}

/// `clip_rect` is the frame's inner-coord AABB; `clip_outer` is the
/// frame's outer transform (page_origin · ItemTransform).
/// `image_rect` is `(0, 0, img_w, img_h)` and `image_transform` is
/// the composed `outer ∘ image_item_transform`. Sharing `outer` for
/// both keeps clip and image in lockstep when the frame rotates —
/// the unit-rect clip turns into the host's rotated quad under
/// `clip_outer`, which is the right behaviour for axis-aligned
/// rectangles regardless of the host's rotation.
#[allow(clippy::too_many_arguments)]
fn emit_clipped_image(
    list: &mut paged_compose::DisplayList,
    clip_rect: paged_compose::Rect,
    clip_outer: Transform,
    image_rect: paged_compose::Rect,
    image_transform: Transform,
    placed: &Placed,
    extra_clip: Option<(paged_compose::PathId, Transform)>,
    options: &PipelineOptions,
) -> bool {
    use paged_compose::PathSegment;
    // Unit-rect path interned under a stable key so multiple clipped-
    // image emissions share the same entry in the path buffer.
    const CLIP_UNIT_RECT_KEY: u64 = 0x1d_4c_69_70_5f_72_65_63; // "idClip_rec"
    let path = paged_compose::PathData::new(vec![
        PathSegment::MoveTo { x: 0.0, y: 0.0 },
        PathSegment::LineTo { x: 1.0, y: 0.0 },
        PathSegment::LineTo { x: 1.0, y: 1.0 },
        PathSegment::LineTo { x: 0.0, y: 1.0 },
        PathSegment::Close,
    ]);
    let (clip_path_id, _) = list.paths.intern(CLIP_UNIT_RECT_KEY, path);
    let clip_transform = Transform::for_rect_in(clip_rect, clip_outer);
    emit_image_under_clip(
        list,
        clip_path_id,
        clip_transform,
        image_rect,
        image_transform,
        placed,
        extra_clip,
        options,
    )
}

/// Push an arbitrary clip path, emit an image, then pop. Splits the
/// PushClip / Image / PopClip emission off `emit_clipped_image` so
/// the polygon-hosted image variant (used when the host is a curved
/// `<Polygon>` frame) can supply its own pre-interned path.
///
/// W1.21: `extra_clip` is an optional *second* clip (the image's
/// detached clipping path) pushed inside the frame clip. The
/// rasterizer intersects clips, so the image ends up masked to
/// `frame ∩ clip-path`. Pushed after the frame clip and popped before
/// it so the stack stays balanced.
#[allow(clippy::too_many_arguments)]
fn emit_image_under_clip(
    list: &mut paged_compose::DisplayList,
    clip_path_id: paged_compose::PathId,
    clip_transform: Transform,
    image_rect: paged_compose::Rect,
    image_transform: Transform,
    placed: &Placed,
    extra_clip: Option<(paged_compose::PathId, Transform)>,
    options: &PipelineOptions,
) -> bool {
    use paged_compose::DisplayCommand;
    list.push(DisplayCommand::PushClip {
        path_id: clip_path_id,
        transform: clip_transform,
    });
    if let Some((path_id, transform)) = extra_clip {
        list.push(DisplayCommand::PushClip { path_id, transform });
    }
    let start = list.paths.len();
    let mut left_out = false;
    match placed {
        Placed::Raster(image_id) => list.push(DisplayCommand::Image {
            image_id: *image_id,
            transform: Transform::for_rect_in(image_rect, image_transform),
        }),
        // The page's points ride the placement as an image's pixels do.
        Placed::Pdf(bytes, view) => {
            let drawn = super::placed_pdf::draw_placed_pdf(
                bytes,
                *view,
                image_transform,
                super::color_paint::cmyk_transform(options).as_deref(),
                list,
            );
            left_out = drawn.is_some_and(|d| d.left_out);
        }
        // So do an SVG's user units, as its raster's pixels would.
        Placed::Svg(art) => super::placed_svg::draw(art, image_transform, list),
        // And an EPS's points (engine ADR 1033).
        Placed::Eps(art) => super::placed_eps::draw(art, image_transform, list),
    }
    list.mark_placed(start);
    if extra_clip.is_some() {
        list.push(DisplayCommand::PopClip(Transform::IDENTITY));
    }
    list.push(DisplayCommand::PopClip(Transform::IDENTITY));
    left_out
}

/// Engine ADR 1037 — the key a frame's picture is cached under: its link,
/// or the inline bytes' key, with the rendering it was decoded under.
fn picture_key(
    self_id: Option<&str>,
    bytes: Option<&[u8]>,
    link: Option<&str>,
    rendering: paged_color::cms::Rendering,
) -> String {
    let base = match bytes {
        Some(b) => inline_image_cache_key(self_id, b),
        None => link.unwrap_or_default().to_string(),
    };
    rendering_key(&base, rendering).into_owned()
}

/// The points one source pixel spans on the page (the square root of the
/// placement's area scale): `outer` the frame's transform to the page,
/// `image_t` the picture's own transform into the frame, or, without one,
/// the stretch of `img_w × img_h` over `bounds`.
pub fn pt_per_source_px(
    outer: Transform,
    image_t: Option<[f32; 6]>,
    bounds: paged_model::Bounds,
    img_w: f32,
    img_h: f32,
) -> f32 {
    let area = |m: [f32; 6]| (m[0] * m[3] - m[1] * m[2]).abs().sqrt();
    let inner = match image_t {
        Some(t) => area(t),
        None if img_w > 0.0 && img_h > 0.0 => (bounds.width() / img_w)
            .abs()
            .max((bounds.height() / img_h).abs()),
        None => 1.0,
    };
    area(outer.0) * inner
}

/// Engine ADR 1037 — a raster placed through a filter stack is drawn from
/// its adjusted twin: the source reduced to its display size when the
/// build asks for one (`PipelineOptions::image_adjust_px_per_pt`), else
/// at its own resolution (an export, so a PDF embeds the picture at its
/// effective ppi), then run through the stack. The twin is cached under
/// (picture, stack, scale) in the build's decoded-image cache, which the
/// canvas keeps across builds, so an edit elsewhere on the page does not
/// re-run the stack. Placed PDF, SVG and EPS art is vector and is drawn
/// as it is.
#[allow(clippy::too_many_arguments)]
fn adjusted_placement(
    page: &mut BuiltPage,
    placed: Placed,
    ops: &[paged_model::RasterOp],
    picture: &str,
    pt_per_px: f32,
    options: &PipelineOptions,
    page_image_cache: &mut HashMap<String, paged_compose::ImageId>,
    decoded_cache: &mut HashMap<String, paged_compose::DecodedImage>,
) -> Placed {
    let Placed::Raster(id) = placed else {
        return placed;
    };
    if ops.is_empty() {
        return placed;
    }
    let scale = super::image_adjust::display_scale(options.image_adjust_px_per_pt, pt_per_px);
    let key = super::image_adjust::cache_key(picture, ops, scale);
    if let Some(&cached) = page_image_cache.get(&key) {
        return Placed::Raster(cached);
    }
    let decoded = if let Some(d) = decoded_cache.get(&key) {
        d.clone()
    } else {
        let Some(src) = page.list.image(id) else {
            return placed;
        };
        let Some(d) = super::image_adjust::adjust_decoded(src, ops, scale) else {
            return placed;
        };
        // A slider drag writes a new stack per step: keep a picture's
        // twins bounded, dropping its old ones once there are eight.
        let prefix = format!("{picture}#adjust:");
        let twins: Vec<String> = decoded_cache
            .keys()
            .filter(|k| k.starts_with(&prefix))
            .cloned()
            .collect();
        if twins.len() >= 8 {
            for k in twins {
                decoded_cache.remove(&k);
            }
        }
        decoded_cache.insert(key.clone(), d.clone());
        d
    };
    let adjusted = page.list.push_image(decoded);
    page_image_cache.insert(key, adjusted);
    Placed::Raster(adjusted)
}

/// Resolve a `LinkResourceURI` to a renderer `ImageId` plus its
/// natural pixel dimensions, threading through both the per-page
/// `ImageId` cache and the renderer-scoped decoded-bytes cache.
/// Returns `None` for any failure along the resolver / decode chain
/// (no resolver, resolver miss, undecodable bytes, zero-pixel image)
/// so callers can fall back to a missing-image placeholder.
/// Outcome of `resolve_image_id`. `LinkMissing` means the IDML
/// referenced a link the asset resolver couldn't find (typical Envato
/// template placeholder — InDesign stamps a grey-X placeholder over
/// these). `DecodeFailed` means the resolver returned bytes our
/// decoder can't handle (an EPS without a preview, a PSD whose merged composite is Lab,
/// indexed or ZIP-compressed, damaged bytes); in that case InDesign would still
/// rasterise the actual content, so falling back to the
/// missing-image placeholder is worse than emitting the frame's
/// intrinsic FillColor (Q-14).
enum ImageResolution {
    Resolved(Placed, f32, f32),
    DecodeFailed,
    LinkMissing,
}

/// What a frame places: a raster in the list's image pool, a PDF page
/// drawn from its own operations (ADR 154), or an SVG drawn as vectors
/// (ADR 190, amendment of 2026-10-20).
#[derive(Clone)]
enum Placed {
    Raster(paged_compose::ImageId),
    Pdf(std::sync::Arc<[u8]>, super::placed_pdf::PdfView),
    Svg(std::sync::Arc<super::placed_svg::SvgArt>),
    /// An EPS drawn from its PostScript (engine ADR 1033).
    Eps(std::sync::Arc<super::placed_eps::EpsArt>),
}

/// A placed PDF (an Illustrator `.ai` is one) resolved to its page box,
/// or `None` for bytes that are not one.
fn placed_pdf(bytes: &[u8]) -> Option<ImageResolution> {
    if !super::placed_pdf::is_pdf(bytes) {
        return None;
    }
    let view = super::placed_pdf::PdfView::default();
    Some(match super::placed_pdf::page_size(bytes, view) {
        Some((w, h)) if w > 0.0 && h > 0.0 => {
            ImageResolution::Resolved(Placed::Pdf(std::sync::Arc::from(bytes), view), w, h)
        }
        _ => ImageResolution::DecodeFailed,
    })
}

/// A resolved placed PDF moved to the page and box the frame's
/// `<PDFAttribute>` names (engine ADR 1003), its size that page's: the
/// frame's fit and crop then place the page the document shows. Any other
/// resolution, and the default view, as it came.
fn view_pdf_page(
    resolved: ImageResolution,
    placed: Option<&paged_model::PlacedPdf>,
) -> ImageResolution {
    let view = super::placed_pdf::PdfView::of(placed);
    match resolved {
        ImageResolution::Resolved(Placed::Pdf(bytes, current), w, h) if view != current => {
            match super::placed_pdf::page_size(&bytes, view) {
                Some((pw, ph)) if pw > 0.0 && ph > 0.0 => {
                    ImageResolution::Resolved(Placed::Pdf(bytes, view), pw, ph)
                }
                _ => ImageResolution::Resolved(Placed::Pdf(bytes, current), w, h),
            }
        }
        other => other,
    }
}

/// A placed SVG the display list can draw as vectors, resolved to its
/// natural size, or `None` for bytes that are not one (another image, or
/// an SVG that keeps its raster). The vectors' SVG is remembered in
/// `decoded_cache` under `key` as an encoded-only entry, so the next
/// frame placing it finds it there and the placed-asset door
/// (`placed_asset_bytes`) can still hand its bytes out.
fn placed_svg(
    bytes: &[u8],
    key: &str,
    decoded_cache: &mut HashMap<String, paged_compose::DecodedImage>,
) -> Option<ImageResolution> {
    if !super::image_decode::is_svg_magic(bytes) {
        return None;
    }
    let art = super::placed_svg::prepare(bytes)?;
    let (w, h) = (art.width, art.height);
    decoded_cache
        .entry(key.to_string())
        .or_insert_with(|| paged_compose::DecodedImage {
            width: w as u32,
            height: h as u32,
            encoded: bytes::Bytes::copy_from_slice(bytes),
            rgba: bytes::Bytes::new(),
            icc: None,
            rendering: None,
        });
    Some(ImageResolution::Resolved(
        Placed::Svg(std::sync::Arc::new(art)),
        w,
        h,
    ))
}

/// A placed EPS interpreted to vectors, resolved to its bounding box, or
/// `None` for bytes that are not PostScript or a program the interpreter
/// does not run to its end (the raster path, and with it the EPS's
/// preview, then takes it). Remembered encoded-only, as an SVG is.
fn placed_eps(
    bytes: &[u8],
    key: &str,
    options: &PipelineOptions,
    decoded_cache: &mut HashMap<String, paged_compose::DecodedImage>,
) -> Option<ImageResolution> {
    if !super::placed_eps::is_eps(bytes) {
        return None;
    }
    let art = super::placed_eps::prepare(bytes, options)?;
    let (w, h) = (art.width, art.height);
    if !(w > 0.0 && h > 0.0) {
        return None;
    }
    decoded_cache
        .entry(key.to_string())
        .or_insert_with(|| paged_compose::DecodedImage {
            width: w.ceil() as u32,
            height: h.ceil() as u32,
            encoded: bytes::Bytes::copy_from_slice(bytes),
            rgba: bytes::Bytes::new(),
            icc: None,
            rendering: None,
        });
    Some(ImageResolution::Resolved(
        Placed::Eps(std::sync::Arc::new(art)),
        w,
        h,
    ))
}

/// The vector SVG (or EPS) a `decoded_cache` entry stands for: an
/// encoded-only entry, as [`placed_svg`] and [`placed_eps`] leave one.
fn cached_svg(
    key: &str,
    options: Option<&PipelineOptions>,
    decoded_cache: &mut HashMap<String, paged_compose::DecodedImage>,
) -> Option<ImageResolution> {
    let d = decoded_cache.get(key)?;
    if !d.rgba.is_empty() {
        return None;
    }
    let encoded = d.encoded.clone();
    // A linked PDF is remembered the same way (see [`resolve_image_id`]).
    if let Some(pdf) = placed_pdf(&encoded) {
        return Some(pdf);
    }
    if let Some(eps) = options.and_then(|o| placed_eps(&encoded, key, o, decoded_cache)) {
        return Some(eps);
    }
    placed_svg(&encoded, key, decoded_cache)
}

fn resolve_image_id(
    uri: &str,
    options: &PipelineOptions,
    list: &mut paged_compose::DisplayList,
    page_image_cache: &mut HashMap<String, paged_compose::ImageId>,
    decoded_cache: &mut HashMap<String, paged_compose::DecodedImage>,
    rendering: paged_color::cms::Rendering,
) -> ImageResolution {
    let key = rendering_key(uri, rendering);
    let id = match page_image_cache.get(key.as_ref()).copied() {
        Some(id) => id,
        None => {
            if let Some(svg) = cached_svg(uri, Some(options), decoded_cache) {
                return svg;
            }
            let decoded = if let Some(d) = decoded_cache.get(key.as_ref()) {
                d.clone()
            } else {
                // A `data:` URI is the bytes themselves (ADR 208): no
                // resolver is asked, and none is needed.
                let bytes: bytes::Bytes = if let Some(inline) = data_uri_bytes(uri) {
                    inline.into()
                } else {
                    let Some(resolver) = options.assets else {
                        return ImageResolution::LinkMissing;
                    };
                    let Some(bytes) = resolver.resolve_image(uri) else {
                        tracing::warn!(uri, "image resolver returned no bytes; skipping");
                        return ImageResolution::LinkMissing;
                    };
                    bytes
                };
                if let Some(pdf) = placed_pdf(bytes.as_ref()) {
                    // Remembered encoded-only, as an SVG is, so the next
                    // build skips the resolver and the placed-asset door
                    // (and the object model's page count) can read it.
                    if let ImageResolution::Resolved(_, w, h) = &pdf {
                        decoded_cache.insert(
                            uri.to_string(),
                            paged_compose::DecodedImage {
                                width: *w as u32,
                                height: *h as u32,
                                encoded: bytes.clone(),
                                rgba: bytes::Bytes::new(),
                                icc: None,
                                rendering: None,
                            },
                        );
                    }
                    return pdf;
                }
                if let Some(svg) = placed_svg(bytes.as_ref(), uri, decoded_cache) {
                    return svg;
                }
                // An EPS draws from its PostScript when the interpreter
                // runs it; its preview (the raster decode) otherwise.
                if let Some(eps) = placed_eps(bytes.as_ref(), uri, options, decoded_cache) {
                    return eps;
                }
                let Some(d) = decode_image_bytes(bytes.as_ref(), rendering) else {
                    tracing::warn!(uri, "image decode failed; skipping");
                    return ImageResolution::DecodeFailed;
                };
                decoded_cache.insert(key.to_string(), d.clone());
                d
            };
            let id = list.push_image(decoded);
            page_image_cache.insert(key.into_owned(), id);
            id
        }
    };
    let (img_w, img_h) = match list.image(id) {
        Some(d) => placed_size(d),
        None => return ImageResolution::DecodeFailed,
    };
    if img_w <= 0.0 || img_h <= 0.0 {
        return ImageResolution::DecodeFailed;
    }
    ImageResolution::Resolved(Placed::Raster(id), img_w, img_h)
}

/// The size a placed raster spans in its picture space: its pixels (one
/// point each), except an EPS drawn from its preview, which spans the
/// artwork's bounding box in points whatever the preview's resolution, as
/// the PostScript would.
fn placed_size(d: &paged_compose::DecodedImage) -> (f32, f32) {
    if super::image_decode::is_eps(&d.encoded) {
        if let Some([llx, lly, urx, ury]) = paged_raster::eps_bounding_box(&d.encoded) {
            return ((urx - llx) as f32, (ury - lly) as f32);
        }
    }
    (d.width as f32, d.height as f32)
}

/// The bytes a `data:<mime>;base64,<payload>` link carries, or `None` for
/// any other link (and for a `data:` URI that is not base64 or does not
/// decode). A Word document's embedded picture reaches the page this way
/// (paged.doc lowers it to an anchored frame linked by a data URI), so it
/// paints instead of the missing-image placeholder (ADR 208).
pub(crate) fn data_uri_bytes(uri: &str) -> Option<Vec<u8>> {
    use base64::Engine as _;
    let (meta, payload) = uri.strip_prefix("data:")?.split_once(',')?;
    if !meta.ends_with(";base64") {
        return None;
    }
    base64::engine::general_purpose::STANDARD
        .decode(payload.trim())
        .ok()
        .filter(|b| !b.is_empty())
}

/// Q-03: route inline base64 image bytes (the `<Contents>` payload
/// captured by the parser) through the same per-page + decoded
/// caches `resolve_image_id` uses.
///
/// C-26 — the key is the OWNING ELEMENT's id, not (as it was) the
/// bytes' allocation address. Both are stable within a render pass,
/// but only one is something a caller outside the renderer can name:
/// `CanvasModel::placed_asset_bytes` looks an element's cached image
/// up by key, so under pointer-keying an `<Image><Contents>` payload
/// was unreachable through that door — the engine decoded it, drew it
/// on canvas and wrote it into exported PDFs, yet every plugin asking
/// for its bytes got `None`. An address is also a worse cache key on
/// its own terms: two frames holding equal payloads in separate
/// allocations missed each other, which is the sharing the old comment
/// here claimed to get and did not.
///
/// `element_id` is `None` only for synthetic frames the parser never
/// gave a `Self` attribute; those keep the address form, since an
/// unnamed element is not addressable through the door anyway.
pub fn inline_image_cache_key(element_id: Option<&str>, bytes: &[u8]) -> String {
    match element_id {
        Some(id) => format!("inline:{id}"),
        None => format!("inline:{:p}:{}", bytes.as_ptr(), bytes.len()),
    }
}

/// Whether two are one buffer: equal without reading them.
fn same_buffer(a: &bytes::Bytes, b: &bytes::Bytes) -> bool {
    a.as_ptr() == b.as_ptr() && a.len() == b.len()
}

fn resolve_inline_image_bytes(
    element_id: Option<&str>,
    bytes: &bytes::Bytes,
    list: &mut paged_compose::DisplayList,
    page_image_cache: &mut HashMap<String, paged_compose::ImageId>,
    decoded_cache: &mut HashMap<String, paged_compose::DecodedImage>,
    rendering: paged_color::cms::Rendering,
    options: &PipelineOptions,
) -> ImageResolution {
    let base = inline_image_cache_key(element_id, bytes);
    let key = rendering_key(&base, rendering).into_owned();
    // The key is the element's, so a frame whose bytes were replaced
    // (`replaceImageBytes`, or its undo) finds the old file's entry: drop
    // an entry whose original bytes are not these (under either key).
    // An entry of the same file takes these very bytes, so the next build
    // sees the same buffer and compares nothing.
    for k in [base.as_str(), key.as_str()] {
        let Some(d) = decoded_cache.get_mut(k) else {
            continue;
        };
        if d.encoded.is_empty() || same_buffer(&d.encoded, bytes) {
            continue;
        }
        if d.encoded == bytes {
            d.encoded = bytes.clone();
        } else {
            decoded_cache.remove(k);
            page_image_cache.remove(k);
        }
    }
    let id = match page_image_cache.get(&key).copied() {
        Some(id) => id,
        None => {
            if let Some(svg) = cached_svg(&base, Some(options), decoded_cache) {
                return svg;
            }
            let decoded = if let Some(d) = decoded_cache.get(&key) {
                d.clone()
            } else {
                if let Some(pdf) = placed_pdf(bytes) {
                    // Remembered encoded-only, as a linked PDF is (see
                    // [`resolve_image_id`]), so the placed-asset door can
                    // hand an inline PDF's bytes out too (engine ADR 1036:
                    // a placed PDF converts to vectors).
                    if let ImageResolution::Resolved(_, w, h) = &pdf {
                        // Under the element's key, where `cached_svg`
                        // looks for an encoded-only entry.
                        decoded_cache.insert(
                            base.clone(),
                            paged_compose::DecodedImage {
                                width: *w as u32,
                                height: *h as u32,
                                encoded: bytes.clone(),
                                rgba: bytes::Bytes::new(),
                                icc: None,
                                rendering: None,
                            },
                        );
                    }
                    return pdf;
                }
                if let Some(svg) = placed_svg(bytes, &base, decoded_cache) {
                    return svg;
                }
                // An embedded EPS draws from its PostScript as a linked one
                // does (engine ADR 1330: a link draws the same embedded).
                if let Some(eps) = placed_eps(bytes, &base, options, decoded_cache) {
                    return eps;
                }
                let Some(mut d) = decode_image_bytes(bytes, rendering) else {
                    tracing::warn!(len = bytes.len(), "inline image decode failed; skipping");
                    return ImageResolution::DecodeFailed;
                };
                if d.encoded == bytes {
                    d.encoded = bytes.clone();
                }
                decoded_cache.insert(key.clone(), d.clone());
                d
            };
            let id = list.push_image(decoded);
            page_image_cache.insert(key, id);
            id
        }
    };
    let (img_w, img_h) = match list.image(id) {
        Some(d) => placed_size(d),
        None => return ImageResolution::DecodeFailed,
    };
    if img_w <= 0.0 || img_h <= 0.0 {
        return ImageResolution::DecodeFailed;
    }
    ImageResolution::Resolved(Placed::Raster(id), img_w, img_h)
}

// ── W1.21: image clipping paths ──────────────────────────────────────
//
// InDesign clips a placed image to a *detached* clipping path in
// addition to the frame outline. The IDML serialises this under the
// `<Image>` as `<ClippingPathSettings>`; for a `UserModifiedPath` the
// resolved geometry rides along as a `<PathGeometry>` (anchors in the
// image's pixel space — the same space the image's own PathGeometry and
// `ItemTransform` use). PhotoshopPath / AlphaChannel / DetectEdges keep
// the geometry in the image binary, so without 8BIM/raster analysis we
// defer (render frame-clipped only + a diagnostic).
//
// Composition: the renderer already pushes the *frame* clip around the
// image (PushClip frame → Image → PopClip). We push a *second* clip —
// the clip path — inside that, so the rasterizer's clip-stack
// intersection yields `frame ∩ clip-path` for free. The clip path's
// transform is exactly the image's placement transform (`composed`),
// since the anchors are in image-pixel coordinates.
//
// Holes & invert under NonZero: the clip mask is filled `NonZero`, so we
// normalise winding ourselves (nested contours alternate orientation →
// holes survive) and express `InvertPath` as a compound path —
// (image-pixel bounding box) minus (path) — which, intersected with the
// frame clip, keeps the area *outside* the path.

/// Signed area (shoelace) of one closed contour, sampled at its anchor
/// on-curve points. Sign distinguishes orientation; magnitude ranks
/// outer-vs-inner contours. Bezier handles are ignored — for winding
/// classification the polygon of on-curve points is sufficient (the
/// clip paths InDesign writes are well-behaved nested loops).
fn clip_contour_signed_area(anchors: &[PathAnchor]) -> f32 {
    let n = anchors.len();
    if n < 3 {
        return 0.0;
    }
    let mut acc = 0.0f32;
    for i in 0..n {
        let (x0, y0) = anchors[i].anchor;
        let (x1, y1) = anchors[(i + 1) % n].anchor;
        acc += x0 * y1 - x1 * y0;
    }
    acc * 0.5
}

/// Split an anchor list into per-contour slices using `subpath_starts`
/// (one entry per `<GeometryPathType>`; empty/single-entry ⇒ one
/// contour). Mirrors `polygon_path_from_anchors_with_open`'s range
/// logic so the two stay consistent.
fn clip_contour_ranges(anchors: &[PathAnchor], subpath_starts: &[usize]) -> Vec<(usize, usize)> {
    let mut ranges = Vec::new();
    if subpath_starts.len() <= 1 {
        if !anchors.is_empty() {
            ranges.push((0, anchors.len()));
        }
        return ranges;
    }
    let mut starts: Vec<usize> = subpath_starts
        .iter()
        .copied()
        .filter(|&s| s < anchors.len())
        .collect();
    starts.sort_unstable();
    starts.dedup();
    if starts.first() != Some(&0) {
        starts.insert(0, 0);
    }
    for i in 0..starts.len() {
        let lo = starts[i];
        let hi = starts.get(i + 1).copied().unwrap_or(anchors.len());
        if hi > lo {
            ranges.push((lo, hi));
        }
    }
    ranges
}

/// Reverse a contour's anchor list (anchor stays put, but the left/right
/// Bezier handles swap) so its winding flips. Used to alternate nested-
/// contour orientation for NonZero hole rendering and to punch the path
/// out of the invert bounding box.
fn reversed_contour(sub: &[PathAnchor]) -> Vec<PathAnchor> {
    sub.iter()
        .rev()
        .map(|a| PathAnchor {
            anchor: a.anchor,
            // Swap handles: a point's outgoing tangent becomes its
            // incoming one when the path direction reverses.
            left: a.right,
            right: a.left,
        })
        .collect()
}

/// Build the clip-path [`PathData`] (image-pixel space) for a placed
/// image, ready to push as a NonZero clip mask. Returns `None` when the
/// settings carry no renderable geometry.
///
/// * Holes: contours are classified by enclosed area. The largest is the
///   outer boundary; every other contour is re-wound to the *opposite*
///   orientation so NonZero leaves it as a hole (a doughnut / star-with-
///   a-punched-centre clip). This is the standard even-odd→nonzero
///   normalisation for non-self-intersecting nested loops.
/// * Invert (`InvertPath="true"`): the result is `bbox − path` — an
///   outer rectangle covering the image pixel box, with every path
///   contour wound opposite so NonZero subtracts it. Intersected with
///   the frame clip downstream, this keeps the area *outside* the path.
///   `pixel_w` / `pixel_h` size that bounding rect; the path is assumed
///   to live within `[0, pixel_w] × [0, pixel_h]` (the image's own
///   PathGeometry extent).
fn build_image_clip_path(
    clip: &paged_model::ClippingPathSettings,
    pixel_w: f32,
    pixel_h: f32,
) -> Option<PathData> {
    let anchors = &clip.clip_anchors;
    if anchors.is_empty() {
        return None;
    }
    let ranges = clip_contour_ranges(anchors, &clip.clip_subpath_starts);
    if ranges.is_empty() {
        return None;
    }

    // Rank contours by |area| to find the outer boundary. Nested loops
    // become holes for a normal clip; with `InvertPath` every contour is
    // subtracted from the bounding box instead.
    let areas: Vec<f32> = ranges
        .iter()
        .map(|&(lo, hi)| clip_contour_signed_area(&anchors[lo..hi]))
        .collect();
    let outer_idx = areas
        .iter()
        .enumerate()
        .max_by(|a, b| {
            a.1.abs()
                .partial_cmp(&b.1.abs())
                .unwrap_or(std::cmp::Ordering::Equal)
        })
        .map(|(i, _)| i)
        .unwrap_or(0);
    let outer_sign = areas.get(outer_idx).copied().unwrap_or(1.0).signum();

    let mut out_anchors: Vec<PathAnchor> = Vec::with_capacity(anchors.len() + 4);
    let mut starts: Vec<usize> = Vec::with_capacity(ranges.len() + 1);
    let mut opens: Vec<bool> = Vec::with_capacity(ranges.len() + 1);

    // Invert: prepend a bounding rectangle covering the image pixel box.
    // Every real path contour is then forced to the OPPOSITE winding so
    // NonZero subtracts it from the box.
    let mut bbox_sign = 0.0f32;
    if clip.invert_path {
        let bbox = [
            PathAnchor {
                anchor: (0.0, 0.0),
                left: (0.0, 0.0),
                right: (0.0, 0.0),
            },
            PathAnchor {
                anchor: (pixel_w, 0.0),
                left: (pixel_w, 0.0),
                right: (pixel_w, 0.0),
            },
            PathAnchor {
                anchor: (pixel_w, pixel_h),
                left: (pixel_w, pixel_h),
                right: (pixel_w, pixel_h),
            },
            PathAnchor {
                anchor: (0.0, pixel_h),
                left: (0.0, pixel_h),
                right: (0.0, pixel_h),
            },
        ];
        bbox_sign = clip_contour_signed_area(&bbox).signum();
        starts.push(out_anchors.len());
        opens.push(false);
        out_anchors.extend_from_slice(&bbox);
    }

    for (ci, &(lo, hi)) in ranges.iter().enumerate() {
        let sub = &anchors[lo..hi];
        let area_sign = areas[ci].signum();
        let want_flip = if clip.invert_path {
            // Force every path contour opposite the bbox so it punches a
            // hole. (Degenerate/zero-area contours keep orientation —
            // they contribute nothing either way.)
            area_sign != 0.0 && area_sign == bbox_sign
        } else {
            // Inner contours (not the largest) flip to oppose the outer
            // so NonZero leaves them as holes.
            ci != outer_idx && area_sign != 0.0 && area_sign == outer_sign
        };
        let materialised = if want_flip {
            reversed_contour(sub)
        } else {
            sub.to_vec()
        };
        starts.push(out_anchors.len());
        opens.push(clip.clip_subpath_open.get(ci).copied().unwrap_or(false));
        out_anchors.extend(materialised);
    }

    // Collapse to the canonical single-contour encoding when there's
    // exactly one closed subpath (matches the frame convention).
    let (starts, opens): (Vec<usize>, Vec<bool>) = if starts.len() <= 1 {
        (Vec::new(), Vec::new())
    } else {
        (starts, opens)
    };

    let path = polygon_path_from_anchors_with_open(&out_anchors, &starts, &opens);
    if path.is_empty() {
        None
    } else {
        Some(path)
    }
}

/// Record the defer diagnostic for a clipping path the renderer can't
/// honour from the XML (Photoshop path / alpha / detect-edges / named-
/// path-without-geometry). The image still renders, clipped to the frame
/// outline only.
fn report_clip_deferred(
    page: &mut BuiltPage,
    clip: &paged_model::ClippingPathSettings,
    uri: Option<&str>,
    frame_id: Option<&str>,
) {
    use paged_model::ClippingType;
    let detail = match clip.clipping_type {
        Some(ClippingType::PhotoshopPath) => "Photoshop 8BIM path",
        Some(ClippingType::AlphaChannel) => "alpha channel",
        Some(ClippingType::DetectEdges) => "detect-edges",
        Some(ClippingType::UserModifiedPath) => "user-modified path with no inline geometry",
        _ => "clipping path",
    };
    let msg = match &clip.applied_path_name {
        Some(name) => format!(
            "image clipping path ({detail}, \"{name}\") not resolvable from IDML; \
             image clipped to frame outline only"
        ),
        None => format!(
            "image clipping path ({detail}) not resolvable from IDML; \
             image clipped to frame outline only"
        ),
    };
    let mut d = Diagnostic::new(DiagnosticCode::ImageClippingPathDeferred, msg);
    if let Some(u) = uri {
        d = d.with_uri(u);
    }
    if let Some(f) = frame_id {
        d = d.with_frame(f);
    }
    page.diagnostics.push(d);
}

/// Resolve a placed image's `<ClippingPathSettings>` into an optional
/// extra clip `(PathId, Transform)` to push around the image, emitting a
/// defer diagnostic when the clip can't be honoured from the XML.
///
/// `image_transform` is the image's placement transform (`composed` —
/// the same affine the `Image` command rides), since clip anchors are in
/// image-pixel space. `pixel_w/h` are the image's native pixel extents,
/// used to size the invert bounding box. Returns `None` for "no clip"
/// (either truly absent, or deferred — in which case a diagnostic is
/// already recorded).
fn resolve_image_clip(
    page: &mut BuiltPage,
    clip: Option<&paged_model::ClippingPathSettings>,
    image_transform: Transform,
    pixel_w: f32,
    pixel_h: f32,
    uri: Option<&str>,
    frame_id: Option<&str>,
) -> Option<(paged_compose::PathId, Transform)> {
    let clip = clip?;
    if clip.is_deferred_clip() {
        report_clip_deferred(page, clip, uri, frame_id);
        return None;
    }
    if !clip.has_renderable_geometry() {
        return None;
    }
    let path = build_image_clip_path(clip, pixel_w, pixel_h)?;
    // Key on the clip anchors + invert flag so identical clips share one
    // interned path; salt with invert so the same anchors used both ways
    // don't collide.
    let mut key = path_signature(&clip.clip_anchors);
    if clip.invert_path {
        key ^= 0x9e37_79b9_7f4a_7c15;
    }
    let (id, _) = page.list.paths.intern(key, path);
    Some((id, image_transform))
}

/// Defer-diagnostic for a clip on an image placed *without* an inner
/// `<Image ItemTransform>` (the legacy stretch-to-bounds path). We don't
/// synthesise the image-pixel→frame mapping there, so any clip — inline
/// geometry or a deferred type — is recorded as deferred and the image
/// renders frame-clipped only. A no-op when there's no clip.
fn report_clip_for_untransformed_image(
    page: &mut BuiltPage,
    clip: Option<&paged_model::ClippingPathSettings>,
    uri: Option<&str>,
    frame_id: Option<&str>,
) {
    let Some(clip) = clip else { return };
    if clip.is_deferred_clip() || clip.has_renderable_geometry() {
        report_clip_deferred(page, clip, uri, frame_id);
    }
}

#[cfg(test)]
mod clip_geometry_tests {
    use super::*;
    use paged_model::{ClippingPathSettings, ClippingType};

    fn corner(x: f32, y: f32) -> PathAnchor {
        PathAnchor {
            anchor: (x, y),
            left: (x, y),
            right: (x, y),
        }
    }

    /// A square clip (CW) with a smaller square hole authored in the
    /// SAME winding gets the inner contour re-wound so NonZero keeps it
    /// as a hole — verifiable by the inner contour's anchors appearing
    /// in reversed order.
    #[test]
    fn build_clip_path_flips_inner_contour_for_hole() {
        // Outer square 0..100 (CW in screen space), inner square 40..60
        // authored CW too (so it would NOT be a hole without flipping).
        let clip = ClippingPathSettings {
            clipping_type: Some(ClippingType::UserModifiedPath),
            invert_path: false,
            include_inside_edges: true,
            applied_path_name: None,
            threshold: None,
            tolerance: None,
            clip_anchors: vec![
                corner(0.0, 0.0),
                corner(100.0, 0.0),
                corner(100.0, 100.0),
                corner(0.0, 100.0),
                // inner
                corner(40.0, 40.0),
                corner(60.0, 40.0),
                corner(60.0, 60.0),
                corner(40.0, 60.0),
            ],
            clip_subpath_starts: vec![0, 4],
            clip_subpath_open: vec![false, false],
        };
        let path = build_image_clip_path(&clip, 100.0, 100.0).expect("path built");
        // Two MoveTo contours survive.
        let move_tos: Vec<_> = path
            .segments
            .iter()
            .filter_map(|s| match s {
                PathSegment::MoveTo { x, y } => Some((*x, *y)),
                _ => None,
            })
            .collect();
        assert_eq!(move_tos.len(), 2, "outer + hole contour");
        // The inner contour's first MoveTo is its first authored anchor
        // when NOT flipped, or its last anchor when flipped. Since both
        // squares are authored CW, the inner one is flipped, so its
        // MoveTo is the LAST authored inner anchor (40,60).
        assert_eq!(
            move_tos[1],
            (40.0, 60.0),
            "inner contour re-wound (reversed) so it punches a hole"
        );
    }

    /// Invert prepends a bounding-box contour and reverses the path so
    /// NonZero subtracts it — yielding two MoveTo contours where the
    /// FIRST is the bbox corner (0,0).
    #[test]
    fn build_clip_path_invert_prepends_bbox() {
        let clip = ClippingPathSettings {
            clipping_type: Some(ClippingType::UserModifiedPath),
            invert_path: true,
            include_inside_edges: false,
            applied_path_name: None,
            threshold: None,
            tolerance: None,
            clip_anchors: vec![
                corner(30.0, 30.0),
                corner(70.0, 30.0),
                corner(70.0, 70.0),
                corner(30.0, 70.0),
            ],
            clip_subpath_starts: Vec::new(),
            clip_subpath_open: Vec::new(),
        };
        let path = build_image_clip_path(&clip, 100.0, 100.0).expect("path built");
        let move_tos: Vec<_> = path
            .segments
            .iter()
            .filter_map(|s| match s {
                PathSegment::MoveTo { x, y } => Some((*x, *y)),
                _ => None,
            })
            .collect();
        assert_eq!(move_tos.len(), 2, "bbox + punched rectangle");
        assert_eq!(move_tos[0], (0.0, 0.0), "bbox contour first");
    }

    /// No anchors ⇒ no path (the defer path handles the diagnostic).
    #[test]
    fn build_clip_path_none_without_anchors() {
        let clip = ClippingPathSettings {
            clipping_type: Some(ClippingType::PhotoshopPath),
            invert_path: false,
            include_inside_edges: false,
            applied_path_name: Some("Path 1".to_string()),
            threshold: None,
            tolerance: None,
            clip_anchors: Vec::new(),
            clip_subpath_starts: Vec::new(),
            clip_subpath_open: Vec::new(),
        };
        assert!(build_image_clip_path(&clip, 100.0, 100.0).is_none());
        assert!(clip.is_deferred_clip());
        assert!(!clip.has_renderable_geometry());
    }
}

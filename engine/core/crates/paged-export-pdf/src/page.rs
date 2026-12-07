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

//! The per-page walk: the same DisplayList the rasterizers consume,
//! emitted as a PDF content stream. One page-level CTM handles the
//! y-down → y-up flip; every leaf primitive wraps its own transform
//! in a private q…Q so clips stay live across siblings (see
//! `gstate`).
//!
//! Transparency model: a BeginBlendGroup/PushLayer with a non-Normal
//! blend mode or group opacity < 1 captures its bracketed commands
//! into a transparency-group Form XObject (correct composite-then-
//! blend semantics — per-op `ca` would darken overlapping siblings);
//! trivial groups stay plain q…Q frames. All forms share the page's
//! one indirect /Resources dictionary.

use std::collections::HashMap;
use std::ops::Range;

use paged_compose::{DisplayCommand, GlyphRunEntry, Paint, Transform};
use pdf_writer::{Content, Finish, Name};

use crate::gstate::{FrameKind, StateStack};
use crate::writer::{DocState, FinishedPage, PageResources, PendingForm, PendingFormGroup};
use crate::{ExportDiagnostic, ExportError, ExportInput};

pub(crate) fn export_page(
    state: &mut DocState,
    input: &ExportInput<'_>,
    page: &paged_renderer::BuiltPage,
    page_index: usize,
    plan: Option<&crate::flatten::FlattenPlan>,
    diagnostics: &mut Vec<ExportDiagnostic>,
) -> Result<(), ExportError> {
    let list = &page.list;
    let trim_w = page.width_pt;
    let trim_h = page.height_pt;

    // Geometry: bleed from options override or the document's
    // declared preference; marks margin only when marks are on.
    let bleed = input.options.bleed.override_pt.unwrap_or(input.doc_bleed);
    let [bleed_top, bleed_left, bleed_bottom, bleed_right] = bleed;
    let marks_on = input.options.marks.crop_marks
        || input.options.marks.registration_marks
        || input.options.marks.color_bars
        || input.options.marks.page_info;
    let marks_margin = if marks_on {
        let offset = if input.options.marks.offset_pt > 0.0 {
            input.options.marks.offset_pt
        } else {
            6.0
        };
        offset + 18.0 + 6.0
    } else {
        0.0
    };
    let off_left = bleed_left + marks_margin;
    let off_bottom = bleed_bottom + marks_margin;
    let media_w = trim_w + bleed_left + bleed_right + marks_margin * 2.0;
    let media_h = trim_h + bleed_top + bleed_bottom + marks_margin * 2.0;

    // Boxes in PDF (y-up media) coords.
    let trim_box =
        pdf_writer::Rect::new(off_left, off_bottom, off_left + trim_w, off_bottom + trim_h);
    let bleed_box = pdf_writer::Rect::new(
        off_left - bleed_left,
        off_bottom - bleed_bottom,
        off_left + trim_w + bleed_right,
        off_bottom + trim_h + bleed_top,
    );
    let media_box = pdf_writer::Rect::new(0.0, 0.0, media_w, media_h);

    // Engine ADR 1094 — a page side over PDF's 14,400-unit limit (200 in,
    // 508 cm: fence banners, wall murals) is written in a larger user unit.
    // The boxes are divided by it and the page's base CTM scales the content
    // down by it, so every shading and tiling pattern (whose matrix maps to
    // the page's default space through the base CTM) and every form stays
    // right; marks and annotations are scaled the same way.
    let user_unit = crate::user_unit_for(media_w, media_h);
    // PDF 1.3 has no `/UserUnit`: a page larger than its limit cannot be
    // written to the PDF 1.3 levels at all.
    let flat = input.options.standard.forbids_transparency();
    if flat && user_unit != 1.0 {
        return Err(ExportError::PageTooLarge {
            page_index,
            standard: input.options.standard.title(),
        });
    }
    let inv_unit = 1.0 / user_unit;
    let scale_rect = |r: pdf_writer::Rect| {
        pdf_writer::Rect::new(
            r.x1 * inv_unit,
            r.y1 * inv_unit,
            r.x2 * inv_unit,
            r.y2 * inv_unit,
        )
    };
    let (media_box, trim_box, bleed_box) = (
        scale_rect(media_box),
        scale_rect(trim_box),
        scale_rect(bleed_box),
    );

    // The media box mapped into the content's y-down local space —
    // the universal /BBox for transparency-group forms (their content
    // draws under the live page CTM).
    let content_bbox = pdf_writer::Rect::new(
        -off_left,
        off_bottom + trim_h - media_h,
        media_w - off_left,
        off_bottom + trim_h,
    );

    // Index the glyph side-channel by command index.
    let glyph_by_cmd: HashMap<u32, Vec<&GlyphRunEntry>> = match &list.glyph_runs {
        Some(table) => {
            let mut m: HashMap<u32, Vec<&GlyphRunEntry>> = HashMap::new();
            for e in &table.entries {
                m.entry(e.command_index).or_default().push(e);
            }
            m
        }
        None => HashMap::new(),
    };

    // One indirect /Resources dict per page, shared by the page's
    // content stream AND every form captured from it (allocated up
    // front so forms can reference it before it is written).
    let resources_ref = state.refs.alloc();

    let mut walker = Walker {
        state,
        input,
        list,
        glyph_by_cmd,
        outline_font: HashMap::new(),
        upem_cache: HashMap::new(),
        resources: PageResources::default(),
        xobject_counter: 0,
        feather_consumed: std::collections::HashSet::new(),
        form_counter: 0,
        pending_forms: Vec::new(),
        content_bbox,
        diagnostics,
        base_ctm: [
            inv_unit,
            0.0,
            0.0,
            -inv_unit,
            off_left * inv_unit,
            (off_bottom + trim_h) * inv_unit,
        ],
        mcids: Vec::new(),
        form_depth: 0,
        blend_bakes: None,
        page_pt: (trim_w, trim_h),
        plan,
        replaying: false,
        flat,
        tagged: input.options.tagged && !flat,
    };

    let mut content = Content::new();
    let mut stack = StateStack::new();

    // Page-level CTM: translate the trim origin into the media box,
    // then flip y (content coordinates are y-down page-local pt).
    content.save_state();
    content.transform(walker.base_ctm);

    walker.walk(&mut content, &mut stack, 0..list.commands.len());
    // Engine ADR 1336 — what the flattening plan draws after the last
    // command.
    if let Some(ops) = plan.and_then(|p| p.before.get(&list.commands.len())) {
        walker.emit_flat_ops(&mut content, ops);
    }

    stack.flush(&mut content);
    content.restore_state(); // the page CTM save

    let Walker {
        resources: mut page_resources,
        pending_forms,
        mcids,
        ..
    } = walker;

    // Marks live OUTSIDE the flipped content space (media coords, scaled
    // into the user unit like the content).
    if marks_on {
        if user_unit != 1.0 {
            content.save_state();
            content.transform([inv_unit, 0.0, 0.0, inv_unit, 0.0, 0.0]);
        }
        let geo = crate::marks::MarkGeometry {
            media_w,
            media_h,
            trim: [off_left, off_bottom, off_left + trim_w, off_bottom + trim_h],
            bleed: [
                off_left - bleed_left,
                off_bottom - bleed_bottom,
                off_left + trim_w + bleed_right,
                off_bottom + trim_h + bleed_top,
            ],
        };
        crate::marks::emit_marks(
            &mut content,
            state,
            &mut page_resources,
            &geo,
            &input.options.marks,
        );
        if user_unit != 1.0 {
            content.restore_state();
        }
    }

    // Captured transparency groups / luminosity masks, written once
    // the page's resource set is complete (they share it by ref).
    write_pending_forms(state, pending_forms, resources_ref);

    // Write the content stream (Flate-compressed).
    let data = content.finish();
    let compressed = flate(&data);
    let content_ref = state.refs.alloc();
    {
        let mut s = state.pdf.stream(content_ref, &compressed);
        s.filter(pdf_writer::Filter::FlateDecode);
        s.finish();
    }
    // W1.4 — harvest link regions into media-space Link annotations.
    // The region rects are page-local pt (y-down, origin at the page's
    // top-left); the page CTM flips them into the media box exactly the
    // way the content stream is flipped, so a `/URI` / `/GoTo` rect lands
    // over the glyphs it covers. Unresolved targets carry no PDF action
    // and are skipped.
    let mut link_annots: Vec<crate::writer::LinkAnnot> = Vec::new();
    if let Some(table) = &list.link_regions {
        use paged_compose::LinkTarget;
        for region in &table.regions {
            let target = match &region.target {
                LinkTarget::Url(url) => crate::writer::LinkAnnotTarget::Uri(url.clone()),
                LinkTarget::PageIndex(i) => crate::writer::LinkAnnotTarget::Page(*i),
                LinkTarget::Unresolved(_) => continue,
            };
            let r = region.rect;
            // Page-local y-down → media y-up (mirror the page CTM).
            let x0 = off_left + r.x;
            let x1 = off_left + r.x + r.w;
            let y_top = off_bottom + trim_h - r.y;
            let y_bottom = off_bottom + trim_h - r.y - r.h;
            link_annots.push(crate::writer::LinkAnnot {
                rect: scale_rect(pdf_writer::Rect::new(x0, y_bottom, x1, y_top)),
                target,
            });
        }
    }

    let page_ref = state.refs.alloc();
    state.pages.push(FinishedPage {
        page_ref,
        content_ref,
        media_box,
        trim_box,
        bleed_box,
        resources: page_resources,
        resources_ref,
        link_annots,
        mcids,
        user_unit,
    });
    Ok(())
}

/// Write the transparency groups / soft masks a walk captured; they share
/// the resources dictionary `resources_ref`.
fn write_pending_forms(
    state: &mut DocState,
    pending_forms: Vec<PendingForm>,
    resources_ref: pdf_writer::Ref,
) {
    for form in pending_forms {
        let compressed = flate(&form.data);
        let mut x = state.pdf.form_xobject(form.form_ref, &compressed);
        x.filter(pdf_writer::Filter::FlateDecode);
        x.bbox(form.bbox);
        x.pair(Name(b"Resources"), resources_ref);
        let mut g = x.group();
        g.transparency();
        match form.group {
            // Non-isolated (InDesign's default): blend modes inside
            // interact with the page backdrop; the blending colour
            // space is inherited from the parent group.
            PendingFormGroup::TransparencyInherit => {}
            PendingFormGroup::TransparencyFlags { isolated, knockout } => {
                if isolated {
                    g.isolated(true);
                }
                if knockout {
                    g.knockout(true);
                }
            }
            // Luminosity masks composite against a defined black
            // backdrop in their OWN space.
            PendingFormGroup::LuminosityGray => {
                g.isolated(true);
                g.color_space().device_gray();
            }
            // C-28 — an `/S /Alpha` mask reads the group's accumulated
            // alpha, so it must be isolated (no parent backdrop
            // leaking in) but needs no blending colour space.
            PendingFormGroup::AlphaGroup => {
                g.isolated(true);
            }
        }
        g.finish();
        x.finish();
    }
}

fn flate(data: &[u8]) -> Vec<u8> {
    use std::io::Write as _;
    let mut enc = flate2::write::ZlibEncoder::new(Vec::new(), flate2::Compression::default());
    let _ = enc.write_all(data);
    enc.finish().unwrap_or_default()
}

/// Find the index of the EndBlendGroup/PopLayer matching the
/// Begin/Push at `start`. The bracket pairs form a well-nested tree,
/// so counting only the same pair kind is sufficient.
pub(crate) fn find_group_end(commands: &[DisplayCommand], start: usize) -> usize {
    let is_layer = matches!(commands[start], DisplayCommand::PushLayer { .. });
    let mut depth = 0usize;
    for (idx, cmd) in commands.iter().enumerate().skip(start) {
        match (is_layer, cmd) {
            (false, DisplayCommand::BeginBlendGroup { .. })
            | (true, DisplayCommand::PushLayer { .. }) => depth += 1,
            (false, DisplayCommand::EndBlendGroup(_)) | (true, DisplayCommand::PopLayer(_)) => {
                depth -= 1;
                if depth == 0 {
                    return idx;
                }
            }
            _ => {}
        }
    }
    // Unbalanced list — treat everything to the end as the group.
    commands.len()
}

/// Engine ADR 1039 — the `EndSymbol` closing the `BeginSymbol` at `start`
/// (symbols do not nest; an unclosed one runs to the end).
fn find_symbol_end(commands: &[DisplayCommand], start: usize) -> usize {
    commands
        .iter()
        .enumerate()
        .skip(start + 1)
        .find(|(_, c)| matches!(c, DisplayCommand::EndSymbol(_)))
        .map(|(i, _)| i)
        .unwrap_or(commands.len())
}

/// C-28 — locate the `BeginMaskedContent` and `EndSoftMask` matching
/// the `BeginSoftMask` at `start`. Returns `(mid, end)` such that
/// `start+1..mid` is the mask ARTWORK and `mid+1..end` is the masked
/// content. Soft-mask brackets nest well-formed, so counting only the
/// soft-mask markers is sufficient — the artwork itself may contain a
/// whole nested bracket.
///
/// An unbalanced list degrades safely: a missing `BeginMaskedContent`
/// makes the whole tail artwork (nothing paints, which is the honest
/// reading of "the mask never closed"); a missing `EndSoftMask` runs
/// the masked content to the end of the list.
pub(crate) fn find_soft_mask_parts(commands: &[DisplayCommand], start: usize) -> (usize, usize) {
    let mut depth = 0usize;
    let mut mid = commands.len();
    for (idx, cmd) in commands.iter().enumerate().skip(start) {
        match cmd {
            DisplayCommand::BeginSoftMask { .. } => depth += 1,
            DisplayCommand::BeginMaskedContent(_) => {
                if depth == 1 && mid == commands.len() {
                    mid = idx;
                }
            }
            DisplayCommand::EndSoftMask(_) => {
                depth -= 1;
                if depth == 0 {
                    return (mid.min(idx), idx);
                }
            }
            _ => {}
        }
    }
    (mid, commands.len())
}

/// Per-page walk state. `walk` recurses for captured transparency
/// groups, each into its own content stream; everything else
/// (resource interning, font usage, counters) is shared.
struct Walker<'a, 'b> {
    state: &'b mut DocState,
    input: &'b ExportInput<'a>,
    list: &'b paged_compose::DisplayList,
    glyph_by_cmd: HashMap<u32, Vec<&'b GlyphRunEntry>>,
    /// Fonts that failed the fsType gate stay as outlines.
    outline_font: HashMap<u32, bool>,
    upem_cache: HashMap<u32, f32>,
    resources: PageResources,
    xobject_counter: u32,
    form_counter: u32,
    pending_forms: Vec<PendingForm>,
    content_bbox: pdf_writer::Rect,
    diagnostics: &'b mut Vec<ExportDiagnostic>,
    /// Feather commands whose run is already being painted under their
    /// soft mask. The masked run is walked RECURSIVELY, and without
    /// this the same fill would be detected as feathered again on the
    /// way in — a loop with no bottom.
    feather_consumed: std::collections::HashSet<usize>,
    /// The page-level CTM (trim origin + y-flip). A shading pattern's
    /// matrix maps pattern space to the page's DEFAULT space, not the
    /// CTM in force when it paints, so a gradient stroke needs it.
    base_ctm: [f32; 6],
    /// Engine ADR 1034 — the CPU lane's composite of every group in one
    /// of Photoshop's blend modes (PDF has no name for them), keyed by
    /// the group's opening command; `None` until the first such group.
    blend_bakes: Option<HashMap<usize, paged_gpu::BlendBake>>,
    /// Page size in pt, for the bake raster.
    page_pt: (f32, f32),
    /// ADR 182 — the page's marked content, by MCID: the paragraph each
    /// marked text object is text of. Only the page's own content stream
    /// is marked; text captured into a form (a transparency group, a
    /// soft mask's artwork) stays unmarked (`form_depth`).
    mcids: Vec<paged_compose::StructKey>,
    form_depth: usize,
    /// Engine ADR 1336 — the page's flattening plan (PDF/X-1a and X-3):
    /// the transparent atoms it skips and what it draws in their place.
    plan: Option<&'b crate::flatten::FlattenPlan>,
    /// Drawing a plan's `Replay`: the plan's insertions are not drawn
    /// again inside it.
    replaying: bool,
    /// The standard forbids transparency: nothing the walker writes may
    /// carry any (the plan took it out), and a symbol copy is drawn in
    /// place instead of through its form.
    flat: bool,
    /// The export is tagged (never under the PDF 1.3 levels).
    tagged: bool,
}

impl<'a, 'b> Walker<'a, 'b> {
    /// Engine ADR 1336 — draw what a flattening plan puts in place of
    /// transparency: a region's image clipped to its footprints, opaque
    /// commands drawn again over it, the opaque pieces of a
    /// vector-flattened object.
    fn emit_flat_ops(&mut self, content: &mut Content, ops: &[crate::flatten::FlatOp]) {
        use crate::flatten::FlatOp;
        let list = self.list;
        for op in ops {
            match op {
                FlatOp::Raster { raster, clip } => {
                    let img_ref = crate::image::write_region_raster(self.state, raster);
                    let name = format!("Xf{}", self.xobject_counter);
                    self.xobject_counter += 1;
                    self.resources.x_objects.insert(name.clone(), img_ref);
                    content.save_state();
                    for r in clip {
                        content.rect(r.x, r.y, r.w, r.h);
                    }
                    content.clip_nonzero();
                    content.end_path();
                    let b = raster.bounds_pt();
                    // The unit square is y-up; content space is y-down.
                    content.transform([b.w, 0.0, 0.0, -b.h, b.x, b.y + b.h]);
                    content.x_object(Name(name.as_bytes()));
                    content.restore_state();
                }
                FlatOp::Replay { clips, range } => {
                    content.save_state();
                    for &k in clips {
                        if let DisplayCommand::PushClip { path_id, transform } = &list.commands[k] {
                            if let Some(path) = list.paths.get(*path_id) {
                                emit_transformed_clip(content, path, transform);
                            }
                        }
                    }
                    let mut stack = StateStack::new();
                    let was = std::mem::replace(&mut self.replaying, true);
                    self.walk(content, &mut stack, range.clone());
                    self.replaying = was;
                    stack.flush(content);
                    content.restore_state();
                }
                FlatOp::Fill { path, paint, clips } => {
                    content.save_state();
                    for c in clips {
                        crate::path::emit_path(content, c);
                        crate::path::clip(content, c);
                        content.end_path();
                    }
                    crate::color::set_fill_paint(
                        content,
                        self.state,
                        &mut self.resources,
                        self.input,
                        &list.spot_inks,
                        paint,
                    );
                    crate::path::emit_path(content, path);
                    crate::path::fill(content, path);
                    content.restore_state();
                }
                FlatOp::Stroke {
                    path,
                    paint,
                    stroke,
                    clips,
                } => {
                    content.save_state();
                    for c in clips {
                        crate::path::emit_path(content, c);
                        crate::path::clip(content, c);
                        content.end_path();
                    }
                    crate::color::set_stroke_paint(
                        content,
                        self.state,
                        &mut self.resources,
                        self.input,
                        &list.spot_inks,
                        paint,
                    );
                    crate::path::emit_stroke_params(content, stroke);
                    crate::path::emit_path(content, path);
                    content.stroke();
                    content.restore_state();
                }
            }
        }
    }

    /// Engine ADR 1039 — the form XObject of a symbol definition, written
    /// the first time any page draws it: the definition's own list walked
    /// into a content stream with a resources dictionary of its own (so
    /// one form serves every page), in the definition's space.
    fn symbol_form(&mut self, sf: &'b paged_compose::SymbolForm) -> pdf_writer::Ref {
        if let Some(r) = self.state.symbol_forms.get(&sf.key) {
            return *r;
        }
        let form_ref = self.state.refs.alloc();
        let resources_ref = self.state.refs.alloc();
        self.state.symbol_forms.insert(sf.key, form_ref);
        let list: &'b paged_compose::DisplayList = &sf.list;
        let glyph_by_cmd: HashMap<u32, Vec<&GlyphRunEntry>> = match &list.glyph_runs {
            Some(table) => {
                let mut m: HashMap<u32, Vec<&GlyphRunEntry>> = HashMap::new();
                for e in &table.entries {
                    m.entry(e.command_index).or_default().push(e);
                }
                m
            }
            None => HashMap::new(),
        };
        let [x, y, w, h] = sf.bbox;
        let bbox = pdf_writer::Rect::new(x, y, x + w, y + h);
        let (data, resources, pending) = {
            let mut inner = Walker {
                state: &mut *self.state,
                input: self.input,
                list,
                glyph_by_cmd,
                outline_font: HashMap::new(),
                upem_cache: HashMap::new(),
                resources: PageResources::default(),
                xobject_counter: 0,
                feather_consumed: std::collections::HashSet::new(),
                form_counter: 0,
                pending_forms: Vec::new(),
                // Transparency groups inside the definition span it.
                content_bbox: bbox,
                diagnostics: &mut *self.diagnostics,
                base_ctm: [1.0, 0.0, 0.0, 1.0, 0.0, 0.0],
                // A Photoshop mode inside the definition bakes against the
                // definition's own list (engine ADR 1034).
                blend_bakes: None,
                page_pt: (x + w, y + h),
                mcids: Vec::new(),
                form_depth: 1,
                plan: None,
                replaying: false,
                flat: self.flat,
                tagged: self.tagged,
            };
            let mut content = Content::new();
            let mut stack = StateStack::new();
            inner.walk(&mut content, &mut stack, 0..list.commands.len());
            stack.flush(&mut content);
            (
                content.finish().to_vec(),
                inner.resources,
                inner.pending_forms,
            )
        };
        write_pending_forms(self.state, pending, resources_ref);
        let compressed = flate(&data);
        let mut x = self.state.pdf.form_xobject(form_ref, &compressed);
        x.filter(pdf_writer::Filter::FlateDecode);
        x.bbox(bbox);
        x.pair(Name(b"Resources"), resources_ref);
        x.finish();
        self.state.symbol_resources.push((resources_ref, resources));
        form_ref
    }

    /// Draw the effect layer `[start, end]` as an image (see the arm in
    /// `walk`). `false` when this build cannot, and the caller writes the
    /// layer's content as a plain group.
    fn emit_effect_layer(
        &mut self,
        content: &mut Content,
        start: usize,
        end: usize,
        blend: paged_compose::BlendMode,
        opacity: f32,
    ) -> bool {
        #[cfg(feature = "raster-effects")]
        {
            let ppi = self.input.options.effect_dpi.max(72.0);
            let finding = ExportDiagnostic::EffectRasterized { ppi };
            if !self.diagnostics.contains(&finding) {
                self.diagnostics.push(finding);
            }
            let Some(layer) = paged_gpu::rasterize_layer(self.list, start, end, ppi) else {
                return true;
            };
            let n = (layer.w * layer.h) as usize;
            let mut rgb = Vec::with_capacity(n * 3);
            let mut alpha = Vec::with_capacity(n);
            for px in layer.rgba.as_chunks::<4>().0 {
                let a = px[3];
                alpha.push(a);
                for c in &px[..3] {
                    rgb.push(if a == 0 {
                        0
                    } else {
                        ((*c as u32 * 255 + a as u32 / 2) / a as u32).min(255) as u8
                    });
                }
            }
            let deflate = |data: &[u8]| {
                use std::io::Write as _;
                let mut enc =
                    flate2::write::ZlibEncoder::new(Vec::new(), flate2::Compression::default());
                let _ = enc.write_all(data);
                enc.finish().unwrap_or_default()
            };
            let mask_ref = self.state.refs.alloc();
            {
                let data = deflate(&alpha);
                let mut x = self.state.pdf.image_xobject(mask_ref, &data);
                x.width(layer.w as i32);
                x.height(layer.h as i32);
                x.bits_per_component(8);
                x.color_space().device_gray();
                x.filter(pdf_writer::Filter::FlateDecode);
                x.finish();
            }
            let img_ref = self.state.refs.alloc();
            {
                let data = deflate(&rgb);
                let mut x = self.state.pdf.image_xobject(img_ref, &data);
                x.width(layer.w as i32);
                x.height(layer.h as i32);
                x.bits_per_component(8);
                x.color_space().device_rgb();
                x.filter(pdf_writer::Filter::FlateDecode);
                x.s_mask(mask_ref);
                x.finish();
            }
            let name = format!("Xl{}", self.xobject_counter);
            self.xobject_counter += 1;
            self.resources.x_objects.insert(name.clone(), img_ref);
            let b = layer.bounds_pt();
            content.save_state();
            crate::transparency::apply_gs(
                content,
                self.state,
                &mut self.resources,
                Some(blend),
                Some(opacity),
                false,
            );
            content.transform([b.w, 0.0, 0.0, -b.h, b.x, b.y + b.h]);
            content.x_object(Name(name.as_bytes()));
            content.restore_state();
            true
        }
        #[cfg(not(feature = "raster-effects"))]
        {
            let _ = (content, start, end, blend, opacity);
            if !self
                .diagnostics
                .contains(&ExportDiagnostic::EffectNotRasterized)
            {
                self.diagnostics.push(ExportDiagnostic::EffectNotRasterized);
            }
            false
        }
    }

    /// Borrow what the effect emitters need in one shape.
    fn effect_ctx(&mut self, input: &ExportInput<'_>) -> crate::effects::EffectCtx<'_> {
        crate::effects::EffectCtx {
            state: self.state,
            resources: &mut self.resources,
            effect_dpi: input.options.effect_dpi.max(72.0),
            xobject_counter: &mut self.xobject_counter,
        }
    }

    /// A feather applies to the object's OWN paint, so it cannot be
    /// stamped like a glow — it has to mask the fill. The renderer
    /// emits a frame as `[OuterGlow] FillPath [InnerShadow, InnerGlow,
    /// BevelEmboss, Satin, Feather, DirectionalFeather,
    /// GradientFeather]`, all sharing one `path_id`, so from a fill the
    /// run that belongs to it is unambiguous.
    ///
    /// Returns `(feather index, last index of the run)` when the run
    /// carries a feather.
    ///
    /// A run may also open at a [`DisplayCommand::BeginFeatheredObject`]:
    /// a frame paints its picture, its interior effects, its stroke and
    /// (a text frame) its text between its fill and its feathers, so the
    /// run reaches from the marker over all of them to the feather that
    /// carries the marker's path.
    fn feathered_run(&self, at: usize, range_end: usize) -> Option<(usize, usize)> {
        if self.feather_consumed.contains(&at) {
            return None;
        }
        feathered_run(&self.list.commands, at, range_end)
    }

    /// Paint `at..=end` under a luminosity soft mask built from the
    /// feather's coverage — the PDF construct for "this object fades
    /// out at its edges", and the one InDesign itself exports.
    fn emit_feathered_run(
        &mut self,
        content: &mut Content,
        stack: &mut StateStack,
        at: usize,
        feather_idx: usize,
        end: usize,
    ) -> bool {
        let dpi = self.input.options.effect_dpi.max(72.0);
        let mask = match &self.list.commands[feather_idx] {
            DisplayCommand::Feather {
                path_id,
                transform,
                params,
            } => self
                .list
                .paths
                .get(*path_id)
                .and_then(|p| crate::transparency::feather_mask(p, transform, params, dpi)),
            DisplayCommand::DirectionalFeather {
                path_id,
                transform,
                params,
            } => self.list.paths.get(*path_id).and_then(|p| {
                crate::transparency::directional_feather_mask(p, transform, params, dpi)
            }),
            _ => None,
        };
        let Some(mask) = mask else { return false };
        // The whole run: a marker-opened one holds the fill, which must
        // not open a run of its own inside the masked walk.
        self.feather_consumed.extend(at..=end);

        let mask_ref = crate::transparency::write_gray_mask_image(self.state, &mask);
        // The mask form paints just that image; everything the form does
        // not cover reads as the backdrop (black ⇒ hidden), which is
        // what a feather wants outside the object's own box.
        let name = format!("Xm{}", self.xobject_counter);
        self.xobject_counter += 1;
        self.resources.x_objects.insert(name.clone(), mask_ref);
        let mut form = Content::new();
        crate::transparency::place_stamp(&mut form, &mask.grid, &name, (0.0, 0.0));
        let form_ref = self.state.refs.alloc();
        self.pending_forms.push(PendingForm {
            form_ref,
            data: form.finish().to_vec(),
            bbox: self.content_bbox,
            group: PendingFormGroup::LuminosityGray,
        });
        let gs_ref = self.state.refs.alloc();
        {
            let mut gs = self.state.pdf.ext_graphics(gs_ref);
            let mut sm = gs.soft_mask();
            sm.subtype(pdf_writer::types::MaskType::Luminosity);
            sm.group(form_ref);
            sm.backdrop([0.0]);
            sm.finish();
            gs.finish();
        }
        let gs_name = format!("GsSm{}", self.resources.ext_g_states.len());
        self.resources.ext_g_states.insert(gs_name.clone(), gs_ref);
        content.save_state();
        content.set_parameters(Name(gs_name.as_bytes()));
        self.walk(content, stack, at..end + 1);
        content.restore_state();
        true
    }

    /// Engine ADR 1034 — draw the bake of the Photoshop-mode group that
    /// opens at `begin`: an RGB image XObject with its alpha as `/SMask`
    /// over the bake's rectangle. The bake holds the backdrop with the
    /// group blended in, so painting it over the backdrop (opaque where
    /// the backdrop is) is the composite.
    fn emit_blend_bake(
        &mut self,
        content: &mut Content,
        begin: usize,
        mode: paged_compose::BlendMode,
    ) {
        let dpi = self.input.options.effect_dpi.max(72.0);
        if self.blend_bakes.is_none() {
            let mut options = paged_gpu::RasterOptions::new(self.page_pt.0, self.page_pt.1);
            options.dpi = dpi;
            options.background = paged_compose::Color::rgba(0.0, 0.0, 0.0, 0.0);
            let (_, bakes) = paged_gpu::vcpu::rasterize_with_blend_bakes(self.list, &options);
            self.blend_bakes = Some(bakes.into_iter().map(|b| (b.begin, b)).collect());
        }
        self.diagnostics
            .push(ExportDiagnostic::BlendModeRasterized { mode: mode.name() });
        let Some(bake) = self.blend_bakes.as_ref().and_then(|b| b.get(&begin)) else {
            return;
        };
        let n = (bake.w as usize) * (bake.h as usize);
        let mut rgb = Vec::with_capacity(n * 3);
        let mut alpha = Vec::with_capacity(n);
        for px in bake.rgba.as_chunks::<4>().0 {
            let a = px[3];
            for c in &px[..3] {
                // Premultiplied → straight.
                let v = if a == 0 {
                    0
                } else {
                    ((*c as u32 * 255 + a as u32 / 2) / a as u32).min(255) as u8
                };
                rgb.push(v);
            }
            alpha.push(a);
        }
        let deflate = |data: &[u8]| {
            use std::io::Write as _;
            let mut enc =
                flate2::write::ZlibEncoder::new(Vec::new(), flate2::Compression::default());
            let _ = enc.write_all(data);
            enc.finish().unwrap_or_default()
        };
        let smask_ref = self.state.refs.alloc();
        {
            let data = deflate(&alpha);
            let mut x = self.state.pdf.image_xobject(smask_ref, &data);
            x.width(bake.w as i32);
            x.height(bake.h as i32);
            x.bits_per_component(8);
            x.color_space().device_gray();
            x.filter(pdf_writer::Filter::FlateDecode);
            x.finish();
        }
        let img_ref = self.state.refs.alloc();
        {
            let data = deflate(&rgb);
            let mut x = self.state.pdf.image_xobject(img_ref, &data);
            x.width(bake.w as i32);
            x.height(bake.h as i32);
            x.bits_per_component(8);
            x.color_space().device_rgb();
            x.filter(pdf_writer::Filter::FlateDecode);
            x.s_mask(smask_ref);
            x.finish();
        }
        let name = format!("Xb{}", self.xobject_counter);
        self.xobject_counter += 1;
        self.resources.x_objects.insert(name.clone(), img_ref);
        let k = 72.0 / dpi;
        let (x0, y0) = (bake.x as f32 * k, bake.y as f32 * k);
        let (w, h) = (bake.w as f32 * k, bake.h as f32 * k);
        content.save_state();
        // The unit square is y-up; content space is y-down.
        content.transform([w, 0.0, 0.0, -h, x0, y0 + h]);
        content.x_object(Name(name.as_bytes()));
        content.restore_state();
    }

    fn walk(&mut self, content: &mut Content, stack: &mut StateStack, range: Range<usize>) {
        let list = self.list;
        let input = self.input;
        let commands = &list.commands;
        let mut i = range.start;
        while i < range.end {
            // Engine ADR 1336 — the flattening plan: what it draws before
            // this command, and the transparent atom it skips here.
            if let Some(plan) = self.plan {
                if !self.replaying {
                    if let Some(ops) = plan.before.get(&i) {
                        self.emit_flat_ops(content, ops);
                    }
                }
                if let Some(&end) = plan.skip.get(&i) {
                    i = end + 1;
                    continue;
                }
            }
            if let Some((feather_idx, end)) = self
                .feathered_run(i, range.end)
                .filter(|_| !self.flat)
            {
                if self.emit_feathered_run(content, stack, i, feather_idx, end) {
                    i = end + 1;
                    continue;
                }
            }
            // Glyph-paralleled command? Collect the consecutive slice
            // sharing (font, size, paint) and emit ONE text object at
            // this z-position.
            if let Some(entries) = self.glyph_by_cmd.get(&(i as u32)) {
                let entry = entries[0];
                // `face_id`, not `font_id`. The first resolves to face
                // BYTES; the second is the glyph-outline cache key with
                // the wght mixed in. Asking with the second missed
                // every time, and a miss reads as "this font forbids
                // embedding" — so every PDF came out with its text
                // drawn as outlines and nothing said why.
                //
                // `face_id: None` is the honest case: the outlines have
                // a wght variation baked in, so the bytes alone would
                // render the wrong weight and outlines are correct.
                let embeddable = match self.outline_font.get(&entry.font_id) {
                    Some(ok) => *ok,
                    None => {
                        let ok = entry
                            .face_id
                            .and_then(|face| {
                                let fonts = input.fonts?;
                                Some((fonts.font_bytes(face)?, fonts.face_index(face)))
                            })
                            .map(|(bytes, index)| {
                                self.state
                                    .fonts
                                    .check_embeddable(entry.font_id, bytes, index)
                            })
                            .unwrap_or(false);
                        self.outline_font.insert(entry.font_id, ok);
                        ok
                    }
                };
                if embeddable && input.fonts.is_some() && !self.plan.is_some_and(|p| p.outline_text) {
                    // Gather the consecutive run (within this range).
                    let mut slice: Vec<&GlyphRunEntry> = Vec::new();
                    let mut j = i;
                    while j < range.end {
                        match self.glyph_by_cmd.get(&(j as u32)) {
                            Some(es)
                                if es.iter().all(|e| {
                                    e.font_id == entry.font_id
                                        && (e.font_size - entry.font_size).abs() < 1e-3
                                        && paint_key(&e.paint) == paint_key(&entry.paint)
                                        && !e.is_stroke
                                        && (!self.tagged || e.structure == entry.structure)
                                }) =>
                            {
                                slice.extend(es.iter().copied());
                                j += 1;
                            }
                            _ => break,
                        }
                    }
                    if !slice.is_empty() && !entry.is_stroke {
                        let mut font_name = String::new();
                        let mut font_ref = pdf_writer::Ref::new(1);
                        // Each glyph with the source characters it stands
                        // for: the font's ToUnicode holds them, or, for a
                        // glyph already mapped to others, an ActualText
                        // span around this use does.
                        let pairs: Vec<(&GlyphRunEntry, u16, Option<String>)> = slice
                            .iter()
                            .map(|e| {
                                let text = crate::text::glyph_text(e);
                                let (name, fref, new_gid, mapped) = self.state.fonts.use_glyph(
                                    &mut self.state.refs,
                                    e.font_id,
                                    e.face_id,
                                    e.glyph_id,
                                    text.as_deref(),
                                );
                                font_name = name;
                                font_ref = fref;
                                (*e, new_gid, text.filter(|_| !mapped))
                            })
                            .collect();
                        self.resources
                            .fonts
                            .entry(font_name.clone())
                            .or_insert(font_ref);
                        let upem = *self.upem_cache.entry(entry.font_id).or_insert_with(|| {
                            entry
                                .face_id
                                .and_then(|face| {
                                    let fonts = input.fonts?;
                                    Some((fonts.font_bytes(face)?, fonts.face_index(face)))
                                })
                                .and_then(|(b, index)| ttf_parser::Face::parse(b, index).ok())
                                .map(|f| f.units_per_em() as f32)
                                .unwrap_or(1000.0)
                        });
                        // ADR 182 — a paragraph's text is its marked
                        // content, one MCID per text object.
                        let mcid = entry
                            .structure
                            .filter(|_| self.tagged && self.form_depth == 0)
                            .map(|key| {
                                self.mcids.push(key);
                                (self.mcids.len() - 1) as i32
                            });
                        if let Some(id) = mcid {
                            content
                                .begin_marked_content_with_properties(Name(b"P"))
                                .properties()
                                .identify(id);
                        }
                        content.save_state();
                        crate::color::set_fill_paint(
                            content,
                            self.state,
                            &mut self.resources,
                            input,
                            &list.spot_inks,
                            &entry.paint,
                        );
                        crate::text::emit_text_slice(
                            content,
                            &font_name,
                            entry.font_size,
                            upem,
                            &pairs,
                        );
                        content.restore_state();
                        if mcid.is_some() {
                            content.end_marked_content();
                        }
                        i = j;
                        continue;
                    }
                }
                // Not embeddable / no font source → fall through and
                // emit the outline command below (the fallback the
                // concept demands — never silent, the diagnostic lands
                // in write_fonts).
            }

            match &commands[i] {
                DisplayCommand::FillPath {
                    path_id,
                    paint,
                    transform,
                } => {
                    self.emit_fill(content, *path_id, paint, transform, None, false);
                }
                DisplayCommand::FillPathBlend {
                    path_id,
                    paint,
                    transform,
                    blend_mode,
                } => {
                    self.emit_fill(
                        content,
                        *path_id,
                        paint,
                        transform,
                        Some(*blend_mode),
                        false,
                    );
                }
                DisplayCommand::FillPathOverprint {
                    path_id,
                    paint,
                    transform,
                } => {
                    self.emit_fill(content, *path_id, paint, transform, None, true);
                }
                DisplayCommand::StrokePath {
                    path_id,
                    paint,
                    stroke,
                    transform,
                } => {
                    self.emit_stroke(content, *path_id, paint, stroke, transform, false);
                }
                DisplayCommand::StrokePathOverprint {
                    path_id,
                    paint,
                    stroke,
                    transform,
                } => {
                    self.emit_stroke(content, *path_id, paint, stroke, transform, true);
                }
                DisplayCommand::PushClip { path_id, transform } => {
                    stack.push(content, FrameKind::Clip);
                    // The clip path must live under the CURRENT CTM (a
                    // q/Q-wrapped `cm` would kill the clip with the Q),
                    // so transform it point-wise instead.
                    if let Some(path) = list.paths.get(*path_id) {
                        emit_transformed_clip(content, path, transform);
                    }
                }
                DisplayCommand::PopClip(_) => {
                    stack.pop(content, FrameKind::Clip);
                }
                // Engine ADR 1008 — a layer effect has no PDF operator:
                // the layer is drawn by the CPU rasterizer, effect
                // applied, and placed as one image under its blend mode
                // and opacity.
                DisplayCommand::PushLayer {
                    effect,
                    blend_mode,
                    opacity,
                    ..
                } if *effect != paged_compose::LayerEffect::None
                    && self.emit_effect_layer(
                        content,
                        i,
                        find_group_end(commands, i).min(range.end),
                        *blend_mode,
                        *opacity,
                    ) =>
                {
                    i = find_group_end(commands, i).min(range.end);
                }
                DisplayCommand::BeginBlendGroup {
                    blend_mode,
                    opacity,
                    ..
                }
                | DisplayCommand::PushLayer {
                    blend_mode,
                    opacity,
                    ..
                } => {
                    let kind = if matches!(commands[i], DisplayCommand::PushLayer { .. }) {
                        FrameKind::Layer
                    } else {
                        FrameKind::BlendGroup
                    };
                    // R-10: IDML's `IsolateBlending` / `KnockoutGroup`
                    // need a real group even at Normal / 100 %.
                    let (isolated, knockout) = match &commands[i] {
                        DisplayCommand::BeginBlendGroup {
                            isolated, knockout, ..
                        } => (*isolated, *knockout),
                        _ => (false, false),
                    };
                    if !blend_mode.is_native() {
                        // Engine ADR 1034: a Photoshop mode. PDF cannot
                        // name it, so the group is drawn as the CPU
                        // lane's composite of it over its backdrop, at
                        // the effect resolution — visually exact, no
                        // longer vector — and reported.
                        let end = find_group_end(commands, i);
                        self.emit_blend_bake(content, i, *blend_mode);
                        i = end;
                        i += 1;
                        continue;
                    }
                    // Under PDF/X-1a and X-3 an isolated or knockout group
                    // reaching here holds nothing transparent (the
                    // flattener took it whole otherwise): a plain frame
                    // draws it the same.
                    let needs_group = *blend_mode != paged_compose::BlendMode::Normal
                        || *opacity < 0.999
                        || (!self.flat && (isolated || knockout));
                    if needs_group {
                        // Capture the bracketed commands into their
                        // own stream → transparency-group Form
                        // XObject, composited ONCE under gs.
                        let end = find_group_end(commands, i);
                        let mut inner = Content::new();
                        let mut inner_stack = StateStack::new();
                        self.form_depth += 1;
                        self.walk(&mut inner, &mut inner_stack, i + 1..end.min(range.end));
                        self.form_depth -= 1;
                        inner_stack.flush(&mut inner);
                        let form_ref = self.state.refs.alloc();
                        self.pending_forms.push(PendingForm {
                            form_ref,
                            data: inner.finish().to_vec(),
                            bbox: self.content_bbox,
                            group: if isolated || knockout {
                                PendingFormGroup::TransparencyFlags { isolated, knockout }
                            } else {
                                PendingFormGroup::TransparencyInherit
                            },
                        });
                        let name = format!("Fm{}", self.form_counter);
                        self.form_counter += 1;
                        self.resources.x_objects.insert(name.clone(), form_ref);
                        content.save_state();
                        crate::transparency::apply_gs(
                            content,
                            self.state,
                            &mut self.resources,
                            Some(*blend_mode),
                            Some(*opacity),
                            false,
                        );
                        content.x_object(Name(name.as_bytes()));
                        content.restore_state();
                        i = end; // loop tail advances past the End
                    } else {
                        // Normal + fully opaque: a plain state frame
                        // is visually identical and far cheaper.
                        stack.push(content, kind);
                    }
                }
                // Engine ADR 1039 — one instance of a symbol: a reference to
                // the definition's form XObject, written once per document.
                DisplayCommand::BeginSymbol { form, transform } if !self.flat => {
                    if let Some(sf) = list.symbol_forms.get(*form as usize) {
                        let form_ref = self.symbol_form(sf);
                        let name = match self
                            .resources
                            .x_objects
                            .iter()
                            .find(|(_, r)| **r == form_ref)
                        {
                            Some((n, _)) => n.clone(),
                            None => {
                                let n = format!("Sy{}", self.form_counter);
                                self.form_counter += 1;
                                self.resources.x_objects.insert(n.clone(), form_ref);
                                n
                            }
                        };
                        content.save_state();
                        content.transform(transform.0);
                        content.x_object(Name(name.as_bytes()));
                        content.restore_state();
                        i = find_symbol_end(commands, i).min(range.end.saturating_sub(1));
                    }
                }
                // Under PDF/X-1a and X-3 the copy between the markers is
                // drawn in place: its atoms are the page's, flattened with
                // it.
                DisplayCommand::BeginSymbol { .. } | DisplayCommand::EndSymbol(_) => {}
                DisplayCommand::EndBlendGroup(_) => {
                    stack.pop(content, FrameKind::BlendGroup);
                }
                DisplayCommand::PopLayer(_) => {
                    stack.pop(content, FrameKind::Layer);
                }
                DisplayCommand::Image {
                    image_id,
                    transform,
                } => {
                    if let Some(img) = list.image(*image_id) {
                        // Placed size for the downsampling gate: the
                        // transform maps the unit square to the page.
                        let t = transform.0;
                        let placed = (
                            (t[0] * t[0] + t[1] * t[1]).sqrt(),
                            (t[2] * t[2] + t[3] * t[3]).sqrt(),
                        );
                        if let Some(img_ref) = crate::image::write_image(
                            self.state,
                            img,
                            image_id.0,
                            Some(placed),
                            &input.options.images,
                            input.profiles.cmyk_working,
                            self.diagnostics,
                        ) {
                            let name = crate::image::image_resource_name(self.xobject_counter);
                            self.xobject_counter += 1;
                            self.resources.x_objects.insert(name.clone(), img_ref);
                            // Image XObjects paint the unit square with
                            // the FIRST row at the TOP edge (y=1). Our
                            // transform maps a y-DOWN unit square; pre-
                            // compose a unit flip so rows land upright
                            // under the page CTM.
                            let t = transform.compose(&Transform([1.0, 0.0, 0.0, -1.0, 0.0, 1.0]));
                            content.save_state();
                            content.transform(t.0);
                            content.x_object(Name(name.as_bytes()));
                            content.restore_state();
                        }
                    }
                }
                DisplayCommand::MeshShade {
                    mesh_id,
                    bounds,
                    transform,
                } => {
                    if let Some(mesh) = list.mesh(*mesh_id) {
                        self.emit_mesh(content, mesh, *bounds, transform);
                    }
                }
                DisplayCommand::DropShadow {
                    path_id,
                    transform,
                    shadow,
                }
                | DisplayCommand::PathShadow {
                    path_id,
                    transform,
                    shadow,
                } => {
                    if let Some(path) = list.paths.get(*path_id) {
                        crate::transparency::emit_shadow_stamp(
                            content,
                            self.state,
                            &mut self.resources,
                            path,
                            transform,
                            shadow,
                            input.options.effect_dpi.max(72.0),
                            &mut self.xobject_counter,
                        );
                    }
                }
                DisplayCommand::GradientFeather {
                    path_id,
                    transform,
                    params,
                } => {
                    if let Some(path) = list.paths.get(*path_id) {
                        crate::transparency::emit_gradient_feather(
                            content,
                            self.state,
                            &mut self.resources,
                            &mut self.pending_forms,
                            path,
                            transform,
                            params,
                        );
                    }
                }
                // C-28 opacity mask. The display-list bracket lowers
                // 1:1 onto PDF's native soft-mask machinery, reusing
                // the SAME `PendingFormGroup::LuminosityGray` path the
                // gradient feather already drives (its only producer
                // until now): the ARTWORK range becomes an isolated
                // group Form XObject, the ExtGState's `/SMask` points
                // at it, and the masked range paints under that gs.
                //   BeginSoftMask      → capture artwork → form
                //   BeginMaskedContent → q + gs(/SMask)
                //   EndSoftMask        → Q
                DisplayCommand::BeginSoftMask {
                    mask_type, invert, ..
                } => {
                    let (mid, end) = find_soft_mask_parts(commands, i);
                    // The artwork stream shares the page /Resources by
                    // ref, exactly like the blend-group forms.
                    let mut artwork = Content::new();
                    let mut artwork_stack = StateStack::new();
                    self.form_depth += 1;
                    self.walk(&mut artwork, &mut artwork_stack, i + 1..mid.min(range.end));
                    self.form_depth -= 1;
                    artwork_stack.flush(&mut artwork);
                    let form_ref = self.state.refs.alloc();
                    self.pending_forms.push(PendingForm {
                        form_ref,
                        data: artwork.finish().to_vec(),
                        bbox: self.content_bbox,
                        group: match mask_type {
                            paged_compose::SoftMaskType::Luminosity => {
                                PendingFormGroup::LuminosityGray
                            }
                            paged_compose::SoftMaskType::Alpha => PendingFormGroup::AlphaGroup,
                        },
                    });
                    // `invert` rides PDF's `/TR` transfer function. An
                    // inversion is exactly a Type-2 exponential with
                    // C0 = [1], C1 = [0], N = 1 — i.e. `1 − x` — so no
                    // PostScript calculator function is needed.
                    let tr_ref = if *invert {
                        let r = self.state.refs.alloc();
                        let mut f = self.state.pdf.exponential_function(r);
                        f.domain([0.0, 1.0]);
                        f.range([0.0, 1.0]);
                        f.c0([1.0]);
                        f.c1([0.0]);
                        f.n(1.0);
                        f.finish();
                        Some(r)
                    } else {
                        None
                    };
                    let gs_ref = self.state.refs.alloc();
                    {
                        let mut gs = self.state.pdf.ext_graphics(gs_ref);
                        let mut sm = gs.soft_mask();
                        sm.subtype(match mask_type {
                            paged_compose::SoftMaskType::Luminosity => {
                                pdf_writer::types::MaskType::Luminosity
                            }
                            paged_compose::SoftMaskType::Alpha => {
                                pdf_writer::types::MaskType::Alpha
                            }
                        });
                        sm.group(form_ref);
                        // Outside the form's BBox the mask evaluates to
                        // the backdrop: black ⇒ alpha 0 ⇒ hidden, the
                        // same "unpainted means hidden" default the CPU
                        // rasterizer gets from an α = 0 capture buffer.
                        sm.backdrop([0.0]);
                        if let Some(r) = tr_ref {
                            sm.transfer_function(r);
                        }
                        sm.finish();
                        gs.finish();
                    }
                    let gs_name = format!("GsSm{}", self.resources.ext_g_states.len());
                    self.resources.ext_g_states.insert(gs_name.clone(), gs_ref);
                    content.save_state();
                    content.set_parameters(Name(gs_name.as_bytes()));
                    self.walk(content, stack, mid + 1..end.min(range.end));
                    content.restore_state();
                    i = end; // loop tail advances past EndSoftMask
                }
                // Reached only through a malformed list (a marker
                // without its opening `BeginSoftMask`); tolerated as a
                // no-op, matching the `PopClip` / `EndBlendGroup`
                // policy.
                DisplayCommand::BeginMaskedContent(_) | DisplayCommand::EndSoftMask(_) => {}
                DisplayCommand::OuterGlow {
                    path_id,
                    transform,
                    params,
                } => {
                    if let Some(path) = list.paths.get(*path_id) {
                        let mut ctx = self.effect_ctx(input);
                        crate::effects::emit_outer_glow(content, &mut ctx, path, transform, params);
                    }
                }
                DisplayCommand::InnerShadow {
                    path_id,
                    transform,
                    params,
                } => {
                    if let Some(path) = list.paths.get(*path_id) {
                        let mut ctx = self.effect_ctx(input);
                        crate::effects::emit_inner_shadow(
                            content, &mut ctx, path, transform, params,
                        );
                    }
                }
                DisplayCommand::InnerGlow {
                    path_id,
                    transform,
                    params,
                } => {
                    if let Some(path) = list.paths.get(*path_id) {
                        let mut ctx = self.effect_ctx(input);
                        crate::effects::emit_inner_glow(content, &mut ctx, path, transform, params);
                    }
                }
                DisplayCommand::Satin {
                    path_id,
                    transform,
                    params,
                } => {
                    if let Some(path) = list.paths.get(*path_id) {
                        let mut ctx = self.effect_ctx(input);
                        crate::effects::emit_satin(content, &mut ctx, path, transform, params);
                    }
                }
                DisplayCommand::BevelEmboss {
                    path_id,
                    transform,
                    params,
                } => {
                    if let Some(path) = list.paths.get(*path_id) {
                        let mut ctx = self.effect_ctx(input);
                        crate::effects::emit_bevel_emboss(
                            content, &mut ctx, path, transform, params,
                        );
                    }
                }
                // A feather masks the object's OWN paint rather than
                // adding ink, so it is folded into the fill it belongs
                // to (see `feathered_run`). Reaching one here means the
                // frame had no fill to mask — an image-only frame — and
                // there is nothing to feather.
                DisplayCommand::Feather { .. } | DisplayCommand::DirectionalFeather { .. } => {
                    tracing::debug!("paged-export-pdf: feather with no fill to mask");
                }
                // Opens a feathered run (`feathered_run`); paints nothing.
                DisplayCommand::BeginFeatheredObject { .. } => {}
            }
            i += 1;
        }
    }

    /// Engine ADR 1007 — an ExtGState whose luminosity soft mask is the
    /// form `mask` paints (page space, the CTM at `gs` time) over `bbox`;
    /// outside the form the backdrop is black, so nothing shows there.
    fn alpha_mask_gs(&mut self, mask: Content, bbox: paged_compose::Rect) -> String {
        let form_ref = self.state.refs.alloc();
        let pad = 1.0;
        self.pending_forms.push(PendingForm {
            form_ref,
            data: mask.finish().to_vec(),
            bbox: pdf_writer::Rect::new(
                bbox.x - pad,
                bbox.y - pad,
                bbox.x + bbox.w + pad,
                bbox.y + bbox.h + pad,
            ),
            group: PendingFormGroup::LuminosityGray,
        });
        let gs_ref = self.state.refs.alloc();
        {
            let mut gs = self.state.pdf.ext_graphics(gs_ref);
            let mut sm = gs.soft_mask();
            sm.subtype(pdf_writer::types::MaskType::Luminosity);
            sm.group(form_ref);
            sm.backdrop([0.0]);
            sm.finish();
            gs.finish();
        }
        let name = format!("GsSm{}", self.resources.ext_g_states.len());
        self.resources.ext_g_states.insert(name.clone(), gs_ref);
        name
    }

    /// Engine ADR 1048 — a mesh shading, painted with `sh` in its local
    /// space under the clips in force (the renderer's `PushClip` of the
    /// frame outline); translucent colours under a luminosity soft mask
    /// of the same patches' alpha, set in page space as the ramps' are.
    fn emit_mesh(
        &mut self,
        content: &mut Content,
        mesh: &paged_compose::MeshShading,
        bounds: paged_compose::Rect,
        transform: &Transform,
    ) {
        content.save_state();
        if mesh.is_translucent() {
            if let Some(alpha) = crate::color::write_mesh_shading(
                self.state,
                mesh,
                crate::color::ShadeChannels::Alpha,
            ) {
                let mut mask = Content::new();
                mask.transform(transform.0);
                let name = format!("Sh{}", self.resources.shadings.len());
                self.resources.shadings.insert(name.clone(), alpha);
                mask.shading(Name(name.as_bytes()));
                let corners = [
                    (bounds.x, bounds.y),
                    (bounds.x + bounds.w, bounds.y),
                    (bounds.x, bounds.y + bounds.h),
                    (bounds.x + bounds.w, bounds.y + bounds.h),
                ]
                .map(|(x, y)| transform.apply(x, y));
                let (mut x0, mut y0, mut x1, mut y1) = (f32::MAX, f32::MAX, f32::MIN, f32::MIN);
                for (x, y) in corners {
                    x0 = x0.min(x);
                    y0 = y0.min(y);
                    x1 = x1.max(x);
                    y1 = y1.max(y);
                }
                let gs = self.alpha_mask_gs(
                    mask,
                    paged_compose::Rect {
                        x: x0,
                        y: y0,
                        w: x1 - x0,
                        h: y1 - y0,
                    },
                );
                content.set_parameters(Name(gs.as_bytes()));
            }
        }
        if let Some(sh) =
            crate::color::write_mesh_shading(self.state, mesh, crate::color::ShadeChannels::Color)
        {
            content.transform(transform.0);
            let name = format!("Sh{}", self.resources.shadings.len());
            self.resources.shadings.insert(name.clone(), sh);
            content.shading(Name(name.as_bytes()));
        }
        content.restore_state();
    }

    /// Engine ADR 1041 — the pattern use `id`, drawn by a command whose
    /// transform is `transform`, as a coloured tiling pattern
    /// (`PatternType 1`, `PaintType 1`): its cell is the period, its
    /// content every copy of the items that reaches into it in paint
    /// order (the cell's BBox clips them), its matrix pattern space → the
    /// page's default space. Item colours keep their native space (a CMYK
    /// or spot swatch writes its inks). Returns the resource name.
    fn tiling_pattern(
        &mut self,
        id: paged_compose::PatternId,
        transform: &Transform,
    ) -> Option<String> {
        let list = self.list;
        let p = list.pattern(id)?;
        let tile = &p.tile;
        if !tile.is_drawable() {
            return None;
        }
        // The cell has resources of its own (the colour spaces its items
        // name): sharing the page's dictionary would make the pattern
        // list itself, which Illustrator refuses to open.
        let mut cell_resources = PageResources::default();
        let mut cell = Content::new();
        for &(cx, cy) in &tile.copies {
            for item in &tile.items {
                cell.save_state();
                cell.transform([1.0, 0.0, 0.0, 1.0, cx, cy]);
                if let Some(fill) = &item.fill {
                    crate::color::set_fill_paint(
                        &mut cell,
                        self.state,
                        &mut cell_resources,
                        self.input,
                        &list.spot_inks,
                        fill,
                    );
                    crate::path::emit_path(&mut cell, &item.path);
                    crate::path::fill(&mut cell, &item.path);
                }
                if let Some((paint, stroke)) = &item.stroke {
                    crate::color::set_stroke_paint(
                        &mut cell,
                        self.state,
                        &mut cell_resources,
                        self.input,
                        &list.spot_inks,
                        paint,
                    );
                    crate::path::emit_stroke_params(&mut cell, stroke);
                    crate::path::emit_path(&mut cell, &item.path);
                    cell.stroke();
                }
                cell.restore_state();
            }
        }
        let data = flate(&cell.finish());
        // A pattern maps to its parent stream's default space: the page's
        // (under the page CTM) or, inside a captured group, the form's,
        // which is invoked under the page CTM already.
        let parent = if self.form_depth > 0 {
            Transform::IDENTITY
        } else {
            Transform(self.base_ctm)
        };
        let matrix = parent.compose(transform).compose(&p.to_local).0;
        if !matrix.iter().all(|v| v.is_finite()) {
            return None;
        }
        let pat_ref = self.state.refs.alloc();
        {
            let mut pat = self.state.pdf.tiling_pattern(pat_ref, &data);
            pat.filter(pdf_writer::Filter::FlateDecode);
            pat.paint_type(pdf_writer::types::PaintType::Colored);
            pat.tiling_type(pdf_writer::types::TilingType::ConstantSpacing);
            pat.bbox(pdf_writer::Rect::new(
                0.0,
                0.0,
                tile.period.0,
                tile.period.1,
            ));
            pat.x_step(tile.period.0);
            pat.y_step(tile.period.1);
            pat.matrix(matrix);
            let mut res = pat.resources();
            // The cell's own dictionary names the document's DefaultRGB
            // too: nothing outside the cell reaches into it.
            let default_rgb = self.state.default_rgb;
            if !cell_resources.color_spaces.is_empty() || default_rgb.is_some() {
                let mut d = res.color_spaces();
                for (name, r) in &cell_resources.color_spaces {
                    d.pair(Name(name.as_bytes()), *r);
                }
                if let Some(space) = default_rgb {
                    d.pair(Name(b"DefaultRGB"), space);
                }
            }
        }
        let name = format!("P{}", self.resources.patterns.len());
        self.resources.patterns.insert(name.clone(), pat_ref);
        Some(name)
    }

    fn emit_fill(
        &mut self,
        content: &mut Content,
        path_id: paged_compose::PathId,
        paint: &Paint,
        transform: &Transform,
        blend: Option<paged_compose::BlendMode>,
        overprint: bool,
    ) {
        let list = self.list;
        let Some(path) = list.paths.get(path_id) else {
            return;
        };
        content.save_state();
        if blend.is_some() || (overprint && crate::paint_is_cmyk(paint)) {
            crate::transparency::apply_gs(
                content,
                self.state,
                &mut self.resources,
                blend,
                None,
                overprint,
            );
        }
        // Engine ADR 1007 — a ramp with translucent stops paints under a
        // luminosity soft mask of its alpha. The mask is set before the
        // path's transform, so it lives in page space; its form repeats
        // the transform to lay the alpha shading where the colour one goes.
        if let Some(stops) = gradient_stops(list, paint) {
            if crate::color::stops_translucent(stops) {
                let page_path = transform_path(path, transform);
                let bbox = path_bbox(&page_path);
                let mut mask = Content::new();
                let alpha_sh = match paint {
                    Paint::LinearGradient(id) => list.linear_gradient(*id).map(|g| {
                        mask.transform(transform.0);
                        crate::color::write_linear_shading_of(
                            self.state,
                            self.input,
                            g,
                            path_bbox(path),
                            crate::color::ShadeChannels::Alpha,
                        )
                    }),
                    Paint::RadialGradient(id) => list.radial_gradient(*id).map(|g| {
                        mask.transform(transform.0);
                        crate::color::write_radial_shading_of(
                            self.state,
                            self.input,
                            g,
                            path_bbox(path),
                            crate::color::ShadeChannels::Alpha,
                        )
                    }),
                    Paint::SweepGradient(id) => list.sweep_gradient(*id).map(|g| {
                        let (center, start) = page_sweep(g, transform);
                        crate::color::write_sweep_shading(
                            self.state,
                            &g.stops,
                            center,
                            start,
                            bbox,
                            crate::color::ShadeChannels::Alpha,
                        )
                    }),
                    _ => None,
                };
                if let Some(sh) = alpha_sh {
                    let name = format!("Sh{}", self.resources.shadings.len());
                    self.resources.shadings.insert(name.clone(), sh);
                    mask.shading(Name(name.as_bytes()));
                    let gs = self.alpha_mask_gs(mask, bbox);
                    content.set_parameters(Name(gs.as_bytes()));
                }
            }
        }
        match paint {
            // Engine ADR 1041 — a tiling pattern through `/Pattern`.
            Paint::Pattern(id) => {
                if let Some(name) = self.tiling_pattern(*id, transform) {
                    content.set_fill_color_space(pdf_writer::types::ColorSpaceOperand::Pattern);
                    content.set_fill_pattern(std::iter::empty(), Name(name.as_bytes()));
                    content.transform(transform.0);
                    crate::path::emit_path(content, path);
                    crate::path::fill(content, path);
                }
            }
            Paint::SweepGradient(id) => {
                if let Some(g) = list.sweep_gradient(*id) {
                    // Engine ADR 1007 — the sweep is defined in page
                    // space (its angle is the page's, as the rasterisers
                    // read it), so the path is too.
                    let page_path = transform_path(path, transform);
                    crate::path::emit_path(content, &page_path);
                    crate::path::clip(content, &page_path);
                    content.end_path();
                    let (center, start) = page_sweep(g, transform);
                    let sh_ref = crate::color::write_sweep_shading(
                        self.state,
                        &g.stops,
                        center,
                        start,
                        path_bbox(&page_path),
                        crate::color::ShadeChannels::Color,
                    );
                    let name = format!("Sh{}", self.resources.shadings.len());
                    self.resources.shadings.insert(name.clone(), sh_ref);
                    content.shading(Name(name.as_bytes()));
                }
            }
            Paint::LinearGradient(id) => {
                if let Some(g) = list.linear_gradient(*id) {
                    // Clip to the path, then paint the shading over the
                    // path's bbox in local space.
                    content.transform(transform.0);
                    crate::path::emit_path(content, path);
                    crate::path::clip(content, path);
                    content.end_path();
                    let bbox = path_bbox(path);
                    let sh_ref =
                        crate::color::write_linear_shading(self.state, self.input, g, bbox);
                    let name = format!("Sh{}", self.resources.shadings.len());
                    self.resources.shadings.insert(name.clone(), sh_ref);
                    content.shading(Name(name.as_bytes()));
                }
            }
            Paint::RadialGradient(id) => {
                if let Some(g) = list.radial_gradient(*id) {
                    content.transform(transform.0);
                    crate::path::emit_path(content, path);
                    crate::path::clip(content, path);
                    content.end_path();
                    let bbox = path_bbox(path);
                    let sh_ref =
                        crate::color::write_radial_shading(self.state, self.input, g, bbox);
                    let name = format!("Sh{}", self.resources.shadings.len());
                    self.resources.shadings.insert(name.clone(), sh_ref);
                    content.shading(Name(name.as_bytes()));
                }
            }
            _ => {
                crate::color::set_fill_paint(
                    content,
                    self.state,
                    &mut self.resources,
                    self.input,
                    &list.spot_inks,
                    paint,
                );
                content.transform(transform.0);
                crate::path::emit_path(content, path);
                crate::path::fill(content, path);
            }
        }
        content.restore_state();
    }

    fn emit_stroke(
        &mut self,
        content: &mut Content,
        path_id: paged_compose::PathId,
        paint: &Paint,
        stroke: &paged_compose::Stroke,
        transform: &Transform,
        overprint: bool,
    ) {
        let list = self.list;
        let Some(path) = list.paths.get(path_id) else {
            return;
        };
        content.save_state();
        if overprint && crate::paint_is_cmyk(paint) {
            crate::transparency::apply_gs(
                content,
                self.state,
                &mut self.resources,
                None,
                None,
                true,
            );
        }
        // Stroke widths are document-space pt: transform the PATH
        // points instead of the CTM so `w` stays in pt.
        let transformed = transform_path(path, transform);
        // A gradient stroke: PDF strokes have no shading operator, so
        // the shading becomes a pattern and paints through the
        // `/Pattern` colour space (the annual's page-56 gradient stroke
        // printed solid black before this). The shading spans the
        // stroked path's bbox in document space; the pattern matrix is
        // the page CTM, which maps that space to the page's default
        // space the pattern is defined in.
        let shading = match paint {
            Paint::LinearGradient(id) => list.linear_gradient(*id).map(|g| {
                crate::color::write_linear_shading(
                    self.state,
                    self.input,
                    g,
                    path_bbox(&transformed),
                )
            }),
            Paint::RadialGradient(id) => list.radial_gradient(*id).map(|g| {
                crate::color::write_radial_shading(
                    self.state,
                    self.input,
                    g,
                    path_bbox(&transformed),
                )
            }),
            Paint::SweepGradient(id) => list.sweep_gradient(*id).map(|g| {
                let (center, start) = page_sweep(g, transform);
                crate::color::write_sweep_shading(
                    self.state,
                    &g.stops,
                    center,
                    start,
                    stroke_bbox(&transformed, stroke.width),
                    crate::color::ShadeChannels::Color,
                )
            }),
            _ => None,
        };
        // Engine ADR 1007 — a translucent ramp strokes under a soft mask
        // of its alpha, the same shading in DeviceGray over the stroke's
        // reach (the stroke itself bounds what it paints).
        if shading.is_some() {
            if let Some(stops) = gradient_stops(list, paint) {
                if crate::color::stops_translucent(stops) {
                    let reach = stroke_bbox(&transformed, stroke.width);
                    let alpha = match paint {
                        Paint::LinearGradient(id) => list.linear_gradient(*id).map(|g| {
                            crate::color::write_linear_shading_of(
                                self.state,
                                self.input,
                                g,
                                path_bbox(&transformed),
                                crate::color::ShadeChannels::Alpha,
                            )
                        }),
                        Paint::RadialGradient(id) => list.radial_gradient(*id).map(|g| {
                            crate::color::write_radial_shading_of(
                                self.state,
                                self.input,
                                g,
                                path_bbox(&transformed),
                                crate::color::ShadeChannels::Alpha,
                            )
                        }),
                        Paint::SweepGradient(id) => list.sweep_gradient(*id).map(|g| {
                            let (center, start) = page_sweep(g, transform);
                            crate::color::write_sweep_shading(
                                self.state,
                                &g.stops,
                                center,
                                start,
                                reach,
                                crate::color::ShadeChannels::Alpha,
                            )
                        }),
                        _ => None,
                    };
                    if let Some(sh) = alpha {
                        let name = format!("Sh{}", self.resources.shadings.len());
                        self.resources.shadings.insert(name.clone(), sh);
                        let mut mask = Content::new();
                        mask.shading(Name(name.as_bytes()));
                        let gs = self.alpha_mask_gs(mask, reach);
                        content.set_parameters(Name(gs.as_bytes()));
                    }
                }
            }
        }
        // Engine ADR 1041 — a pattern stroke paints through `/Pattern`.
        let tiling = match paint {
            Paint::Pattern(id) => self.tiling_pattern(*id, transform),
            _ => None,
        };
        match shading {
            _ if tiling.is_some() => {
                let name = tiling.unwrap_or_default();
                content.set_stroke_color_space(pdf_writer::types::ColorSpaceOperand::Pattern);
                content.set_stroke_pattern(std::iter::empty(), Name(name.as_bytes()));
            }
            Some(sh_ref) => {
                let pat_ref = self.state.refs.alloc();
                {
                    let mut pat = self.state.pdf.shading_pattern(pat_ref);
                    pat.shading_ref(sh_ref);
                    pat.matrix(self.base_ctm);
                }
                let name = format!("P{}", self.resources.patterns.len());
                self.resources.patterns.insert(name.clone(), pat_ref);
                content.set_stroke_color_space(pdf_writer::types::ColorSpaceOperand::Pattern);
                content.set_stroke_pattern(std::iter::empty(), Name(name.as_bytes()));
            }
            None => {
                crate::color::set_stroke_paint(
                    content,
                    self.state,
                    &mut self.resources,
                    self.input,
                    &list.spot_inks,
                    paint,
                );
            }
        }
        crate::path::emit_stroke_params(content, stroke);
        crate::path::emit_path(content, &transformed);
        content.stroke();
        content.restore_state();
    }
}

/// The feathered run that opens at `at` (see `Walker::feathered_run`):
/// `(feather index, last index of the run)`, or `None` when the command
/// there opens none. Shared with the PDF/X flattener's classification,
/// which treats a run as one object.
pub(crate) fn feathered_run(
    commands: &[DisplayCommand],
    at: usize,
    range_end: usize,
) -> Option<(usize, usize)> {
    let (fill_path, mut j) = match commands.get(at)? {
        DisplayCommand::FillPath { path_id, .. }
        | DisplayCommand::FillPathBlend { path_id, .. }
        | DisplayCommand::FillPathOverprint { path_id, .. } => (*path_id, at + 1),
        DisplayCommand::BeginFeatheredObject { path_id, .. } => {
            // The object's first feather: after its fill, picture,
            // interior effects, stroke and (on a text frame) text, all
            // of which the run masks. The feathers carry the marker's
            // path, the outline grown to the stroke's outer edge;
            // the interior effects keep the frame's own.
            let first = (at + 1..range_end).find(|&k| match &commands[k] {
                DisplayCommand::Feather { path_id: p, .. }
                | DisplayCommand::DirectionalFeather { path_id: p, .. }
                | DisplayCommand::GradientFeather { path_id: p, .. } => p == path_id,
                _ => false,
            })?;
            if (at + 1..first)
                .any(|k| matches!(commands[k], DisplayCommand::BeginFeatheredObject { .. }))
            {
                return None;
            }
            (*path_id, first)
        }
        _ => return None,
    };
    let mut feather = None;
    let mut end = at;
    while j < range_end {
        let same = |p: &paged_compose::PathId| *p == fill_path;
        match &commands[j] {
            DisplayCommand::Feather { path_id, .. }
            | DisplayCommand::DirectionalFeather { path_id, .. }
                if same(path_id) =>
            {
                feather.get_or_insert(j);
                end = j;
            }
            DisplayCommand::InnerShadow { path_id, .. }
            | DisplayCommand::InnerGlow { path_id, .. }
            | DisplayCommand::BevelEmboss { path_id, .. }
            | DisplayCommand::Satin { path_id, .. }
            | DisplayCommand::GradientFeather { path_id, .. }
                if same(path_id) =>
            {
                end = j;
            }
            _ => break,
        }
        j += 1;
    }
    feather.map(|f| (f, end))
}

/// Clip path emission: transformed point-by-point into the CURRENT
/// CTM (no q/Q — the clip must survive), then `W n`.
pub(crate) fn emit_transformed_clip(
    content: &mut Content,
    path: &paged_compose::PathData,
    transform: &Transform,
) {
    let transformed = transform_path(path, transform);
    crate::path::emit_path(content, &transformed);
    crate::path::clip(content, &transformed);
    content.end_path();
}

pub(crate) fn transform_path(
    path: &paged_compose::PathData,
    t: &Transform,
) -> paged_compose::PathData {
    use paged_compose::PathSegment as S;
    let m = t.0;
    let map =
        |x: f32, y: f32| -> (f32, f32) { (m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]) };
    paged_compose::PathData::new(
        path.segments
            .iter()
            .map(|seg| match *seg {
                S::MoveTo { x, y } => {
                    let (x, y) = map(x, y);
                    S::MoveTo { x, y }
                }
                S::LineTo { x, y } => {
                    let (x, y) = map(x, y);
                    S::LineTo { x, y }
                }
                S::QuadTo { cx, cy, x, y } => {
                    let (cx, cy) = map(cx, cy);
                    let (x, y) = map(x, y);
                    S::QuadTo { cx, cy, x, y }
                }
                S::CubicTo {
                    cx1,
                    cy1,
                    cx2,
                    cy2,
                    x,
                    y,
                } => {
                    let (cx1, cy1) = map(cx1, cy1);
                    let (cx2, cy2) = map(cx2, cy2);
                    let (x, y) = map(x, y);
                    S::CubicTo {
                        cx1,
                        cy1,
                        cx2,
                        cy2,
                        x,
                        y,
                    }
                }
                S::Close => S::Close,
            })
            .collect(),
    )
    .with_fill_rule(path.fill_rule)
}

/// Engine ADR 1007 — a gradient paint's stops, `None` for a solid one.
fn gradient_stops<'a>(
    list: &'a paged_compose::DisplayList,
    paint: &Paint,
) -> Option<&'a [paged_compose::GradientStop]> {
    match paint {
        Paint::LinearGradient(id) => list.linear_gradient(*id).map(|g| g.stops.as_slice()),
        Paint::RadialGradient(id) => list.radial_gradient(*id).map(|g| g.stops.as_slice()),
        Paint::SweepGradient(id) => list.sweep_gradient(*id).map(|g| g.stops.as_slice()),
        _ => None,
    }
}

/// Engine ADR 1007 — a sweep gradient's centre and start angle in page
/// space: the centre through the transform, the angle turned by the
/// transform's rotation (`paged_gpu::vello_map::sweep_rotation`).
fn page_sweep(g: &paged_compose::SweepGradient, t: &Transform) -> ((f32, f32), f32) {
    let [a, b, ..] = t.0;
    let turn = if a.hypot(b) < 1e-9 { 0.0 } else { b.atan2(a) };
    (t.apply(g.center.0, g.center.1), g.start_angle + turn)
}

/// A path's bbox grown by half a stroke width (and a miter's reach).
fn stroke_bbox(path: &paged_compose::PathData, width: f32) -> paged_compose::Rect {
    let b = path_bbox(path);
    let g = width.max(0.0) * 2.0 + 1.0;
    paged_compose::Rect {
        x: b.x - g,
        y: b.y - g,
        w: b.w + 2.0 * g,
        h: b.h + 2.0 * g,
    }
}

pub(crate) fn path_bbox(path: &paged_compose::PathData) -> paged_compose::Rect {
    use paged_compose::PathSegment as S;
    let mut min = (f32::MAX, f32::MAX);
    let mut max = (f32::MIN, f32::MIN);
    let mut consider = |x: f32, y: f32| {
        min.0 = min.0.min(x);
        min.1 = min.1.min(y);
        max.0 = max.0.max(x);
        max.1 = max.1.max(y);
    };
    for seg in &path.segments {
        match *seg {
            S::MoveTo { x, y } | S::LineTo { x, y } => consider(x, y),
            S::QuadTo { cx, cy, x, y } => {
                consider(cx, cy);
                consider(x, y);
            }
            S::CubicTo {
                cx1,
                cy1,
                cx2,
                cy2,
                x,
                y,
            } => {
                consider(cx1, cy1);
                consider(cx2, cy2);
                consider(x, y);
            }
            S::Close => {}
        }
    }
    if min.0 > max.0 {
        return paged_compose::Rect {
            x: 0.0,
            y: 0.0,
            w: 1.0,
            h: 1.0,
        };
    }
    paged_compose::Rect {
        x: min.0,
        y: min.1,
        w: (max.0 - min.0).max(1e-3),
        h: (max.1 - min.1).max(1e-3),
    }
}

fn paint_key(p: &Paint) -> u64 {
    // Cheap grouping key for consecutive text runs.
    match p {
        Paint::Solid(c) => {
            let r = (c.r * 1000.0) as u64;
            let g = (c.g * 1000.0) as u64;
            let b = (c.b * 1000.0) as u64;
            let a = (c.a * 1000.0) as u64;
            1 << 60 | r << 40 | g << 24 | b << 8 | a & 0xFF
        }
        Paint::Cmyk {
            c, m, y, k, spot, ..
        } => {
            let cc = (*c * 255.0) as u64;
            let mm = (*m * 255.0) as u64;
            let yy = (*y * 255.0) as u64;
            let kk = (*k * 255.0) as u64;
            let s = spot.map(|s| s.0 as u64 + 1).unwrap_or(0);
            2 << 60 | cc << 44 | mm << 32 | yy << 20 | kk << 8 | s & 0xFF
        }
        Paint::LinearGradient(id) => 3 << 60 | id.0 as u64,
        Paint::RadialGradient(id) => 4 << 60 | id.0 as u64,
        Paint::SweepGradient(id) => 5 << 60 | id.0 as u64,
        Paint::Pattern(id) => 6 << 60 | id.0 as u64,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use paged_compose::{BlendMode, PathData, PathSegment, Rect};

    fn ident() -> Transform {
        Transform([1.0, 0.0, 0.0, 1.0, 0.0, 0.0])
    }

    /// Structurally inert filler — neither bracket walker counts it.
    fn filler() -> DisplayCommand {
        DisplayCommand::PopClip(ident())
    }

    fn blend_group() -> DisplayCommand {
        DisplayCommand::BeginBlendGroup {
            bounds: Rect {
                x: 0.0,
                y: 0.0,
                w: 10.0,
                h: 10.0,
            },
            blend_mode: BlendMode::Multiply,
            opacity: 0.5,
            isolated: false,
            knockout: false,
            transform: ident(),
        }
    }

    fn layer() -> DisplayCommand {
        DisplayCommand::PushLayer {
            bounds: Rect {
                x: 0.0,
                y: 0.0,
                w: 10.0,
                h: 10.0,
            },
            effect: paged_compose::LayerEffect::None,
            blend_mode: BlendMode::Normal,
            opacity: 1.0,
            transform: ident(),
        }
    }

    #[test]
    fn find_group_end_matches_nested_same_kind_brackets() {
        // [BBG, BBG, EBG, filler, EBG] — the outer group closes at 4.
        let cmds = vec![
            blend_group(),
            blend_group(),
            DisplayCommand::EndBlendGroup(ident()),
            filler(),
            DisplayCommand::EndBlendGroup(ident()),
        ];
        assert_eq!(find_group_end(&cmds, 0), 4);
        assert_eq!(find_group_end(&cmds, 1), 2);
    }

    #[test]
    fn find_group_end_counts_layer_and_blend_brackets_independently() {
        // A PushLayer/PopLayer pair inside a blend group must not
        // close the blend group early (and vice versa).
        let cmds = vec![
            blend_group(),
            layer(),
            DisplayCommand::PopLayer(ident()),
            DisplayCommand::EndBlendGroup(ident()),
        ];
        assert_eq!(find_group_end(&cmds, 0), 3);
        assert_eq!(find_group_end(&cmds, 1), 2);
    }

    #[test]
    fn find_group_end_unbalanced_runs_to_list_end() {
        let cmds = vec![blend_group(), filler()];
        assert_eq!(find_group_end(&cmds, 0), 2);
    }

    #[test]
    fn find_soft_mask_parts_splits_artwork_and_masked_content() {
        // [BSM, art, BMC, masked, ESM] → artwork 1..2, masked 3..4.
        let cmds = vec![
            DisplayCommand::BeginSoftMask {
                mask_type: paged_compose::SoftMaskType::Luminosity,
                invert: false,
                transform: ident(),
            },
            filler(),
            DisplayCommand::BeginMaskedContent(ident()),
            filler(),
            DisplayCommand::EndSoftMask(ident()),
        ];
        assert_eq!(find_soft_mask_parts(&cmds, 0), (2, 4));
    }

    #[test]
    fn find_soft_mask_parts_skips_nested_bracket_inside_artwork() {
        // The outer bracket's artwork contains a WHOLE nested
        // soft-mask bracket; the outer mid must be the outer
        // BeginMaskedContent (4), not the nested one (2).
        let bsm = || DisplayCommand::BeginSoftMask {
            mask_type: paged_compose::SoftMaskType::Alpha,
            invert: false,
            transform: ident(),
        };
        let cmds = vec![
            bsm(),
            bsm(),
            DisplayCommand::BeginMaskedContent(ident()),
            DisplayCommand::EndSoftMask(ident()),
            DisplayCommand::BeginMaskedContent(ident()),
            DisplayCommand::EndSoftMask(ident()),
        ];
        assert_eq!(find_soft_mask_parts(&cmds, 0), (4, 5));
    }

    #[test]
    fn find_soft_mask_parts_degrades_safely_when_unbalanced() {
        let bsm = || DisplayCommand::BeginSoftMask {
            mask_type: paged_compose::SoftMaskType::Luminosity,
            invert: false,
            transform: ident(),
        };
        // Missing BeginMaskedContent: masked range collapses empty
        // (nothing paints — the mask never closed).
        let cmds = vec![bsm(), filler(), DisplayCommand::EndSoftMask(ident())];
        assert_eq!(find_soft_mask_parts(&cmds, 0), (2, 2));
        // Missing EndSoftMask: masked content runs to the list end.
        let cmds = vec![
            bsm(),
            filler(),
            DisplayCommand::BeginMaskedContent(ident()),
            filler(),
        ];
        assert_eq!(find_soft_mask_parts(&cmds, 0), (2, 4));
    }

    #[test]
    fn transform_path_maps_every_segment_kind_pointwise() {
        let path = PathData::new(vec![
            PathSegment::MoveTo { x: 1.0, y: 1.0 },
            PathSegment::LineTo { x: 2.0, y: 0.0 },
            PathSegment::QuadTo {
                cx: 3.0,
                cy: 4.0,
                x: 5.0,
                y: 6.0,
            },
            PathSegment::CubicTo {
                cx1: 1.0,
                cy1: 2.0,
                cx2: 3.0,
                cy2: 4.0,
                x: 5.0,
                y: 6.0,
            },
            PathSegment::Close,
        ]);
        // Scale 2 + translate (10, 20).
        let t = Transform([2.0, 0.0, 0.0, 2.0, 10.0, 20.0]);
        let out = transform_path(&path, &t);
        assert_eq!(out.segments.len(), 5);
        assert_eq!(out.segments[0], PathSegment::MoveTo { x: 12.0, y: 22.0 });
        assert_eq!(out.segments[1], PathSegment::LineTo { x: 14.0, y: 20.0 });
        assert_eq!(
            out.segments[2],
            PathSegment::QuadTo {
                cx: 16.0,
                cy: 28.0,
                x: 20.0,
                y: 32.0,
            }
        );
        assert_eq!(
            out.segments[3],
            PathSegment::CubicTo {
                cx1: 12.0,
                cy1: 24.0,
                cx2: 16.0,
                cy2: 28.0,
                x: 20.0,
                y: 32.0,
            }
        );
        assert_eq!(out.segments[4], PathSegment::Close);
    }

    #[test]
    fn path_bbox_covers_control_points_and_handles_degenerates() {
        // Control points count toward the (conservative) bbox — a
        // shading painted over it must cover the whole clip region.
        let path = PathData::new(vec![
            PathSegment::MoveTo { x: 10.0, y: 10.0 },
            PathSegment::LineTo { x: 30.0, y: 10.0 },
            PathSegment::QuadTo {
                cx: 50.0,
                cy: 40.0,
                x: 30.0,
                y: 20.0,
            },
        ]);
        let b = path_bbox(&path);
        assert_eq!((b.x, b.y), (10.0, 10.0));
        assert_eq!((b.w, b.h), (40.0, 30.0));

        // Empty path → the documented 1×1 fallback at the origin.
        let empty = path_bbox(&PathData::new(vec![]));
        assert_eq!((empty.x, empty.y, empty.w, empty.h), (0.0, 0.0, 1.0, 1.0));

        // A single point degenerates to the minimum non-zero extent
        // (zero-area rects break shading BBoxes downstream).
        let point = path_bbox(&PathData::new(vec![PathSegment::MoveTo { x: 5.0, y: 5.0 }]));
        assert!(point.w > 0.0 && point.h > 0.0);
    }

    #[test]
    fn paint_key_groups_equal_paints_and_separates_unequal_ones() {
        use paged_compose::{Color, GradientId, SpotInkId};
        let red = Paint::Solid(Color {
            r: 1.0,
            g: 0.0,
            b: 0.0,
            a: 1.0,
        });
        let red2 = Paint::Solid(Color {
            r: 1.0,
            g: 0.0,
            b: 0.0,
            a: 1.0,
        });
        let blue = Paint::Solid(Color {
            r: 0.0,
            g: 0.0,
            b: 1.0,
            a: 1.0,
        });
        assert_eq!(paint_key(&red), paint_key(&red2));
        assert_ne!(paint_key(&red), paint_key(&blue));

        let cmyk = |spot: Option<SpotInkId>| Paint::Cmyk {
            c: 0.1,
            m: 0.2,
            y: 0.3,
            k: 0.4,
            rgb: Color {
                r: 0.5,
                g: 0.5,
                b: 0.5,
                a: 1.0,
            },
            spot,
        };
        // A spot ink must not group with its process-alternate twin —
        // they hit different colour spaces in the output.
        assert_ne!(paint_key(&cmyk(None)), paint_key(&cmyk(Some(SpotInkId(0)))));
        assert_eq!(paint_key(&cmyk(None)), paint_key(&cmyk(None)));

        // Variants never collide with each other.
        let lin = Paint::LinearGradient(GradientId(1));
        let rad = Paint::RadialGradient(GradientId(1));
        assert_ne!(paint_key(&lin), paint_key(&rad));
        assert_ne!(paint_key(&lin), paint_key(&red));
        assert_ne!(paint_key(&cmyk(None)), paint_key(&red));
    }
}

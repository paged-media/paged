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

//! Document-level writer state: deterministic ref allocation, the
//! page tree, interned resource pools (ExtGStates, colour spaces,
//! fonts, images, shadings, XObjects), and the finish path
//! (catalog, Info, OutputIntent, XMP).

use std::collections::BTreeMap;

use pdf_writer::{Finish, Name, Pdf, Rect, Ref};

use crate::text::FontPool;
use crate::{ExportDiagnostic, ExportError, ExportInput, PdfStandard};

/// Deterministic ref allocator — ids handed out strictly in
/// call order so the same input yields the same xref layout.
pub struct RefAllocator {
    next: i32,
}

impl Default for RefAllocator {
    fn default() -> Self {
        Self::new()
    }
}

impl RefAllocator {
    pub fn new() -> Self {
        Self { next: 1 }
    }
    pub fn alloc(&mut self) -> Ref {
        let r = Ref::new(self.next);
        self.next += 1;
        r
    }
}

/// One finished page's bookkeeping.
pub struct FinishedPage {
    pub page_ref: Ref,
    pub content_ref: Ref,
    pub media_box: Rect,
    pub trim_box: Rect,
    pub bleed_box: Rect,
    /// Resource names used on this page, mapped to object refs.
    pub resources: PageResources,
    /// The page's ONE indirect /Resources dictionary — shared by the
    /// page content stream and every transparency-group form
    /// captured from it (allocated before the walk, written at
    /// finish when the resource set is complete).
    pub resources_ref: Ref,
    /// W1.4 — Link annotations harvested from the display list's
    /// `LinkRegionTable`. Each is already in y-up media coords; the
    /// finish pass allocates one annotation object per entry and lists
    /// them in the page's `/Annots`. Empty when the build didn't
    /// collect link regions (the common case).
    pub link_annots: Vec<LinkAnnot>,
    /// ADR 182 — the page's marked content by MCID: the paragraph each
    /// marked text object belongs to, or the figure. Empty unless the
    /// export is tagged.
    pub mcids: Vec<Mark>,
    /// Engine ADR 1094 — the page's `/UserUnit` (1.0 for a page within
    /// PDF's 14,400-unit limit). The boxes above are already in it.
    pub user_unit: f32,
    /// Engine ADR 1376 — the page keeps transparency live: it is written
    /// as a transparency group in the blending space.
    pub transparent: bool,
}

/// What a piece of a page's marked content is part of.
pub enum Mark {
    Text(paged_compose::StructKey),
    /// Engine ADR 1532 — an item with an alternative text.
    Figure(paged_compose::Figure),
}

/// W1.4 — one resolved Link annotation, in PDF y-up media coords.
pub struct LinkAnnot {
    /// `[x0 y0 x1 y1]` annotation rect (media coords, y-up).
    pub rect: Rect,
    pub target: LinkAnnotTarget,
}

/// Where a [`LinkAnnot`] points.
pub enum LinkAnnotTarget {
    /// External URI — written as an `/Action /URI`.
    Uri(String),
    /// In-document page (flat 0-based body-page index) — written as a
    /// `/Action /GoTo` with a `/Fit` destination on that page.
    Page(u32),
}

/// A transparency-group / soft-mask Form XObject captured during the
/// page walk, written after the walk completes (it references the
/// page's shared /Resources by ref).
pub struct PendingForm {
    pub form_ref: Ref,
    pub data: Vec<u8>,
    pub bbox: Rect,
    pub group: PendingFormGroup,
}

pub enum PendingFormGroup {
    /// Non-isolated transparency group, blending colour space
    /// inherited from the parent (the blend/opacity groups).
    TransparencyInherit,
    /// R-10 — a transparency group with IDML's `IsolateBlending` /
    /// `KnockoutGroup`: `/I true` and / or `/K true` on the group
    /// dictionary, blending colour space inherited.
    TransparencyFlags { isolated: bool, knockout: bool },
    /// Isolated DeviceGray group (luminosity soft masks).
    LuminosityGray,
    /// C-28 — isolated transparency group whose ALPHA channel drives
    /// an `/S /Alpha` soft mask. No `/CS` is written: for an alpha
    /// mask the group's colour is irrelevant by definition, and PDF
    /// 32000-1 §11.6.5.2 only requires the blending colour space for
    /// luminosity masks.
    AlphaGroup,
}

/// Per-page resource dictionaries (name → object ref). Names are
/// allocated per page ("Gs0", "Cs0", "F0", "Im0", "Sh0", "Xo0")
/// in first-use order — deterministic.
#[derive(Default)]
pub struct PageResources {
    pub ext_g_states: BTreeMap<String, Ref>,
    pub color_spaces: BTreeMap<String, Ref>,
    pub fonts: BTreeMap<String, Ref>,
    pub x_objects: BTreeMap<String, Ref>,
    pub shadings: BTreeMap<String, Ref>,
    /// Shading patterns — a gradient used as a STROKE colour (PDF has
    /// no shading stroke operator; the gradient rides the `/Pattern`
    /// colour space instead).
    pub patterns: BTreeMap<String, Ref>,
}

/// Whole-document writer state, alive across the session.
pub struct DocState {
    pub pdf: Pdf,
    pub refs: RefAllocator,
    pub catalog_ref: Ref,
    pub page_tree_ref: Ref,
    pub pages: Vec<FinishedPage>,
    /// Interned ICC profile streams (key = which profile).
    pub icc_refs: BTreeMap<&'static str, Ref>,
    /// Engine ADR 1377 — every ICC profile stream written, by its bytes'
    /// length and digest: a profile is embedded once however many colour
    /// spaces, pictures and the output intent name it.
    pub icc_streams: BTreeMap<(usize, u64), Ref>,
    /// Interned ExtGState dicts keyed by their canonical encoding.
    pub gs_pool: BTreeMap<String, Ref>,
    /// The pictures written, so one placed again is named again.
    pub(crate) images: crate::picture::ImagePool,
    /// Interned Separation colour spaces keyed by colorant name.
    pub separation_pool: BTreeMap<String, Ref>,
    /// The font subset pool (glyph usage accumulated across pages,
    /// written at finish).
    pub fonts: FontPool,
    /// Engine ADR 1039 — one form XObject per symbol definition (by
    /// `SymbolForm::key`), shared by every instance on every page.
    pub symbol_forms: BTreeMap<u64, Ref>,
    /// The resource dictionaries of those forms, written at finish like
    /// the pages' (fonts are complete only then).
    pub symbol_resources: Vec<(Ref, PageResources)>,
    /// The `/DefaultRGB` colour space every resource dictionary names
    /// (an ICCBased sRGB), or `None` when the file needs none. PDF/X-4
    /// allows DeviceRGB only when the output intent is an RGB one; under
    /// a CMYK or grey intent, RGB content (images, gradients, rasterised
    /// effects, untagged RGB fills) is defined through this space instead.
    pub default_rgb: Option<Ref>,
    /// Engine ADR 1335 — PDF/X-1a: the conversion every RGB and Lab colour
    /// takes to the output intent's CMYK. `None` for the other standards,
    /// which keep colours in their own spaces.
    pub device_cmyk: Option<std::sync::Arc<crate::color::DeviceCmyk>>,
    /// Engine ADR 1376 — the space a flattened page composites in: the
    /// output intent's CMYK under PDF/X-1a, and under X-3 when the intent
    /// is a CMYK profile and the document blends in CMYK (an X-3 page keeps
    /// its RGB colours where nothing transparent touches them, as X-4
    /// does); `None` (sRGB) otherwise.
    pub blend_cmyk: Option<std::sync::Arc<crate::color::DeviceCmyk>>,
    /// The standard the file is written to.
    pub standard: PdfStandard,
    /// The `%PDF-` header's version (engine ADR 1355).
    pub header_version: (u8, u8),
    /// Engine ADR 1377 — which colour spaces carry their ICC profile
    /// ([`crate::ExportOptions::icc_profiles`]).
    pub icc_profiles: crate::IccProfiles,
    /// Engine ADR 1377 — every colour is written as sRGB
    /// ([`crate::ColorDestination::Srgb`] under
    /// [`crate::ExportColorPolicy::ConvertToDestination`]).
    pub srgb_destination: bool,
    /// The content being written is an opacity mask's artwork: its colours
    /// are the mask's values, so they are written as they show, not as inks.
    pub mask_artwork: bool,
    /// Engine ADR 1377 — the JPEG quality of effect rasters, `None` for
    /// lossless ([`crate::ExportOptions::effect_jpeg_quality`]).
    pub effect_jpeg_quality: Option<u8>,
}

/// Engine ADR 1377 — whether every colour is written as sRGB: the sRGB
/// destination under the converting policy, for a standard that allows
/// RGB (PDF/X-1a converts to its CMYK whatever it is told).
fn srgb_destination(input: &ExportInput<'_>) -> bool {
    input.options.color_policy == crate::ExportColorPolicy::ConvertToDestination
        && input.options.destination == crate::ColorDestination::Srgb
        && !input.options.standard.device_colour_only()
}

/// A transparent page's blending colour space ([`DocState::blending_cs`]).
#[derive(Clone, Copy)]
enum CompositingCs {
    Icc(Ref),
    DeviceCmyk,
    DeviceRgb,
}

/// Whether an export to `input` must define `/DefaultRGB`: PDF/X-4 or
/// X-3 with an output intent that is not an RGB profile. (PDF/X-1a has no
/// RGB at all: it converts it.)
fn needs_default_rgb(input: &ExportInput<'_>) -> bool {
    matches!(
        input.options.standard,
        PdfStandard::PdfX4 | PdfStandard::PdfX3
    ) && input
        .profiles
        .output_intent
        .is_some_and(|icc| crate::image::icc_channels(icc) != Some(3))
}

impl DocState {
    pub fn new(input: &ExportInput<'_>) -> Self {
        let mut refs = RefAllocator::new();
        let catalog_ref = refs.alloc();
        let page_tree_ref = refs.alloc();
        let pdf = Pdf::new();
        let device_cmyk = input
            .options
            .standard
            .device_colour_only()
            .then(|| std::sync::Arc::new(crate::color::DeviceCmyk::new(input)));
        let blend_cmyk = match input.options.standard {
            PdfStandard::PdfX1a => device_cmyk.clone(),
            // X-3 in the document's blending space: CMYK (the default)
            // under a CMYK intent.
            PdfStandard::PdfX3
                if input.options.blending_space == paged_model::CompositingSpace::Cmyk
                    && input
                        .profiles
                        .output_intent
                        .is_some_and(|icc| crate::image::icc_channels(icc) == Some(4)) =>
            {
                Some(std::sync::Arc::new(crate::color::DeviceCmyk::new(input)))
            }
            _ => None,
        };
        let mut state = Self {
            pdf,
            refs,
            catalog_ref,
            page_tree_ref,
            pages: Vec::new(),
            icc_refs: BTreeMap::new(),
            icc_streams: BTreeMap::new(),
            gs_pool: BTreeMap::new(),
            images: crate::picture::ImagePool::default(),
            separation_pool: BTreeMap::new(),
            fonts: FontPool::default(),
            symbol_forms: BTreeMap::new(),
            symbol_resources: Vec::new(),
            default_rgb: None,
            device_cmyk,
            blend_cmyk,
            standard: input.options.standard,
            header_version: input.options.header_version(),
            icc_profiles: input.options.icc_profiles,
            srgb_destination: srgb_destination(input),
            mask_artwork: false,
            effect_jpeg_quality: input.options.effect_jpeg_quality.map(|q| q.clamp(1, 100)),
        };
        if needs_default_rgb(input) {
            // The caller's sRGB profile when it gave one (RGB fills are
            // then tagged with the same object), else the engine's own.
            let own;
            let bytes: &[u8] = match input.profiles.srgb {
                Some(bytes) => bytes,
                None => {
                    own = paged_raster::srgb_icc();
                    &own
                }
            };
            let array_ref = state.icc_space(bytes, 3);
            if input.profiles.srgb.is_some() {
                state.icc_refs.insert("srgb", array_ref);
            }
            state.default_rgb = Some(array_ref);
        }
        state
    }

    /// Engine ADR 1376 — the colour space a transparent page blends in:
    /// the document's blending space, in the space its colours of that
    /// model are written in (the ICC one the file tags them with, else the
    /// device space). The sRGB destination blends in RGB.
    fn blending_cs(&mut self, input: &ExportInput<'_>) -> CompositingCs {
        let rgb = self.srgb_destination
            || input.options.blending_space == paged_model::CompositingSpace::Rgb;
        if rgb {
            return match self.icc_refs.get("srgb") {
                Some(r) if self.icc_profiles.rgb() => CompositingCs::Icc(*r),
                _ => CompositingCs::DeviceRgb,
            };
        }
        match self.icc_refs.get("cmyk") {
            Some(r) if self.icc_profiles.cmyk_fills() && !self.standard.device_colour_only() => {
                CompositingCs::Icc(*r)
            }
            _ => CompositingCs::DeviceCmyk,
        }
    }

    /// Engine ADR 1377 — the stream of the ICC profile `bytes` with `n`
    /// components, written the first time it is asked for.
    pub fn icc_stream(&mut self, bytes: &[u8], n: i32) -> Ref {
        use std::hash::{Hash, Hasher};
        let mut h = std::collections::hash_map::DefaultHasher::new();
        bytes.hash(&mut h);
        let key = (bytes.len(), Hasher::finish(&h));
        if let Some(r) = self.icc_streams.get(&key) {
            return *r;
        }
        let r = self.refs.alloc();
        let mut s = self.pdf.icc_profile(r, bytes);
        s.n(n);
        s.finish();
        self.icc_streams.insert(key, r);
        r
    }

    /// A new `[/ICCBased stream]` colour space over [`Self::icc_stream`].
    pub fn icc_space(&mut self, bytes: &[u8], n: i32) -> Ref {
        let stream = self.icc_stream(bytes, n);
        let array_ref = self.refs.alloc();
        let mut arr = self.pdf.indirect(array_ref).array();
        arr.item(Name(b"ICCBased"));
        arr.item(stream);
        arr.finish();
        array_ref
    }

    /// Write the trailing document-level objects and serialise.
    pub fn finish(
        mut self,
        input: &ExportInput<'_>,
        diagnostics: &mut Vec<ExportDiagnostic>,
    ) -> Result<Vec<u8>, ExportError> {
        // Fonts: subset + embed everything the pages used.
        let font_refs = crate::text::write_fonts(
            &mut self.pdf,
            &mut self.refs,
            &mut self.fonts,
            input,
            diagnostics,
        )?;
        // Patch font resource refs now that subsets exist.
        for page in &mut self.pages {
            for (name, slot) in page.resources.fonts.iter_mut() {
                if let Some(real) = font_refs.get(name) {
                    *slot = *real;
                }
            }
        }

        // Page objects.
        let kids: Vec<Ref> = self.pages.iter().map(|p| p.page_ref).collect();
        {
            let mut tree = self.pdf.pages(self.page_tree_ref);
            tree.kids(kids.iter().copied());
            tree.count(self.pages.len() as i32);
        }

        // Every PDF/X level: no annotation over the page and no action, so
        // links and comments are left out, and said so (engine ADR 1335;
        // ISO 15930-7 for X-4). The PDF 1.3 levels have no marked
        // structure either.
        let standard = input.options.standard;
        let flat = standard.forbids_transparency();
        let annotated = !standard.is_pdfx();
        if !annotated {
            let links: usize = self.pages.iter().map(|p| p.link_annots.len()).sum();
            for page in &mut self.pages {
                page.link_annots.clear();
            }
            for (what, count) in [
                ("links", links),
                ("comments", input.options.comments.len()),
                (
                    "a tagged structure",
                    usize::from(input.options.tagged && flat),
                ),
            ] {
                if count > 0 {
                    diagnostics.push(ExportDiagnostic::OmittedByStandard {
                        what,
                        standard: standard.title(),
                        count,
                    });
                }
            }
        }

        // W1.4 — Link annotations. Allocate one annotation object per
        // harvested region first (so we can list their refs in each
        // page's `/Annots`), then write the annotation dicts. GoTo
        // targets resolve to the target page object's `page_ref`, which
        // every page already owns. `page_ref` lookup is by flat index
        // (kids[i]); an out-of-range index drops the annotation rather
        // than emit a dangling /GoTo.
        let mut annots_per_page: Vec<Vec<Ref>> = Vec::with_capacity(self.pages.len());
        for page in &self.pages {
            let mut refs = Vec::with_capacity(page.link_annots.len());
            for _ in &page.link_annots {
                refs.push(self.refs.alloc());
            }
            annots_per_page.push(refs);
        }
        for (page_idx, page) in self.pages.iter().enumerate() {
            for (annot_idx, annot) in page.link_annots.iter().enumerate() {
                let annot_ref = annots_per_page[page_idx][annot_idx];
                let mut a = self.pdf.annotation(annot_ref);
                a.subtype(pdf_writer::types::AnnotationType::Link);
                a.rect(annot.rect);
                // No visible border (InDesign exports invisible link
                // hotspots) — a zero-width border array.
                a.insert(Name(b"Border")).array().items([0i32, 0, 0]);
                match &annot.target {
                    LinkAnnotTarget::Uri(url) => {
                        let mut action = a.action();
                        action.action_type(pdf_writer::types::ActionType::Uri);
                        action.uri(pdf_writer::Str(url.as_bytes()));
                    }
                    LinkAnnotTarget::Page(target_idx) => {
                        if let Some(target_page) = self.pages.get(*target_idx as usize) {
                            let target_ref = target_page.page_ref;
                            let mut action = a.action();
                            action.action_type(pdf_writer::types::ActionType::GoTo);
                            action.destination().page(target_ref).fit();
                        }
                    }
                }
            }
        }

        // Engine ADR 1055 — the review comments, as Text annotations, on
        // the pages they stand on (a comment on a page that is not
        // exported is left out).
        let first_page = input.options.page_range.map_or(0, |(from, _)| from);
        if annotated {
            crate::comments::write_comments(
                &mut self.pdf,
                &mut self.refs,
                &input.options.comments,
                &self.pages,
                first_page,
                &mut annots_per_page,
            );
        }

        // ADR 182 — the logical structure, before the page dicts that
        // point into it (`/StructParents`).
        let structure = if input.options.tagged && !flat {
            Some(write_structure(
                &mut self.pdf,
                &mut self.refs,
                &self.pages,
                input,
            ))
        } else {
            None
        };

        for (at, res) in &self.symbol_resources {
            write_resources(&mut self.pdf, *at, res, self.default_rgb);
        }
        let blending_cs = self.blending_cs(input);
        for (page_idx, page) in self.pages.iter().enumerate() {
            // The shared indirect /Resources dict (page + its forms).
            write_resources(
                &mut self.pdf,
                page.resources_ref,
                &page.resources,
                self.default_rgb,
            );
            let mut p = self.pdf.page(page.page_ref);
            p.parent(self.page_tree_ref);
            p.media_box(page.media_box);
            p.trim_box(page.trim_box);
            p.bleed_box(page.bleed_box);
            p.crop_box(page.media_box);
            if page.user_unit != 1.0 {
                p.user_unit(page.user_unit);
            }
            p.contents(page.content_ref);
            p.pair(Name(b"Resources"), page.resources_ref);
            if page.transparent {
                let mut g = p.group();
                g.transparency();
                match blending_cs {
                    CompositingCs::Icc(r) => {
                        g.pair(Name(b"CS"), r);
                    }
                    CompositingCs::DeviceCmyk => {
                        g.pair(Name(b"CS"), Name(b"DeviceCMYK"));
                    }
                    CompositingCs::DeviceRgb => {
                        g.pair(Name(b"CS"), Name(b"DeviceRGB"));
                    }
                }
                g.finish();
            }
            if structure.is_some() {
                p.struct_parents(page_idx as i32);
            }
            // W1.4 — list this page's Link annotation objects.
            let annot_refs = &annots_per_page[page_idx];
            if !annot_refs.is_empty() {
                p.annotations(annot_refs.iter().copied());
            }
        }

        // The OutputIntent: what a PDF/X level requires. Engine ADR 1377 —
        // only there: a plain PDF names none (its colours carry their own
        // spaces), as InDesign's do; the profile it was given is the
        // destination of its colour conversion only.
        let output_intent_ref = match input.profiles.output_intent {
            Some(bytes) if standard.is_pdfx() => {
                // /N is the profile's own channel count (its header's
                // data colour space): an RGB or grey output intent is not
                // a four-channel stream. A profile whose header names no
                // known space is written as CMYK, the print default. The
                // stream is shared with any colour space of the same
                // profile.
                let profile_ref =
                    self.icc_stream(bytes, crate::image::icc_channels(bytes).unwrap_or(4));
                let oi_ref = self.refs.alloc();
                let condition = crate::output_condition::output_condition(
                    input.options.output_condition.as_deref(),
                    bytes,
                );
                let mut oi = self
                    .pdf
                    .indirect(oi_ref)
                    .start::<pdf_writer::writers::OutputIntent>();
                oi.subtype(pdf_writer::types::OutputIntentSubtype::PDFX);
                oi.output_condition_identifier(pdf_writer::TextStr(&condition.identifier));
                oi.output_condition(pdf_writer::TextStr(&condition.condition));
                if let Some(registry) = condition.registry {
                    oi.registry_name(pdf_writer::TextStr(registry));
                }
                oi.dest_output_profile(profile_ref);
                // ISO 15930 asks for `/Info` when the identifier names no
                // registered characterization; a person reads it either way.
                oi.info(pdf_writer::TextStr(&condition.condition));
                oi.finish();
                Some(oi_ref)
            }
            _ => None,
        };

        // XMP metadata (X-4 conformance keys; deterministic ids: the
        // document id is a digest of everything written so far, which is
        // every font, page and resource of the file).
        let metadata_ref = if input.options.standard == PdfStandard::PdfX4 {
            let xmp = crate::xmp_packet(input, &digest128(self.pdf.as_bytes()));
            let meta_ref = self.refs.alloc();
            let stream = self.pdf.metadata(meta_ref, xmp.as_bytes());
            stream.finish();
            Some(meta_ref)
        } else {
            None
        };

        // ADR 171 — the bookmarks, as `/Outlines`.
        let first_page = input.options.page_range.map_or(0, |(from, _)| from);
        let outlines_ref = write_outlines(
            &mut self.pdf,
            &mut self.refs,
            &input.options.bookmarks,
            &kids,
            first_page,
        );

        // Catalog.
        {
            let mut catalog = self.pdf.catalog(self.catalog_ref);
            catalog.pages(self.page_tree_ref);
            if let Some(o) = outlines_ref {
                catalog.outlines(o);
            }
            if let Some(oi) = output_intent_ref {
                catalog.insert(Name(b"OutputIntents")).array().item(oi);
            }
            if let Some(m) = metadata_ref {
                catalog.metadata(m);
            }
            if let Some(root) = structure {
                catalog.pair(Name(b"StructTreeRoot"), root);
                catalog.mark_info().marked(true);
                if let Some(lang) = &input.options.lang {
                    catalog.lang(pdf_writer::TextStr(lang));
                }
                catalog.viewer_preferences().display_doc_title(true);
            }
        }

        // Info dict — deterministic (no wall-clock); Trapped is a
        // definite value (PDF/X requirement). Every entry an XMP packet
        // repeats says the same there (`crate::xmp_packet`): title,
        // creator tool, producer, the two dates and Trapped.
        {
            let info_ref = self.refs.alloc();
            let mut info = self.pdf.document_info(info_ref);
            if let Some(title) = crate::document_title(input) {
                info.title(pdf_writer::TextStr(title));
            }
            info.creator(pdf_writer::TextStr(crate::CREATOR_TOOL));
            info.producer(pdf_writer::TextStr(crate::PRODUCER));
            // Engine ADR 1335 — the PDF 1.3 levels declare themselves in
            // the Info dictionary only (PDF 1.3 has no metadata stream).
            match standard {
                PdfStandard::PdfX1a => {
                    info.pair(
                        Name(b"GTS_PDFXVersion"),
                        pdf_writer::TextStr("PDF/X-1:2001"),
                    );
                    info.pair(
                        Name(b"GTS_PDFXConformance"),
                        pdf_writer::TextStr("PDF/X-1a:2001"),
                    );
                }
                PdfStandard::PdfX3 => {
                    info.pair(
                        Name(b"GTS_PDFXVersion"),
                        pdf_writer::TextStr("PDF/X-3:2002"),
                    );
                }
                // Engine ADR 1359 — X-4 declares itself in the metadata
                // stream; the Info key repeats it, as InDesign writes it.
                PdfStandard::PdfX4 => {
                    info.pair(Name(b"GTS_PDFXVersion"), pdf_writer::TextStr("PDF/X-4"));
                }
                PdfStandard::Pdf17 => {}
            }
            if standard.is_pdfx() {
                let (y, mo, d) = crate::EPOCH;
                let date = pdf_writer::Date::new(y)
                    .month(mo)
                    .day(d)
                    .hour(0)
                    .minute(0)
                    .second(0)
                    .utc_offset_hour(0)
                    .utc_offset_minute(0);
                info.creation_date(date);
                info.modified_date(date);
                info.trapped(pdf_writer::types::TrappingStatus::NotTrapped);
            }
            info.finish();
        }

        let (major, minor) = self.header_version;
        self.pdf.set_version(major, minor);
        // The file identifier (the trailer's `/ID`, which PDF/X-4
        // requires): a digest of every object of the file, so the same
        // export has the same identifier and a different one does not.
        // Both halves are equal, as for any file never saved again.
        let id = digest128(self.pdf.as_bytes()).to_vec();
        self.pdf.set_file_id((id.clone(), id));
        Ok(self.pdf.finish())
    }
}

/// ADR 182 — the logical structure InDesign writes into a tagged PDF
/// (asked of InDesign 20.0.1, `tagged-pdf-probe` + `pdf-structure.py`):
/// a `Document` holding one `Art`, one `Sect` per text story in document
/// order, and one `P` per paragraph in story order, each paragraph
/// referencing its text's marked content on every page it crosses. The
/// parent tree maps each page's MCIDs back to their paragraphs. Returns
/// the structure tree root.
fn write_structure(
    pdf: &mut Pdf,
    refs: &mut RefAllocator,
    pages: &[FinishedPage],
    input: &ExportInput<'_>,
) -> Ref {
    use pdf_writer::types::StructRole;
    // InDesign names each paragraph after its style and its containers
    // `Article` and `Story`, and role-maps the names to standard types
    // (ADR 182; `tagged-styles-probe`).
    let names = &input.doc.structure_names;
    let name_of = |key: &paged_compose::StructKey| -> Option<&str> {
        names
            .get(key.story as usize)
            .and_then(|s| s.get(key.paragraph as usize))
            .map(String::as_str)
            .filter(|n| !n.is_empty())
    };
    let mut roles: BTreeMap<String, StructRole> = BTreeMap::new();
    use std::collections::BTreeMap;
    // Paragraphs in order, each with its (page, mcid) marks.
    let mut paragraphs: BTreeMap<paged_compose::StructKey, Vec<(usize, i32)>> = BTreeMap::new();
    let mut figures = Figures::default();
    for (page_idx, page) in pages.iter().enumerate() {
        for (mcid, mark) in page.mcids.iter().enumerate() {
            let at = (page_idx, mcid as i32);
            match mark {
                Mark::Text(key) => paragraphs.entry(*key).or_default().push(at),
                Mark::Figure(f) => figures.mark(f, at, refs),
            }
        }
    }
    let root_ref = refs.alloc();
    let document_ref = refs.alloc();
    // Each story paragraph: its own marks and, when it holds a table, its
    // cell paragraphs' (ADR 182 amended, `tagged-tables-probe`: InDesign
    // sets them as `Table` > `TR` > `TH`/`TD` > `P` under the paragraph).
    type CellMarks = BTreeMap<(u32, u32, u32, bool), Vec<(usize, i32)>>;
    type HostMarks = (Vec<(usize, i32)>, CellMarks);
    let mut hosts: BTreeMap<(u32, u32, u32), HostMarks> = BTreeMap::new();
    for (key, marks) in &paragraphs {
        let host = hosts
            .entry((key.story, key.paragraph, key.sub))
            .or_default();
        match key.cell {
            None => host.0.extend(marks.iter().copied()),
            Some(c) => host
                .1
                .entry((c.row, c.col, c.paragraph, c.header))
                .or_default()
                .extend(marks.iter().copied()),
        }
    }
    // A paragraph may hold nothing but its figure.
    for key in figures.list.iter().filter_map(|f| f.within) {
        hosts
            .entry((key.story, key.paragraph, key.sub))
            .or_default();
    }
    let mut stories: BTreeMap<u32, (Ref, Vec<Ref>)> = BTreeMap::new();
    let mut para_refs: BTreeMap<paged_compose::StructKey, Ref> = BTreeMap::new();
    let mut host_refs: BTreeMap<(u32, u32, u32), Ref> = BTreeMap::new();
    for &(story, paragraph, sub) in hosts.keys() {
        let entry = stories
            .entry(story)
            .or_insert_with(|| (refs.alloc(), Vec::new()));
        let r = refs.alloc();
        entry.1.push(r);
        host_refs.insert((story, paragraph, sub), r);
    }
    // The articles and what each holds (engine ADR 1500), and the article
    // each story element sits in.
    let first_page = |story: u32| {
        let keys = paragraphs.range(story_keys(story)).flat_map(|(_, m)| m);
        keys.map(|(page, _)| *page).min().unwrap_or(0)
    };
    let (articles, parent_of) = plan_articles(
        input.options.articles.as_deref(),
        &stories,
        first_page,
        &mut figures,
        refs,
    );
    // Write one element's marked content as its children.
    fn write_marks(
        kids: &mut pdf_writer::writers::StructChildren<'_>,
        marks: &[(usize, i32)],
        pages: &[FinishedPage],
    ) {
        for &(page_idx, mcid) in marks {
            if Some(page_idx) == marks.first().map(|m| m.0) {
                kids.marked_content_id(mcid);
            } else {
                kids.marked_content_ref()
                    .page(pages[page_idx].page_ref)
                    .marked_content_id(mcid);
            }
        }
    }
    for (&(story, paragraph, sub), (own, cells)) in &hosts {
        let host_ref = host_refs[&(story, paragraph, sub)];
        let story_ref = stories[&story].0;
        let host_key = paged_compose::StructKey {
            story,
            paragraph,
            sub,
            cell: None,
        };
        para_refs.insert(host_key, host_ref);
        // The table, its rows, cells and cell paragraphs.
        let table_ref = (!cells.is_empty()).then(|| refs.alloc());
        if let Some(table_ref) = table_ref {
            type Cell = (bool, Vec<(u32, Vec<(usize, i32)>)>);
            let mut rows: BTreeMap<u32, BTreeMap<u32, Cell>> = BTreeMap::new();
            for (&(row, col, cpara, header), marks) in cells {
                let cell = rows.entry(row).or_default().entry(col).or_default();
                cell.0 = header;
                cell.1.push((cpara, marks.clone()));
            }
            let row_refs: Vec<Ref> = rows.keys().map(|_| refs.alloc()).collect();
            {
                let mut t = pdf.struct_element(table_ref);
                t.kind(StructRole::Table);
                t.parent(host_ref);
                let mut c = t.children();
                for rr in &row_refs {
                    c.struct_element(*rr);
                }
            }
            for ((&row, cols), &row_ref) in rows.iter().zip(&row_refs) {
                let cell_refs: Vec<Ref> = cols.keys().map(|_| refs.alloc()).collect();
                {
                    let mut tr = pdf.struct_element(row_ref);
                    tr.kind(StructRole::TR);
                    tr.parent(table_ref);
                    let mut c = tr.children();
                    for cr in &cell_refs {
                        c.struct_element(*cr);
                    }
                }
                for ((&col, (header, paras)), &cell_ref) in cols.iter().zip(&cell_refs) {
                    let p_refs: Vec<Ref> = paras.iter().map(|_| refs.alloc()).collect();
                    {
                        let mut td = pdf.struct_element(cell_ref);
                        td.kind(if *header {
                            StructRole::TH
                        } else {
                            StructRole::TD
                        });
                        td.parent(row_ref);
                        let mut c = td.children();
                        for pr in &p_refs {
                            c.struct_element(*pr);
                        }
                    }
                    for ((cpara, marks), &pr) in paras.iter().zip(&p_refs) {
                        para_refs.insert(
                            paged_compose::StructKey {
                                story,
                                paragraph,
                                sub,
                                cell: Some(paged_compose::CellKey {
                                    row,
                                    col,
                                    paragraph: *cpara,
                                    header: *header,
                                }),
                            },
                            pr,
                        );
                        let mut e = pdf.struct_element(pr);
                        e.kind(StructRole::P);
                        e.parent(cell_ref);
                        if let Some(&(first, _)) = marks.first() {
                            e.page(pages[first].page_ref);
                        }
                        let mut kids = e.children();
                        write_marks(&mut kids, marks, pages);
                    }
                }
            }
        }
        let mut e = pdf.struct_element(host_ref);
        match name_of(&host_key) {
            Some(name) => {
                e.custom_kind(Name(name.as_bytes()));
                let role = match input.doc.structure_roles.get(name).map(String::as_str) {
                    Some("H") => StructRole::StructuredHeading,
                    Some("H1") => StructRole::H1,
                    Some("H2") => StructRole::H2,
                    Some("H3") => StructRole::H3,
                    Some("H4") => StructRole::H4,
                    Some("H5") => StructRole::H5,
                    Some("H6") => StructRole::H6,
                    _ => StructRole::P,
                };
                roles.insert(name.to_string(), role);
            }
            None => {
                e.kind(StructRole::P);
            }
        }
        e.parent(story_ref);
        if let Some(&(first, _)) = own.first() {
            e.page(pages[first].page_ref);
        }
        let mut kids = e.children();
        write_marks(&mut kids, own, pages);
        if let Some(t) = table_ref {
            kids.struct_element(t);
        }
        for f in figures.list.iter().filter(|f| f.within == Some(host_key)) {
            kids.struct_element(f.reference);
        }
    }
    for (story, (story_ref, kids)) in &stories {
        let mut e = pdf.struct_element(*story_ref);
        e.custom_kind(Name(b"Story"));
        e.parent(parent_of[story]);
        let mut c = e.children();
        for k in kids {
            c.struct_element(*k);
        }
    }
    for article in &articles {
        let mut e = pdf.struct_element(article.reference);
        e.custom_kind(Name(b"Article"));
        if let Some(name) = &article.name {
            e.title(pdf_writer::TextStr(name));
        }
        e.parent(document_ref);
        let mut c = e.children();
        for kid in &article.kids {
            c.struct_element(*kid);
        }
    }
    for f in &figures.list {
        let host = f.within.map(|k| host_refs[&(k.story, k.paragraph, k.sub)]);
        let Some(parent) = host.or(f.article) else {
            continue;
        };
        let mut e = pdf.struct_element(f.reference);
        e.kind(StructRole::Figure);
        e.parent(parent);
        if let Some(alt) = &f.alt {
            e.alt(pdf_writer::TextStr(alt));
        }
        if let Some(&(first, _)) = f.marks.first() {
            e.page(pages[first].page_ref);
            write_marks(&mut e.children(), &f.marks, pages);
        }
    }
    {
        let mut e = pdf.struct_element(document_ref);
        e.kind(StructRole::Document);
        e.parent(root_ref);
        let mut c = e.children();
        for article in &articles {
            c.struct_element(article.reference);
        }
    }
    // Each page's parent-tree entry: its MCIDs' paragraphs, in MCID order.
    let parent_arrays: Vec<(usize, Ref)> = pages
        .iter()
        .enumerate()
        .filter(|(_, p)| !p.mcids.is_empty())
        .map(|(i, _)| (i, refs.alloc()))
        .collect();
    {
        let mut root = pdf
            .indirect(root_ref)
            .start::<pdf_writer::writers::StructTreeRoot>();
        root.child(document_ref);
        {
            let mut map = root.role_map();
            map.insert(Name(b"Article"), StructRole::Art);
            map.insert(Name(b"Story"), StructRole::Sect);
            for (name, role) in &roles {
                map.insert(Name(name.as_bytes()), *role);
            }
        }
        {
            let mut tree = root.parent_tree();
            let mut nums = tree.nums();
            for &(page_idx, arr_ref) in &parent_arrays {
                nums.insert(page_idx as i32, arr_ref);
            }
        }
        root.parent_tree_next_key(pages.len() as i32);
    }
    for &(page_idx, arr_ref) in &parent_arrays {
        pdf.indirect(arr_ref)
            .array()
            .items(pages[page_idx].mcids.iter().map(|m| match m {
                Mark::Text(key) => para_refs[key],
                Mark::Figure(f) => figures.reference(&f.item),
            }));
    }
    root_ref
}

/// Engine ADR 1500 — one `Article` element of the structure tree.
struct ArticlePlan {
    reference: Ref,
    /// Its `/T`; `None` for the article of the stories no article holds.
    name: Option<String>,
    kids: Vec<Ref>,
}

/// A `Figure` element: an item with an alternative text (engine ADR 1532),
/// or an article's graphic (ADR 1500).
struct FigureElement {
    item: String,
    alt: Option<String>,
    reference: Ref,
    /// What draws it: page and MCID.
    marks: Vec<(usize, i32)>,
    /// The paragraph an anchored one stands in, else the article.
    within: Option<paged_compose::StructKey>,
    article: Option<Ref>,
}

#[derive(Default)]
struct Figures {
    list: Vec<FigureElement>,
    by_item: std::collections::HashMap<String, usize>,
}

impl Figures {
    fn mark(&mut self, figure: &paged_compose::Figure, at: (usize, i32), refs: &mut RefAllocator) {
        // The text of a parent page's story is no paragraph of the document's.
        let within = figure.within.filter(|k| k.story != u32::MAX);
        let alt = Some(figure.alt.to_string());
        let f = self.of(&figure.item, alt, within, refs);
        f.marks.push(at);
    }

    fn of(
        &mut self,
        item: &str,
        alt: Option<String>,
        within: Option<paged_compose::StructKey>,
        refs: &mut RefAllocator,
    ) -> &mut FigureElement {
        let next = self.list.len();
        let i = *self.by_item.entry(item.to_string()).or_insert(next);
        if i == next {
            self.list.push(FigureElement {
                item: item.to_string(),
                alt,
                reference: refs.alloc(),
                marks: Vec::new(),
                within,
                article: None,
            });
        }
        &mut self.list[i]
    }

    fn reference(&self, item: &str) -> Ref {
        self.list[self.by_item[item]].reference
    }
}

/// Every key of a story's paragraphs.
fn story_keys(story: u32) -> std::ops::Range<paged_compose::StructKey> {
    let first = |story| paged_compose::StructKey {
        story,
        paragraph: 0,
        sub: 0,
        cell: None,
    };
    first(story)..first(story.saturating_add(1))
}

/// The structure's articles (engine ADR 1500): with `articles`, one per
/// article holding its members in reading order (a story once, at its
/// first member; a graphic as a `Figure`), then one of the stories no
/// article holds; without, one of every story in document order, as
/// InDesign writes it. A figure no article holds (engine ADR 1532) comes
/// before the first story that begins on a later page. Also the article
/// each story sits in.
fn plan_articles(
    articles: Option<&[crate::PdfArticle]>,
    stories: &std::collections::BTreeMap<u32, (Ref, Vec<Ref>)>,
    first_page: impl Fn(u32) -> usize,
    figures: &mut Figures,
    refs: &mut RefAllocator,
) -> (Vec<ArticlePlan>, std::collections::BTreeMap<u32, Ref>) {
    let mut plans = Vec::new();
    let mut parent_of = std::collections::BTreeMap::new();
    for article in articles.unwrap_or_default() {
        let reference = refs.alloc();
        let mut kids = Vec::new();
        for member in &article.members {
            match member {
                crate::PdfArticleMember::Story(story) => {
                    if let Some((r, _)) = stories.get(story) {
                        if !parent_of.contains_key(story) {
                            parent_of.insert(*story, reference);
                            kids.push(*r);
                        }
                    }
                }
                crate::PdfArticleMember::Figure { item, alt } => {
                    let f = figures.of(item, alt.clone(), None, refs);
                    if f.article.is_none() && f.within.is_none() {
                        f.article = Some(reference);
                        kids.push(f.reference);
                    }
                }
            }
        }
        plans.push(ArticlePlan {
            reference,
            name: Some(article.name.clone()),
            kids,
        });
    }
    let rest: Vec<u32> = stories
        .keys()
        .filter(|s| !parent_of.contains_key(*s))
        .copied()
        .collect();
    let mut loose: std::collections::VecDeque<&mut FigureElement> = figures
        .list
        .iter_mut()
        .filter(|f| f.article.is_none() && f.within.is_none())
        .collect();
    if !rest.is_empty() || !loose.is_empty() || plans.is_empty() {
        let reference = refs.alloc();
        let mut kids = Vec::new();
        let place = |f: &mut FigureElement| {
            f.article = Some(reference);
            f.reference
        };
        for s in rest {
            while loose.front().is_some_and(|f| f.marks[0].0 < first_page(s)) {
                kids.extend(loose.pop_front().map(place));
            }
            parent_of.insert(s, reference);
            kids.push(stories[&s].0);
        }
        kids.extend(loose.into_iter().map(place));
        plans.push(ArticlePlan {
            reference,
            name: None,
            kids,
        });
    }
    (plans, parent_of)
}

/// Write `bookmarks` as the document outline (ADR 171): every item nested
/// under the nearest earlier item one level up, its `/Count` its
/// descendants (all open, as InDesign writes them), its destination its
/// page fitted (`/Fit`). An item whose page is not exported is left out
/// with its descendants. `None` when nothing is written.
fn write_outlines(
    pdf: &mut Pdf,
    refs: &mut RefAllocator,
    bookmarks: &[crate::PdfBookmark],
    kids: &[Ref],
    first_page: usize,
) -> Option<Ref> {
    // The items that land on an exported page, with their parent (an
    // index into `items`), depth-first in document order.
    let mut items: Vec<(&crate::PdfBookmark, Option<usize>, Ref)> = Vec::new();
    let mut stack: Vec<(u32, usize)> = Vec::new();
    let mut skip_below: Option<u32> = None;
    for b in bookmarks {
        if skip_below.is_some_and(|d| b.depth > d) {
            continue;
        }
        skip_below = None;
        let page = b
            .page_index
            .checked_sub(first_page)
            .and_then(|i| kids.get(i));
        if page.is_none() {
            skip_below = Some(b.depth);
            continue;
        }
        while stack.last().is_some_and(|(d, _)| *d >= b.depth) {
            stack.pop();
        }
        let parent = stack.last().map(|(_, i)| *i);
        items.push((b, parent, refs.alloc()));
        stack.push((b.depth, items.len() - 1));
    }
    if items.is_empty() {
        return None;
    }
    let root = refs.alloc();
    let children = |parent: Option<usize>| -> Vec<usize> {
        (0..items.len()).filter(|&i| items[i].1 == parent).collect()
    };
    let descendants = |i: usize| -> i32 {
        let mut n = 0;
        let mut open = vec![i];
        while let Some(at) = open.pop() {
            for (k, item) in items.iter().enumerate() {
                if item.1 == Some(at) {
                    n += 1;
                    open.push(k);
                }
            }
        }
        n
    };
    let top = children(None);
    {
        let mut outline = pdf.outline(root);
        outline.first(items[top[0]].2);
        outline.last(items[*top.last().expect("non-empty")].2);
        outline.count(items.len() as i32);
    }
    for (i, (b, parent, id)) in items.iter().enumerate() {
        let siblings = children(*parent);
        let at = siblings.iter().position(|&s| s == i).expect("listed");
        let kids_of = children(Some(i));
        let page = kids[b.page_index - first_page];
        let mut item = pdf.outline_item(*id);
        item.title(pdf_writer::TextStr(&b.title));
        item.parent(parent.map_or(root, |p| items[p].2));
        if at > 0 {
            item.prev(items[siblings[at - 1]].2);
        }
        if let Some(next) = siblings.get(at + 1) {
            item.next(items[*next].2);
        }
        if let (Some(first), Some(last)) = (kids_of.first(), kids_of.last()) {
            item.first(items[*first].2);
            item.last(items[*last].2);
            item.count(descendants(i));
        }
        item.dest().page(page).fit();
    }
    Some(root)
}

/// A 128-bit digest of `bytes`, for the identifiers a deterministic file
/// derives from its own content (the trailer's `/ID`, the XMP document
/// id). Two 64-bit FNV-1a lanes from different starts, each closed with
/// the length; not a cryptographic hash, which an identifier does not need.
pub(crate) fn digest128(bytes: &[u8]) -> [u8; 16] {
    use paged_pixel::{fnv1a_64_update, FNV1A_64_OFFSET};
    // The length, so a run of zero bytes of another length differs.
    let len = (bytes.len() as u64).to_be_bytes();
    let mut a = FNV1A_64_OFFSET;
    let mut b = fnv1a_64_update(fnv1a_64_update(a, b"paged-export-pdf/id"), &len);
    // Both lanes over the file in one pass: each waits on its own last
    // multiplication, so the second one is nearly free.
    for byte in bytes {
        let byte = std::slice::from_ref(byte);
        a = fnv1a_64_update(a, byte);
        b = fnv1a_64_update(b, byte);
    }
    let a = fnv1a_64_update(a, &len);
    let mut out = [0u8; 16];
    out[..8].copy_from_slice(&a.to_be_bytes());
    out[8..].copy_from_slice(&b.to_be_bytes());
    out
}

/// One indirect /Resources dictionary. `default_rgb` is the document's
/// `/DefaultRGB` space ([`DocState::default_rgb`]).
fn write_resources(pdf: &mut Pdf, at: Ref, res: &PageResources, default_rgb: Option<Ref>) {
    let mut w = pdf.indirect(at).start::<pdf_writer::writers::Resources>();
    if !res.ext_g_states.is_empty() {
        let mut d = w.ext_g_states();
        for (name, r) in &res.ext_g_states {
            d.pair(Name(name.as_bytes()), *r);
        }
    }
    if !res.color_spaces.is_empty() || default_rgb.is_some() {
        let mut d = w.color_spaces();
        for (name, r) in &res.color_spaces {
            d.pair(Name(name.as_bytes()), *r);
        }
        if let Some(space) = default_rgb {
            d.pair(Name(b"DefaultRGB"), space);
        }
    }
    if !res.fonts.is_empty() {
        let mut d = w.fonts();
        for (name, r) in &res.fonts {
            d.pair(Name(name.as_bytes()), *r);
        }
    }
    if !res.x_objects.is_empty() {
        let mut d = w.x_objects();
        for (name, r) in &res.x_objects {
            d.pair(Name(name.as_bytes()), *r);
        }
    }
    if !res.shadings.is_empty() {
        let mut d = w.shadings();
        for (name, r) in &res.shadings {
            d.pair(Name(name.as_bytes()), *r);
        }
    }
    if !res.patterns.is_empty() {
        let mut d = w.patterns();
        for (name, r) in &res.patterns {
            d.pair(Name(name.as_bytes()), *r);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ref_allocator_hands_out_dense_ids_from_one() {
        // The whole xref discipline rests on this: ids strictly
        // sequential from 1 in call order, so the same input yields
        // the same object numbering (and a dense xref table).
        let mut a = RefAllocator::new();
        assert_eq!(a.alloc(), Ref::new(1));
        assert_eq!(a.alloc(), Ref::new(2));
        assert_eq!(a.alloc(), Ref::new(3));

        // Default is the same as new() — no alternate starting point.
        let mut d = RefAllocator::default();
        assert_eq!(d.alloc(), Ref::new(1));
    }

    #[test]
    fn the_digest_follows_the_bytes_and_their_length() {
        assert_eq!(digest128(b"paged"), digest128(b"paged"));
        assert_ne!(digest128(b"paged"), digest128(b"pageD"));
        assert_ne!(digest128(&[0; 3]), digest128(&[0; 4]));
        assert_ne!(digest128(b""), [0; 16]);
    }
}

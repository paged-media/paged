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

//! Concept 3 — the worker-side PDF export session (protocol 26).
//!
//! `ExportPdfBegin` re-runs `build_document` ONE-SHOT with the glyph
//! side-channel on and the splice caches OFF — the live canvas build
//! is never touched (its caches splice command ranges, which would
//! break the `command_index` parallelism the glyph table relies on),
//! and the canvas command stream stays byte-identical because the
//! flag never flips there. The session owns everything it needs
//! (built document, face bytes, profiles, CMM) so it can sit in the
//! worker's session map across messages; the main thread drives one
//! `ExportPdfPage` per call — real progress + cancellation on a
//! synchronous worker.

use std::collections::HashMap;

use crate::channel::ExportPdfWireOptions;
use crate::model::CanvasModel;
use paged_export_pdf::{
    BleedOptions, ColorDestination, ExportColorPolicy, ExportInkSettings, ExportInput,
    ExportOptions, ExportProfiles, ExportSession, FlattenText, FlattenerKind, FlattenerPreset,
    FlattenerSettings, FontByteSource, IccProfiles, ImageCompression, ImageOptions, MarkOptions,
    PdfStandard, RestrictedFontPolicy,
};

/// Result of [`CanvasExportSession::finish`]: the serialised PDF plus
/// both the human-readable summary lines and the structured preflight
/// findings (panels.md gap 20). A named struct keeps the `finish`
/// signature legible (and below clippy's tuple-complexity bar).
pub struct FinishedExport {
    pub pdf_bytes: Vec<u8>,
    /// Human-readable summary lines for the dialog's status row.
    pub diagnostics: Vec<String>,
    /// Structured findings (code + severity + page) for the grouped
    /// findings list.
    pub findings: Vec<crate::channel::PreflightFinding>,
    /// Engine ADR 1389 — the document and the revision the export was
    /// built from, and the check it ran for.
    pub doc_id: String,
    pub revision: u64,
    pub job: Option<crate::channel::CheckJob>,
}

/// Face bytes copied out of the model's font table at begin time —
/// owned, so the session never borrows the (mutable) model.
struct OwnedFontBytes(HashMap<u32, Vec<u8>>);

impl FontByteSource for OwnedFontBytes {
    fn font_bytes(&self, font_id: u32) -> Option<&[u8]> {
        self.0.get(&font_id).map(|b| b.as_slice())
    }
}

/// One in-flight export, parked on the worker between messages.
pub struct CanvasExportSession {
    /// Shared with the model's cache (`CanvasModel::export_build`): a check
    /// and the export after it, or a snapshot, read one build.
    built: std::rc::Rc<paged_renderer::BuiltDocument>,
    fonts: OwnedFontBytes,
    palette: paged_model::Graphic,
    cmm: paged_color::IccCmm,
    cmyk_working: Option<Vec<u8>>,
    output_intent: Option<Vec<u8>>,
    inks: ExportInkSettings,
    options: ExportOptions,
    doc_bleed: [f32; 4],
    doc_slug: [f32; 4],
    /// Engine ADR 1380 — the CMYK profile the document declares when the
    /// host has none to work in: the export says so.
    profile_unavailable: Option<String>,
    /// Engine ADR 1398 — the document's output intent when its profile is
    /// not registered: the file has none, and the export says so.
    intent_unavailable: Option<String>,
    session: ExportSession,
    /// Engine ADR 1389 — the page items by their `Self` id, so a finding
    /// names the item it is about.
    items: HashMap<String, crate::element_selection::ElementId>,
    doc_id: String,
    revision: u64,
    job: Option<crate::channel::CheckJob>,
}

impl CanvasExportSession {
    /// Build the one-shot scene + writer state. Returns the session
    /// and its page count.
    pub fn begin(
        model: &CanvasModel,
        wire: &ExportPdfWireOptions,
    ) -> Result<(Self, usize), String> {
        // Engine ADR 1399 — a session that may not export is refused here.
        if let Some(refusal) = model.export_refusal() {
            return Err(refusal);
        }
        let mut options = wire_to_options(wire)?;

        // One-shot build: glyph side-channel ON, splice caches OFF
        // (stable command indices), proof state ignored (export uses
        // the WORKING space, never the proof simulation).
        let built = model
            .build_for_pdf()
            .map_err(|e| format!("export build failed: {e}"))?;
        if wire.heading_outline {
            options.bookmarks = pdf_heading_outline(model.scene(), &built);
        } else if wire.bookmarks {
            options.bookmarks = pdf_bookmarks(model.scene(), &built);
        }
        if wire.comments {
            options.comments = pdf_comments(model, &built);
        }
        if wire.tagged {
            options.tagged = true;
            options.lang = document_lang(model.scene());
            if wire.articles_reading_order {
                options.articles = Some(pdf_articles(model.scene()));
            }
        }
        // Engine ADR 1376 — the space the document's transparency blends in.
        options.blending_space = model
            .scene()
            .designmap
            .transparency_preference
            .blending_space();

        // Face bytes for every font the glyph tables reference, keyed
        // by the face's id — the one that resolves to BYTES. `font_id` is
        // the glyph-outline cache key with the wght mixed in; keying
        // this map on it meant `face_data` missed every time, the
        // `retain` below dropped the whole map, and the exporter fell
        // through to drawing outlines. Every PDF the engine produced
        // carried no text layer because of these two lines.
        let mut face_bytes: HashMap<u32, Vec<u8>> = HashMap::new();
        for page in &built.pages {
            if let Some(table) = &page.list.glyph_runs {
                for entry in &table.entries {
                    let Some(face) = entry.face else {
                        continue;
                    };
                    face_bytes.entry(face.bytes).or_insert_with(|| {
                        model
                            .font_table()
                            .face_data(face.bytes)
                            .map(|b| b.to_vec())
                            .unwrap_or_default()
                    });
                }
            }
        }
        face_bytes.retain(|_, v| !v.is_empty());

        // Profiles: the working space is the model's ACTIVE bytes;
        // the output intent resolves by registry name: the job's, else
        // the document's (engine ADR 1398), else the working space (the
        // common "export to the working condition" case).
        let cmyk_working = model.active_cmyk_profile().map(|b| b.to_vec());
        let own_intent = model.color_settings_state().output_intent.as_ref();
        let mut intent_unavailable = None;
        let output_intent = match (&wire.output_intent_profile, own_intent) {
            (Some(name), _) => match model.output_intent_profile(name) {
                Some(bytes) => Some(bytes.to_vec()),
                None => return Err(format!("output intent profile not registered: {name}")),
            },
            (None, Some(name)) => {
                let bytes = model.output_intent_profile(name).map(|b| b.to_vec());
                if bytes.is_none() {
                    intent_unavailable = Some(name.clone());
                }
                bytes
            }
            (None, None) => cmyk_working.clone(),
        };
        // Engine ADR 1380 — a declared profile the host lacks is reported
        // where the export would have used it, never replaced unnoticed.
        let profile_unavailable =
            if cmyk_working.is_none() && uses_the_cmyk_profile(&options, output_intent.is_some()) {
                let declared = &model.scene().designmap.color_settings.cmyk_profile;
                declared
                    .as_deref()
                    .map(str::trim)
                    .filter(|n| !n.is_empty())
                    .map(str::to_owned)
            } else {
                None
            };
        if options.standard.is_pdfx() && output_intent.is_none() {
            return Err(match &intent_unavailable {
                Some(name) => format!("output intent profile not registered: {name}"),
                None => format!(
                    "{} requires an output intent profile",
                    options.standard.title()
                ),
            });
        }

        // The CMM, configured for export (policy + destination).
        let settings = model.color_settings_state();
        let mut cmm = paged_color::IccCmm::new(
            cmyk_working.as_deref(),
            paged_color::DisplaySetup {
                intent: settings.intent,
                bpc: settings.bpc,
            },
        );
        cmm.configure_export(output_intent.as_deref(), options.color_policy.into());

        // Ink Manager settings (Concept 2 AC-8: they take effect at
        // output time, never on the swatches).
        let inks = ExportInkSettings {
            routing: model.ink_routing(),
            use_standard_lab_for_spots: model.use_standard_lab_for_spots(),
        };

        let pref = model.document_preference();
        let doc_bleed = [
            pref.bleed_top,
            pref.bleed_inside_or_left,
            pref.bleed_bottom,
            pref.bleed_outside_or_right,
        ];
        let doc_slug = [
            pref.slug_top,
            pref.slug_inside_or_left,
            pref.slug_bottom,
            pref.slug_right_or_outside,
        ];

        let palette = model.palette().clone();
        let fonts = OwnedFontBytes(face_bytes);

        // The core session holds no borrows — build it from a
        // temporary input over the locals, then move everything in.
        let session = {
            let input = ExportInput {
                doc: &built,
                palette: &palette,
                fonts: Some(&fonts),
                cmm: &cmm,
                profiles: ExportProfiles {
                    cmyk_working: cmyk_working.as_deref(),
                    output_intent: output_intent.as_deref(),
                    srgb: None,
                },
                inks: inks.clone(),
                options: options.clone(),
                doc_bleed,
                doc_slug,
            };
            ExportSession::begin(&input).map_err(|e| e.to_string())?
        };
        let pages = session.page_count();
        Ok((
            Self {
                built,
                fonts,
                palette,
                cmm,
                cmyk_working,
                output_intent,
                inks,
                options,
                doc_bleed,
                doc_slug,
                profile_unavailable,
                intent_unavailable,
                session,
                items: {
                    let mut items = HashMap::new();
                    for parsed in &model.scene.spreads {
                        crate::explain::for_each_item_id(&parsed.spread, |id| {
                            items.insert(id.raw_id().to_string(), id);
                        });
                    }
                    items
                },
                doc_id: model.doc_id().to_string(),
                revision: model.document_revision(),
                job: None,
            },
            pages,
        ))
    }

    /// Engine ADR 1389 — the check this export runs for, echoed when it
    /// finishes.
    pub fn set_job(&mut self, job: Option<crate::channel::CheckJob>) {
        self.job = job;
    }

    /// The document and the revision the export is built from.
    pub fn revision(&self) -> (&str, u64) {
        (&self.doc_id, self.revision)
    }

    /// Export ONE page. Returns (done, total).
    pub fn export_next_page(&mut self) -> Result<(usize, usize), String> {
        let input = ExportInput {
            doc: &self.built,
            palette: &self.palette,
            fonts: Some(&self.fonts),
            cmm: &self.cmm,
            profiles: ExportProfiles {
                cmyk_working: self.cmyk_working.as_deref(),
                output_intent: self.output_intent.as_deref(),
                srgb: None,
            },
            inks: self.inks.clone(),
            options: self.options.clone(),
            doc_bleed: self.doc_bleed,
            doc_slug: self.doc_slug,
        };
        self.session
            .export_next_page(&input)
            .map_err(|e| e.to_string())?;
        Ok((self.session.pages_done(), self.session.page_count()))
    }

    pub fn pages_done(&self) -> usize {
        self.session.pages_done()
    }

    pub fn page_count(&self) -> usize {
        self.session.page_count()
    }

    pub fn pages_remaining(&self) -> usize {
        self.session.pages_remaining()
    }

    /// Serialise the finished document. Consumes the session. Returns
    /// the PDF bytes, the human-readable summary lines, and the
    /// structured preflight findings (panels.md gap 20).
    pub fn finish(self) -> Result<FinishedExport, String> {
        let input = ExportInput {
            doc: &self.built,
            palette: &self.palette,
            fonts: Some(&self.fonts),
            cmm: &self.cmm,
            profiles: ExportProfiles {
                cmyk_working: self.cmyk_working.as_deref(),
                output_intent: self.output_intent.as_deref(),
                srgb: None,
            },
            inks: self.inks.clone(),
            options: self.options.clone(),
            doc_bleed: self.doc_bleed,
            doc_slug: self.doc_slug,
        };
        let result = self.session.finish(&input).map_err(|e| e.to_string())?;
        // panels.md gap 20 — structured findings for the grouped list,
        // led by the document-level colour finding (engine ADR 1380).
        let findings: Vec<_> = self
            .profile_unavailable
            .as_deref()
            .map(profile_unavailable_finding)
            .into_iter()
            .chain(
                self.intent_unavailable
                    .as_deref()
                    .map(intent_unavailable_finding),
            )
            .chain(
                result
                    .findings
                    .iter()
                    .map(|f| crate::channel::PreflightFinding {
                        code: f.code.to_string(),
                        severity: f.severity.as_str().to_string(),
                        message: f.message.clone(),
                        page_index: f.page_index.map(|p| p as u32),
                        item: f.item.as_ref().and_then(|id| self.items.get(id).cloned()),
                    }),
            )
            .collect();
        // Human-readable summary lines (the dialog's status line).
        let diagnostics = findings.iter().map(|f| f.message.clone()).collect();
        Ok(FinishedExport {
            pdf_bytes: result.bytes,
            diagnostics,
            findings,
            doc_id: self.doc_id,
            revision: self.revision,
            job: self.job,
        })
    }
}

/// Engine ADR 1380 — whether an export with `options` reaches for the
/// document's CMYK profile: to tag its CMYK, to show CMYK as sRGB, or to
/// convert into CMYK where no other output intent was given. An export
/// that does none of these writes the same file with or without it.
fn uses_the_cmyk_profile(options: &ExportOptions, other_output_intent: bool) -> bool {
    options.icc_profiles.cmyk_fills()
        || options.destination == ColorDestination::Srgb
        || (options.color_policy == ExportColorPolicy::ConvertToDestination && !other_output_intent)
}

/// Engine ADR 1380 — the finding for a declared CMYK profile the host does
/// not have where the export would have used it: the export went on, its
/// CMYK untagged and its conversions through the naive formula, which is
/// not what the document asked for.
pub(crate) fn profile_unavailable_finding(declared: &str) -> crate::channel::PreflightFinding {
    let profile = if declared == "$ID/" {
        "the default CMYK profile".to_string()
    } else {
        format!("the document's CMYK profile {declared:?}")
    };
    crate::channel::PreflightFinding {
        code: "cmyk_profile_unavailable".to_string(),
        severity: "warning".to_string(),
        message: format!(
            "{profile} is not available: CMYK is written without it, and colours convert \
             with the naive formula"
        ),
        page_index: None,
        item: None,
    }
}

/// Engine ADR 1398 — the finding for a document's output intent whose
/// profile the host does not have: another is never written in its place.
fn intent_unavailable_finding(name: &str) -> crate::channel::PreflightFinding {
    crate::channel::PreflightFinding {
        code: "output_intent_unavailable".to_string(),
        severity: "warning".to_string(),
        message: format!(
            "the document's output intent {name:?} is not available: the file has no output intent"
        ),
        page_index: None,
        item: None,
    }
}

/// Engine ADR 1500 — the document's articles as a tagged PDF's reading
/// order: each member a text frame's story (by its place among the
/// stories, the structure's story key) or, for any other page item, a
/// figure named after the item. A member that is no page item is passed
/// over.
pub(crate) fn pdf_articles(doc: &paged_scene::Document) -> Vec<paged_export_pdf::PdfArticle> {
    use paged_export_pdf::{PdfArticle, PdfArticleMember};
    let ordinal = |story: &str| {
        doc.stories
            .iter()
            .position(|s| s.self_id == story)
            .map(|i| i as u32)
    };
    let member = |id: &str| -> Option<PdfArticleMember> {
        if let Some(i) = ordinal(id) {
            return Some(PdfArticleMember::Story(i));
        }
        for p in &doc.spreads {
            let s = &p.spread;
            if let Some(f) = s
                .text_frames
                .iter()
                .find(|f| f.self_id.as_deref() == Some(id))
            {
                return f
                    .parent_story
                    .as_deref()
                    .and_then(ordinal)
                    .map(PdfArticleMember::Story);
            }
            let graphic = s
                .rectangles
                .iter()
                .any(|r| r.self_id.as_deref() == Some(id))
                || s.ovals.iter().any(|r| r.self_id.as_deref() == Some(id))
                || s.polygons.iter().any(|r| r.self_id.as_deref() == Some(id))
                || s.graphic_lines
                    .iter()
                    .any(|r| r.self_id.as_deref() == Some(id))
                || s.groups.iter().any(|g| g.self_id.as_deref() == Some(id));
            if graphic {
                return Some(PdfArticleMember::Figure {
                    item: id.to_string(),
                    alt: s.alt_texts.get(id).or(s.item_names.get(id)).cloned(),
                });
            }
        }
        None
    };
    doc.designmap
        .articles
        .iter()
        .map(|a| PdfArticle {
            name: a.name.clone().unwrap_or_else(|| a.self_id.clone()),
            members: a.members.iter().filter_map(|m| member(m)).collect(),
        })
        .collect()
}

/// Engine ADR 1055 — the document's comment threads as PDF comments, each
/// with its replies: a thread on a page at its point; a thread on text at
/// the first line of the commented range. A thread whose place is gone (an
/// orphan, or text that was deleted) is left out.
pub(crate) fn pdf_comments(
    model: &CanvasModel,
    built: &paged_renderer::BuiltDocument,
) -> Vec<paged_export_pdf::PdfComment> {
    let page_index: HashMap<&str, usize> = built
        .pages
        .iter()
        .enumerate()
        .map(|(i, p)| (p.id.as_str(), i))
        .collect();
    let rows = model.comments();
    let mut out = Vec::new();
    for root in rows.iter().filter(|r| r.parent_id.is_none()) {
        let place = if root.story_id.is_empty() {
            // A document thread: the page and point the engine resolved.
            match (&root.page, root.at) {
                (Some(page), Some(at)) => page_index.get(page.as_str()).map(|i| (*i, at)),
                _ => None,
            }
        } else {
            // A thread on text: the first line of its range.
            let (Some(start), Some(end)) = (root.start, root.end) else {
                continue;
            };
            let sel = crate::selection::ContentSelection {
                story_id: root.story_id.clone(),
                start,
                end,
                affinity: false,
                cell: None,
            };
            crate::geometry::selection_geometry(built, &sel)
                .first()
                .and_then(|r| {
                    page_index
                        .get(r.page_id.as_str())
                        .map(|i| (*i, [r.left_pt as f64, r.top_pt as f64]))
                })
                // The export build keeps no line layouts: the note goes at
                // the top-left of the story's first text frame.
                .or_else(|| {
                    let frame = model
                        .scene()
                        .frame_for(root.story_id.as_str())
                        .and_then(|f| f.self_id.clone())?;
                    let g = model
                        .element_geometry(&[crate::element_selection::ElementId::TextFrame(frame)])
                        .into_iter()
                        .next()?;
                    let page = g.page_id?;
                    page_index
                        .get(page.0.as_str())
                        .map(|i| (*i, [g.bounds[1] as f64, g.bounds[0] as f64]))
                })
        };
        let Some((page_index, at)) = place else {
            continue;
        };
        let when = |r: &crate::channel::CommentSummary| r.modified.clone().or(r.date.clone());
        let who = |r: &crate::channel::CommentSummary| {
            r.author.clone().unwrap_or_else(|| "Unknown".to_string())
        };
        // The annotation a comment read from a PDF kept, written back while
        // the comment still says what it says.
        let kept = |r: &crate::channel::CommentSummary| {
            r.source
                .as_ref()
                .filter(|s| s.format == paged_export_pdf::KEPT_ANNOT_FORMAT)
                .map(|s| s.data.clone())
        };
        out.push(paged_export_pdf::PdfComment {
            id: root.id.clone(),
            page_index,
            at: [at[0] as f32, at[1] as f32],
            author: who(root),
            date: when(root),
            text: root.text.clone(),
            resolved: root.resolved,
            review_state: None,
            kept: kept(root),
            replies: rows
                .iter()
                .filter(|r| r.parent_id.as_deref() == Some(root.id.as_str()))
                .map(|r| paged_export_pdf::PdfReply {
                    id: r.id.clone(),
                    author: who(r),
                    date: when(r),
                    text: r.text.clone(),
                    kept: kept(r),
                })
                .collect(),
        });
    }
    out
}

/// ADR 171 — the document's bookmarks as PDF outline items, in document
/// order: each nested under its parent (`bookmark_parents`) and going to
/// the page its destination names (a page destination's page; a text or
/// paragraph destination's paragraph as laid out, else its story's first
/// page). A bookmark whose destination resolves to no page is left out.
pub(crate) fn pdf_bookmarks(
    scene: &paged_scene::Document,
    built: &paged_renderer::BuiltDocument,
) -> Vec<paged_export_pdf::PdfBookmark> {
    let dm = &scene.designmap;
    let laid_out = built.paragraph_pages();
    let page_of_id: HashMap<&str, usize> = built
        .pages
        .iter()
        .enumerate()
        .map(|(i, p)| (p.id.as_str(), i))
        .collect();
    let mut anchors: HashMap<&str, (&str, usize)> = HashMap::new();
    for s in &scene.stories {
        for d in &s.story.destinations {
            anchors.insert(
                d.self_id.as_str(),
                (s.self_id.as_str(), d.paragraph as usize),
            );
        }
    }
    let story_first_page = |story: &str| -> Option<usize> {
        laid_out.get(story).and_then(|m| m.values().min().copied())
    };
    let page_of = |dest: &str| -> Option<usize> {
        if let Some((story, para)) = anchors.get(dest) {
            return laid_out
                .get(*story)
                .and_then(|m| m.get(para).copied())
                .or_else(|| story_first_page(story));
        }
        match &dm
            .hyperlink_destinations
            .iter()
            .find(|d| d.self_id == dest)?
            .kind
        {
            paged_model::HyperlinkDestinationKind::Page(page) => {
                page_of_id.get(page.as_str()).copied()
            }
            paged_model::HyperlinkDestinationKind::TextAnchor(story) => story_first_page(story),
            paged_model::HyperlinkDestinationKind::Url(_) => None,
        }
    };
    let depth_of = |id: &str| -> u32 {
        let mut depth = 0;
        let mut at = dm.bookmark_parents.get(id);
        while let Some(parent) = at {
            depth += 1;
            at = dm.bookmark_parents.get(parent);
        }
        depth
    };
    dm.bookmarks
        .iter()
        .filter_map(|b| {
            let page_index = b.destination.as_deref().and_then(page_of)?;
            Some(paged_export_pdf::PdfBookmark {
                title: b.name.clone().unwrap_or_default(),
                depth: depth_of(&b.self_id),
                page_index,
            })
        })
        .collect()
}

/// Engine ADR 1054 — the PDF outline from the document's headings: every
/// paragraph whose style role-maps to `H1`-`H6` (`H` is level 1), in story
/// order, titled with its text and going to the page it is laid out on.
/// A heading nests under the nearest shallower one; a level skipped (an
/// `H3` straight after an `H1`) nests one deeper than its parent, never
/// more. A paragraph with no text or no page is left out.
pub(crate) fn pdf_heading_outline(
    scene: &paged_scene::Document,
    built: &paged_renderer::BuiltDocument,
) -> Vec<paged_export_pdf::PdfBookmark> {
    let laid_out = built.paragraph_pages();
    let mut out = Vec::new();
    // The levels of the open headings, outermost first.
    let mut open: Vec<u32> = Vec::new();
    for s in &scene.stories {
        let Some(pages) = laid_out.get(&s.self_id) else {
            continue;
        };
        for (i, p) in s.story.paragraphs.iter().enumerate() {
            let id = p
                .paragraph_style
                .as_deref()
                .unwrap_or("ParagraphStyle/$ID/[No paragraph style]");
            let tag = scene
                .styles
                .paragraph_styles
                .get(id)
                .and_then(|d| d.pdf_export_tag.as_deref());
            let level = match paged_renderer::pipeline::structure_role(tag) {
                "H" | "H1" => 1,
                "H2" => 2,
                "H3" => 3,
                "H4" => 4,
                "H5" => 5,
                "H6" => 6,
                _ => continue,
            };
            let title: String = p.runs.iter().map(|r| r.text.as_str()).collect();
            let title = title.split_whitespace().collect::<Vec<_>>().join(" ");
            let Some(page_index) = pages.get(&i).copied() else {
                continue;
            };
            if title.is_empty() {
                continue;
            }
            while open.last().is_some_and(|&l| l >= level) {
                open.pop();
            }
            let depth = open.len() as u32;
            open.push(level);
            out.push(paged_export_pdf::PdfBookmark {
                title,
                depth,
                page_index,
            });
        }
    }
    out
}

/// ADR 182 — the document's language for a tagged PDF's `/Lang`: the
/// `AppliedLanguage` of `[No paragraph style]`, InDesign's document
/// default, as a BCP 47 tag. `None` for a language with no tag here.
pub fn document_lang(document: &paged_scene::Document) -> Option<String> {
    let name = document
        .styles
        .paragraph_styles
        .get("ParagraphStyle/$ID/[No paragraph style]")
        .and_then(|s| s.applied_language.as_deref())?;
    bcp47_of(name)
}

/// A BCP 47 tag for an IDML `AppliedLanguage` (`$ID/English: USA`,
/// `Language/$ID/English%3a UK`, `$ID/de_DE_2006`).
pub fn bcp47_of(name: &str) -> Option<String> {
    let name = name.rsplit('/').next().unwrap_or(name).replace("%3a", ":");
    let lower = name.trim().to_ascii_lowercase();
    // Locale codes: `de_DE_2006` → `de-DE`.
    let mut parts = lower.split('_');
    if let (Some(lang), Some(region)) = (parts.next(), parts.next()) {
        if lang.len() == 2 && region.len() == 2 {
            return Some(format!("{lang}-{}", region.to_ascii_uppercase()));
        }
    }
    let tag = match lower.as_str() {
        "english: usa" | "english: usa legal" | "english: usa medical" => "en-US",
        "english: uk" => "en-GB",
        "english: canadian" => "en-CA",
        "german: reformed" | "german: traditional" | "german: 2006 reform" => "de-DE",
        "german: swiss" | "german: swiss 2006 reform" => "de-CH",
        "french" => "fr-FR",
        "french: canadian" => "fr-CA",
        "spanish: castilian" | "spanish" => "es-ES",
        "italian" => "it-IT",
        "dutch" | "dutch: 2005 reform" => "nl-NL",
        "portuguese" => "pt-PT",
        "portuguese: brazilian" => "pt-BR",
        "japanese" => "ja-JP",
        "danish" => "da-DK",
        "swedish" => "sv-SE",
        "norwegian: bokmal" => "nb-NO",
        "finnish" => "fi-FI",
        "polish" => "pl-PL",
        "czech" => "cs-CZ",
        "russian" => "ru-RU",
        _ => return None,
    };
    Some(tag.to_string())
}

fn wire_to_options(wire: &ExportPdfWireOptions) -> Result<ExportOptions, String> {
    let standard = match wire.standard.as_deref() {
        None => PdfStandard::Pdf17,
        Some(name) => {
            PdfStandard::from_wire_name(name).ok_or_else(|| format!("unknown standard: {name}"))?
        }
    };
    // Engine ADR 1336 — the flattener a PDF/X-1a or X-3 export runs; none
    // named, a page that holds transparency is refused.
    let flattener = match wire.flattener.as_deref() {
        None | Some("none") => None,
        Some(name) => Some(FlattenerSettings {
            kind: FlattenerKind::from_name(name)
                .ok_or_else(|| format!("unknown flattener: {name}"))?,
            preset: match wire.flattener_preset.as_deref() {
                None => FlattenerPreset::default(),
                Some(p) => FlattenerPreset::from_name(p)
                    .ok_or_else(|| format!("unknown flattener preset: {p}"))?,
            },
            text: match wire.flatten_text.as_deref() {
                None => FlattenText::default(),
                Some(t) => FlattenText::from_name(t)
                    .ok_or_else(|| format!("unknown flatten-text policy: {t}"))?,
            },
        }),
    };
    let color_policy = match wire.color_policy.as_deref() {
        None | Some("preserveNumbers") => ExportColorPolicy::PreserveNumbers,
        Some("convertToDestination") => ExportColorPolicy::ConvertToDestination,
        Some(other) => return Err(format!("unknown color policy: {other}")),
    };
    let restricted_fonts = match wire.restricted_font_policy.as_deref() {
        None | Some("outline") => RestrictedFontPolicy::Outline,
        Some("fail") => RestrictedFontPolicy::Fail,
        Some(other) => return Err(format!("unknown restricted-font policy: {other}")),
    };
    let pages = match (&wire.pages, wire.page_from, wire.page_to) {
        (Some(pages), ..) => Some(pages.iter().map(|&i| (i as usize, i as usize)).collect()),
        (None, None, None) => None,
        (None, from, to) => {
            let from = from.unwrap_or(0) as usize;
            Some(vec![(from, to.map_or(from, |to| to as usize))])
        }
    };
    let compression = match wire.image_compression.as_deref() {
        None => ImageCompression::Keep,
        Some(name) => ImageCompression::from_name(name)
            .ok_or_else(|| format!("unknown image compression: {name}"))?,
    };
    let pdf_version = match wire.pdf_version.as_deref() {
        None => None,
        Some(v) => Some(match v {
            "1.4" => (1, 4),
            "1.5" => (1, 5),
            "1.6" => (1, 6),
            "1.7" => (1, 7),
            other => return Err(format!("unknown PDF version: {other} (1.4 to 1.7)")),
        }),
    };
    if wire.jpeg_quality.is_some_and(|q| !(1..=100).contains(&q)) {
        return Err("jpegQuality is 1 to 100".into());
    }
    let destination = match wire.color_destination.as_deref() {
        None | Some("outputIntent") => ColorDestination::OutputIntent,
        Some("srgb") => ColorDestination::Srgb,
        Some(other) => {
            return Err(format!(
                "unknown color destination: {other} (outputIntent or srgb)"
            ))
        }
    };
    let rich_black = wire.rich_black.unwrap_or(false);
    if rich_black && destination != ColorDestination::Srgb {
        return Err("richBlack applies to the srgb colour destination".into());
    }
    let icc_profiles = match wire.icc_profiles.as_deref() {
        None => IccProfiles::All,
        Some(name) => IccProfiles::from_wire(name).ok_or_else(|| {
            format!("unknown ICC profile policy: {name} (all, rgb, tagged or none)")
        })?,
    };
    if wire
        .effect_dpi
        .is_some_and(|d| !(d.is_finite() && (36.0..=1200.0).contains(&d)))
    {
        return Err("effectDpi is 36 to 1200".into());
    }
    let effect_jpeg_quality = match wire.effect_compression.as_deref() {
        None | Some("zip") => None,
        Some("jpeg") => Some(wire.jpeg_quality.unwrap_or(90)),
        Some(other) => return Err(format!("unknown effect compression: {other} (zip or jpeg)")),
    };
    Ok(ExportOptions {
        bookmarks: Vec::new(),
        comments: Vec::new(),
        tagged: false,
        lang: None,
        articles: None,
        standard,
        color_policy,
        output_condition: wire.output_condition.clone(),
        pages,
        marks: MarkOptions {
            crop_marks: wire.crop_marks,
            registration_marks: wire.registration_marks,
            color_bars: wire.color_bars,
            page_info: wire.page_info,
            offset_pt: wire.marks_offset_pt.unwrap_or(0.0),
            weight_pt: 0.0, // 0 ⇒ the exporter's default hairline
        },
        bleed: BleedOptions {
            override_pt: wire.bleed_override_pt,
        },
        images: ImageOptions {
            downsample_ppi: wire.downsample_ppi,
            downsample_above_ppi: wire.downsample_above_ppi,
            gray_downsample_ppi: wire.gray_downsample_ppi,
            gray_downsample_above_ppi: wire.gray_downsample_above_ppi,
            mono_downsample_ppi: wire.mono_downsample_ppi,
            mono_downsample_above_ppi: wire.mono_downsample_above_ppi,
            compression,
            jpeg_quality: wire.jpeg_quality,
        },
        restricted_fonts,
        effect_dpi: wire.effect_dpi.unwrap_or(150.0),
        title: wire.title.clone(),
        flattener,
        pdf_version,
        font_subset_below: wire.font_subset_below,
        hyperlinks: wire.hyperlinks.unwrap_or(true),
        include_slug: wire.include_slug,
        // The document's own (the caller sets it from its
        // `TransparencyPreference`).
        blending_space: paged_model::CompositingSpace::Cmyk,
        destination,
        icc_profiles,
        effect_jpeg_quality,
        rich_black,
    })
}

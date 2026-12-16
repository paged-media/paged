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

//! Anchored (inline / above-line / custom-positioned) frame emission:
//! per-paragraph anchored TextFrames recurse into their stories,
//! anchored Rectangles emit fills and deferred images via
//! [`AnchoredImageEmit`], bounded by `MAX_ANCHORED_STORY_RECURSION`.

use super::*;

/// One image-bearing anchored Rectangle captured during the body /
/// master story pass. The post-pass in `build_document` drains
/// these and routes each through `emit_rectangle_image` with the
/// per-page + decoded caches already in scope. Made `pub` so the
/// Perf-BodyStory cache can hold these entries between rebuilds —
/// see `BodyStoryEmissionDelta`.
#[derive(Debug, Clone)]
pub struct AnchoredImageEmit {
    pub target_page: usize,
    pub place_x: f32,
    pub place_y: f32,
    pub width: f32,
    pub height: f32,
    /// Cloned so the post-pass doesn't borrow the source
    /// `AnchoredFrame` (which lives inside the parsed Story tree). We
    /// only need image_link / image_item_transform / self_id for the
    /// rectangle synthesis below, so the clone is cheap.
    pub af: paged_model::AnchoredFrame,
}

/// Hard cap on `anchored_recursion_depth`. Real-world IDMLs nest at
/// most 1–2 deep (a sidebar with an inline figure containing a caption
/// frame); 4 leaves headroom while still bounding pathological docs.
pub(super) const MAX_ANCHORED_STORY_RECURSION: u32 = 4;

/// Per-line vertical metrics of the *anchoring* line, in page-local pt,
/// expressed as the y of each named reference relative to the line's
/// baseline. The composer hands these in so the `VerticalReferencePoint`
/// resolver can place an anchored frame against the anchor line's
/// x-height / cap-height / leading-top instead of degenerating every
/// such reference to the baseline. Y grows downward, so each "above the
/// baseline" reference is the baseline minus a positive distance.
#[derive(Debug, Clone, Copy)]
pub(super) struct LineRefMetrics {
    /// `LineXHeight` — top of the lowercase x, `baseline - x_height·pt`.
    pub x_height_y: f32,
    /// `LineCapHeight` — top of the capitals, `baseline - cap_height·pt`.
    pub cap_height_y: f32,
    /// `TopOfLeading` — top of the line's leading slug,
    /// `baseline - leading_above`, where `leading_above` splits the
    /// line's leading in the font's ascent:descent proportion.
    pub top_of_leading_y: f32,
}

impl LineRefMetrics {
    /// Resolve the three reference y's from the anchor line's baseline,
    /// the head run's point size, its leading (pt), and the head font's
    /// metrics. When a metric isn't surfaced by the font (legacy faces
    /// with no OS/2 cap-height / x-height) the same em-fraction
    /// fallbacks `first_baseline_for_frame` uses keep the placement
    /// sane: cap-height 0.70 em, x-height 0.50 em. The leading split
    /// uses the font's hhea ascent:descent ratio, falling back to a
    /// 0.8/0.2 split (≈ a typical Latin face) when the descender is
    /// absent or degenerate.
    pub(super) fn resolve(
        baseline_y_pt: f32,
        point_size: f32,
        leading_pt: f32,
        metrics: Option<&FontMetrics>,
    ) -> Self {
        const CAP_HEIGHT_FALLBACK: f32 = 0.70;
        const X_HEIGHT_FALLBACK: f32 = 0.50;
        let cap = metrics
            .and_then(|m| m.cap_height)
            .unwrap_or(CAP_HEIGHT_FALLBACK);
        let xh = metrics
            .and_then(|m| m.x_height)
            .unwrap_or(X_HEIGHT_FALLBACK);
        let ascender = metrics.map(|m| m.ascender).unwrap_or(0.8);
        let descender = metrics.map(|m| m.descender).unwrap_or(0.2);
        // Split the leading in the font's ascent:descent proportion —
        // InDesign's leading model. `leading_above` is the slice of the
        // leading slug that sits above the baseline. Degenerate metrics
        // (ascender+descender ≤ 0) fall back to an 80/20 split.
        let sum = ascender + descender;
        let above_fraction = if sum > 0.0 { ascender / sum } else { 0.8 };
        let leading_above = leading_pt * above_fraction;
        Self {
            x_height_y: baseline_y_pt - xh * point_size,
            cap_height_y: baseline_y_pt - cap * point_size,
            top_of_leading_y: baseline_y_pt - leading_above,
        }
    }
}

/// One inline or above-line anchored object of a paragraph, in text
/// order. It occupies a character of its line: an inline object as a
/// glyph as wide as its visible box, an above-line one as a zero-width
/// character whose line it pushes down.
#[derive(Debug, Clone)]
pub(super) struct InlineObject {
    /// Index into the paragraph's `anchored_frames`.
    pub frame: usize,
    pub above_line: bool,
    /// The VISIBLE box, pt: the geometric box grown by half the stroke on
    /// each side. InDesign sets that box — not the path — on the baseline
    /// and at the pen (measured, `inline-objects`: a 30 × 24 box with a
    /// 0.5 pt stroke takes 30.5 pt of its line and rises 24.5 pt).
    pub width: f32,
    pub height: f32,
    /// Half the stroke: the visible box's margin around the geometric one.
    pub stroke_half: f32,
    /// `AnchorYoffset`: raises an inline object off the baseline; the
    /// space after an above-line object.
    pub y_offset: f32,
    /// `HorizontalAlignment` of an above-line object.
    pub alignment: String,
    /// Engine ADR 1090 — the object is an equation: the index of its set
    /// equation in [`InlineObjects::equations`] (`frame` is unused then).
    pub equation: Option<usize>,
}

impl InlineObject {
    /// How far the object reaches above its baseline: the visible
    /// height raised by the Y offset (an inline object only).
    pub(super) fn rise(&self) -> f32 {
        (self.height + self.y_offset).max(0.0)
    }

    /// The room an above-line object takes above its line: its height
    /// and the space after it (`AnchorSpaceAbove` is not modelled).
    pub(super) fn above_room(&self) -> f32 {
        (self.height + self.y_offset).max(0.0)
    }
}

/// Where an object's anchor character landed.
#[derive(Debug, Clone, Copy)]
pub(super) struct PlacedObject {
    pub page: usize,
    /// Page-local pt: the anchor character's x and its line's baseline.
    pub x: f32,
    pub baseline: f32,
    /// The column's left and right edges, page-local pt.
    pub column: (f32, f32),
    /// The anchor character's point size and its face's cap height (em).
    pub point_size: f32,
    pub cap_height: f32,
    /// The paint of the anchor character's text: an equation's.
    pub paint: Option<Paint>,
    /// How the line's frame turned its lines: an equation turns with them.
    pub turn: super::text_warp::Turn,
}

/// The in-line objects of the paragraph being emitted: what its lines
/// compose with, and where each one's character landed.
#[derive(Debug, Clone, Default)]
pub(super) struct InlineObjects {
    pub objects: Vec<InlineObject>,
    /// The next object a composed segment takes.
    pub next: usize,
    pub placed: Vec<Option<PlacedObject>>,
    /// Engine ADR 1090 — the paragraph's equations, set; an object whose
    /// `equation` is `Some(k)` is the k-th.
    pub equations: Vec<super::equations::SetEquation>,
}

/// `paragraph` with each anchored object's options read over its object
/// style's own (ADR 143): InDesign writes on the object only what it
/// overrides of its style. `None` when no object's style supplies any.
pub(super) fn with_style_anchoring(
    paragraph: &paged_model::Paragraph,
    styles: &paged_model::StyleSheet,
) -> Option<paged_model::Paragraph> {
    let from_style = |af: &paged_model::AnchoredFrame| {
        af.applied_object_style
            .as_deref()
            .and_then(|id| styles.object_styles.get(id))
            .and_then(|s| s.own_anchored())
            .is_some()
    };
    if !paragraph.anchored_frames.iter().any(from_style) {
        return None;
    }
    let mut out = paragraph.clone();
    for af in &mut out.anchored_frames {
        af.setting = styles.item_anchored(af.setting.as_ref(), af.applied_object_style.as_deref());
    }
    Some(out)
}

/// The page-local baseline of the laid-out line that holds the anchor of
/// `paragraph`'s `index`th anchored object, on the current frame's page.
/// `None` when that line was not set there.
fn anchor_line_baseline(
    em: &StoryEmitter,
    pages: &[BuiltPage],
    paragraph: &paged_model::Paragraph,
    index: usize,
) -> Option<f32> {
    let offset = paragraph.anchored_frame_offsets.get(index).copied()? as usize;
    let mut byte = 0usize;
    let mut chars = 0usize;
    'runs: for run in &paragraph.runs {
        for c in run.text.chars() {
            if chars == offset {
                break 'runs;
            }
            chars += 1;
            byte += c.len_utf8();
        }
    }
    let byte = byte as u32;
    let page = pages.get(*em.chain_pages.get(em.frame_idx)?)?;
    let lines = page.story_layout.iter().filter(|l| {
        l.story_id == em.current_story_id && l.cell.is_none() && l.paragraph_idx == em.paragraph_idx
    });
    lines
        .filter(|l| l.byte_range.start <= byte)
        .min_by_key(|l| {
            if byte < l.byte_range.end {
                0
            } else {
                1 + byte - l.byte_range.end
            }
        })
        .map(|l| l.baseline_y_pt)
}

fn anchored_position(af: &paged_model::AnchoredFrame) -> &str {
    af.setting
        .as_ref()
        .and_then(|s| s.anchored_position.as_deref())
        .unwrap_or("InlinePosition")
}

/// True for an object that sits in its line — inline or above the line
/// — rather than one positioned against a reference (`Custom`).
pub(super) fn sits_in_line(af: &paged_model::AnchoredFrame) -> bool {
    !matches!(anchored_position(af), "Custom" | "Anchored")
}

fn inline_object(af: &paged_model::AnchoredFrame, frame: usize) -> InlineObject {
    let stroked = af
        .stroke_color
        .as_deref()
        .is_some_and(|c| !c.ends_with("/None"));
    let stroke = if stroked {
        af.stroke_weight.unwrap_or(1.0).max(0.0)
    } else {
        0.0
    };
    let (w, h) = af
        .bounds
        .map(|b| (b.width(), b.height()))
        .unwrap_or((0.0, 0.0));
    InlineObject {
        frame,
        above_line: matches!(anchored_position(af), "AboveLine" | "AbovePosition"),
        width: w + stroke,
        height: h + stroke,
        stroke_half: stroke * 0.5,
        y_offset: af.setting.as_ref().map_or(0.0, |s| s.anchor_y_offset),
        alignment: af
            .setting
            .as_ref()
            .and_then(|s| s.horizontal_alignment.clone())
            .unwrap_or_default(),
        equation: None,
    }
}

/// A set equation as the object of its line: as wide as the equation, its
/// box standing on the baseline lowered by its descent, so it rises its
/// ascent above the baseline (engine ADR 1090).
fn equation_object(set: &super::equations::SetEquation, k: usize) -> InlineObject {
    let l = &set.layout;
    InlineObject {
        frame: usize::MAX,
        above_line: false,
        width: l.width.max(0.0),
        height: (l.ascent + l.descent).max(0.0),
        stroke_half: 0.0,
        y_offset: -l.descent.max(0.0),
        alignment: String::new(),
        equation: Some(k),
    }
}

/// `paragraph` with one [`paged_text::layout::OBJECT_REPLACEMENT`]
/// character per in-line object at its anchor (a run of its own, with
/// the attributes of the run it falls in), and the objects in text
/// order. `None` when the paragraph has no in-line object. `equations`
/// are the paragraph's set equations (engine ADR 1090), objects too; an
/// anchored frame goes before an equation at the same offset.
pub(super) fn with_object_placeholders(
    paragraph: &paged_model::Paragraph,
    equations: Vec<super::equations::SetEquation>,
) -> Option<(paged_model::Paragraph, InlineObjects)> {
    // (offset, 0 for a frame and 1 for an equation, its index).
    let mut anchors: Vec<(u32, u8, usize)> = paragraph
        .anchored_frames
        .iter()
        .enumerate()
        .filter(|(_, af)| sits_in_line(af))
        .map(|(i, _)| {
            let offset = paragraph
                .anchored_frame_offsets
                .get(i)
                .copied()
                .unwrap_or(0);
            (offset, 0, i)
        })
        .chain(equations.iter().enumerate().map(|(k, e)| (e.offset, 1, k)))
        .collect();
    if anchors.is_empty() {
        return None;
    }
    anchors.sort_unstable();
    let placeholder = |host: Option<&paged_model::CharacterRun>| paged_model::CharacterRun {
        text: paged_text::layout::OBJECT_REPLACEMENT.to_string(),
        hyperlink_source: None,
        text_variable: None,
        placeholder: None,
        ruby_flag: None,
        ruby_string: None,
        ..host.cloned().unwrap_or_default()
    };
    let mut runs = Vec::with_capacity(paragraph.runs.len() + anchors.len() * 2);
    let mut pending = anchors.iter().peekable();
    let mut pos: u32 = 0;
    for run in &paragraph.runs {
        let chars = run.text.chars().count() as u32;
        let mut rest = run.text.as_str();
        let mut at = pos;
        while let Some(&&(offset, _, _)) = pending.peek() {
            if offset >= pos + chars {
                break;
            }
            let k = (offset.max(at) - at) as usize;
            let byte = rest.char_indices().nth(k).map_or(rest.len(), |(b, _)| b);
            if byte > 0 {
                runs.push(paged_model::CharacterRun {
                    text: rest[..byte].to_string(),
                    ..run.clone()
                });
            }
            runs.push(placeholder(Some(run)));
            rest = &rest[byte..];
            at = offset.max(at);
            pending.next();
        }
        if !rest.is_empty() || chars == 0 {
            runs.push(paged_model::CharacterRun {
                text: rest.to_string(),
                ..run.clone()
            });
        }
        pos += chars;
    }
    // Anchors at (or past) the end of the text.
    for _ in pending {
        runs.push(placeholder(paragraph.runs.last()));
    }
    let objects: Vec<InlineObject> = anchors
        .iter()
        .map(|&(_, kind, i)| match kind {
            0 => inline_object(&paragraph.anchored_frames[i], i),
            _ => equation_object(&equations[i], i),
        })
        .collect();
    let placed = vec![None; objects.len()];
    // The table's character moves on past the placeholders before it (an
    // object anchored at the table's own offset goes first).
    let table_anchor = paragraph.table_anchor.map(|t| {
        t + anchors
            .iter()
            .filter(|&&(offset, _, _)| offset <= t)
            .count() as u32
    });
    Some((
        paged_model::Paragraph {
            runs,
            table_anchor,
            ..paragraph.clone()
        },
        InlineObjects {
            objects,
            next: 0,
            placed,
            equations,
        },
    ))
}

/// The visible box's top-left of a placed object, page-local pt.
///
/// Measured on InDesign 20.0.1 (`inline-objects`):
/// - an INLINE object's visible box stands at its character's x with
///   its bottom on the baseline, raised by `AnchorYoffset`;
/// - an ABOVE-LINE object aligns to the column (left / centre / right
///   edge) with its bottom `pt × (1 + cap height) / 2` above its line's
///   baseline, plus the space after it — the line is pushed down by the
///   object, so that is where InDesign leaves it (fitted on Inter, Open
///   Sans, Lora and Source Serif 4 at 10 pt, Inter at 20 pt, ±0.001 pt).
pub(super) fn placed_visible_top_left(obj: &InlineObject, at: &PlacedObject) -> (f32, f32) {
    if obj.above_line {
        let (left, right) = at.column;
        let x = match obj.alignment.as_str() {
            "CenterAlign" => (left + right - obj.width) * 0.5,
            "RightAlign" | "AwayFromBindingSide" => right - obj.width,
            _ => left,
        };
        let bottom = at.baseline - obj.y_offset - at.point_size * (1.0 + at.cap_height) * 0.5;
        (x, bottom - obj.height)
    } else {
        (at.x, at.baseline - obj.y_offset - obj.height)
    }
}

/// A Word first-fit paragraph's line, as [`line_object_shift`] needs it:
/// its auto leading as a multiple of the size (`LayoutOptions::auto_leading`)
/// and its face's `hhea` ascent in ems (`FontMetrics::hhea_ascender`).
#[derive(Debug, Clone, Copy, PartialEq)]
pub(super) struct WordLine {
    pub auto_leading: f32,
    pub ascent: f32,
}

/// An in-line object's character in a composed line: the object, the
/// glyph's cluster, and the anchor character's point size.
#[derive(Debug, Clone, Copy)]
pub(super) struct LineObject {
    pub object: usize,
    pub cluster: u32,
    pub point_size: f32,
}

/// How far a line holding `on_line` moves down, 1/64 pt — the rules
/// InDesign 20.0.1 measured on `inline-objects`:
///
/// - **Inline, auto leading:** the line's leading grows so the object's
///   top clears the previous baseline by what auto leading puts above a
///   character, `auto leading − point size` (2 pt at 10/12): the leading
///   becomes `max(text leading, rise + 0.2 × pt)`, `rise` being the
///   visible height plus the Y offset. Only the rise counts; an object
///   lowered below the baseline does not push the next line.
/// - **Inline, fixed leading:** the leading holds; the object overlaps
///   the line above.
/// - **Above line:** the line moves down by the object's height and the
///   space after it, in either leading mode.
/// - **First line of a frame** (`first`: the baseline the frame's first-
///   baseline rule gave it, and the text area's top): an inline object
///   is a glyph as tall as its rise, so the baseline is at least `top +
///   rise` (ascent rule, both leading modes); with an above-line object
///   the line sits a full leading below it, `top + room + leading`.
///
/// **Word's first-fit** (`word`, engine ADR 1016) sets a line otherwise,
/// as Word 16 answered `first-fit.word.json` (P01–P07): a line is the text's
/// ascent above the baseline and the rest of its auto-leaded line below it
/// (the descent, plus all of a 1.5-line spacing's extra), and a picture
/// replaces only the ascent. So under auto leading the line moves down by
/// `rise + auto leading − ascent` where its leading is less: 43 pt for a
/// 40 pt picture in single-spaced Courier New 10 pt (a 3 pt descent), 48.67
/// at 1.5 lines, where the InDesign rule gives 42 for both. The ascent is
/// the face's `hhea` one, Word's.
pub(super) fn line_object_shift(
    objects: &InlineObjects,
    on_line: &[LineObject],
    auto_leading: bool,
    leading_64: i32,
    first: Option<(i32, i32)>,
    word: Option<WordLine>,
) -> i32 {
    let to_64 = |pt: f32| (pt * paged_text::shape::ADVANCE_PRECISION).round() as i32;
    let mut above = 0;
    let mut rise = 0;
    let mut need = 0;
    for lo in on_line {
        let Some(o) = objects.objects.get(lo.object) else {
            continue;
        };
        if o.above_line {
            above += to_64(o.above_room());
        } else {
            rise = rise.max(to_64(o.rise()));
            let below = match word {
                Some(w) => (w.auto_leading - w.ascent) * lo.point_size,
                None => 0.2 * lo.point_size,
            };
            need = need.max(to_64(o.rise() + below));
        }
    }
    match first {
        Some((baseline, top)) if above > 0 => top + above + leading_64.max(rise) - baseline,
        Some((baseline, top)) => (top + rise - baseline).max(0),
        None if auto_leading => above + (need - leading_64).max(0),
        None => above,
    }
}

/// How far the line after a line holding `on_line` moves down for what its
/// equations reach below the baseline, 1/64 pt. Under **Word's first-fit**
/// a line holds its equations whole: Word 16 sets the line after a display
/// fraction below the fraction's denominator (measured on a generated
/// `.docx`, engine ADR 1090 amendment 3), so the depth past the part of the
/// auto-leaded line below the baseline (`auto leading − ascent`) pushes the
/// next line. Outside first-fit (InDesign's rule) and for anchored frames,
/// nothing below the baseline moves the next line.
pub(super) fn line_object_depth(
    objects: &InlineObjects,
    on_line: &[LineObject],
    word: Option<WordLine>,
) -> i32 {
    let Some(w) = word else {
        return 0;
    };
    let to_64 = |pt: f32| (pt * paged_text::shape::ADVANCE_PRECISION).round() as i32;
    on_line
        .iter()
        .filter_map(|lo| {
            let o = objects.objects.get(lo.object)?;
            if o.above_line || o.equation.is_none() {
                return None;
            }
            let depth = (-o.y_offset).max(0.0);
            let below = (w.auto_leading - w.ascent) * lo.point_size;
            Some(to_64(depth - below).max(0))
        })
        .max()
        .unwrap_or(0)
}

/// Draw the paragraph's in-line objects where their characters landed.
/// An object whose character went overset is not drawn, as in InDesign.
pub(super) fn emit_inline_objects(
    em: &mut StoryEmitter,
    paragraph: &paged_model::Paragraph,
    objects: &InlineObjects,
    pages: &mut [BuiltPage],
) {
    for (obj, placed) in objects.objects.iter().zip(&objects.placed) {
        // Engine ADR 1090 — an equation is drawn on its character's
        // baseline, in its text's paint.
        if let (Some(k), Some(at)) = (obj.equation, placed) {
            if let (Some(set), Some(page)) = (objects.equations.get(k), pages.get_mut(at.page)) {
                let paint = at.paint.unwrap_or(em.options.fallback_text_paint);
                let before = page.list.commands.len();
                super::equations::paint_equation(
                    set,
                    em.font_table,
                    (at.x, at.baseline),
                    paint,
                    &mut page.list,
                );
                // In a turned frame the equation turns with its line.
                if !at.turn.is_upright() {
                    let end = page.list.commands.len();
                    let (super::text_warp::Turn { linear, pivot }, list) =
                        (at.turn, &mut page.list);
                    list.map_transforms(before..end, |xf| {
                        super::text_frame::rotate_transform_around(xf, linear, pivot.0, pivot.1)
                    });
                }
            }
            continue;
        }
        let (Some(at), Some(af)) = (placed, paragraph.anchored_frames.get(obj.frame)) else {
            continue;
        };
        let (vx, vy) = placed_visible_top_left(obj, at);
        emit_one_anchored_frame(
            em,
            af,
            at.page,
            vx + obj.stroke_half,
            vy + obj.stroke_half,
            pages,
        );
    }
}

/// The host page's margin box, projected into page-local pt. Resolved
/// from the W0.6 `<MarginPreference>` side map (`Spread::page_margins`,
/// keyed by the page's `Self` id). `None` when the page declared no
/// margins — the `PageMargins` reference then degenerates to the page
/// edge, the pre-W1.16 behaviour.
#[derive(Debug, Clone, Copy)]
pub(super) struct PageMarginBox {
    pub left: f32,
    pub top: f32,
    pub right: f32,
    pub bottom: f32,
}

/// One object [`place_wrapping_objects`] placed before its paragraph's
/// lines: the index into the paragraph's `anchored_frames`, the page and
/// chain frame it stands in, and its page-local top-left.
#[derive(Debug, Clone, Copy)]
pub(super) struct PlacedFloat {
    pub index: usize,
    pub page: usize,
    pub frame: usize,
    pub x: f32,
    pub y: f32,
}

/// Engine ADR 1050 — a story's floats: the objects whose
/// [`paged_model::AnchoredLayout`] is set (a Word float), laid out by
/// Word's rules rather than InDesign's.
#[derive(Debug, Default)]
pub(super) struct FloatState {
    /// The paragraph about to be laid out has wrapping objects to place
    /// before its first line is composed.
    pub pending: bool,
    /// Where the current paragraph's wrapping objects were placed.
    pub placed: Vec<PlacedFloat>,
    /// The page-local boxes of the story's floats placed so far, by page,
    /// for an object that may not overlap them.
    pub boxes: Vec<(usize, paged_model::Bounds)>,
    /// Behind-text objects' commands, `(page, start, end, chain frame)`,
    /// moved under their frame's text once the story is emitted.
    pub behind: Vec<(usize, usize, usize, usize)>,
}

impl FloatState {
    fn placed_at(&self, index: usize) -> Option<PlacedFloat> {
        self.placed.iter().find(|p| p.index == index).copied()
    }

    /// `(x, y)` moved down, clear of the floats already on `page`, when
    /// `af` may not overlap them (Word's `allowOverlap="0"`: Word moves
    /// the later float below the earlier one); the box is recorded either
    /// way, so a later non-overlapping float clears this one.
    fn clear_overlap(
        &mut self,
        af: &paged_model::AnchoredFrame,
        page: usize,
        x: f32,
        mut y: f32,
    ) -> (f32, f32) {
        let (w, h) = af
            .bounds
            .map(|b| (b.width(), b.height()))
            .unwrap_or((0.0, 0.0));
        if af.layout.allow_overlap == Some(false) {
            for _ in 0..64 {
                let hit = self.boxes.iter().find(|(p, b)| {
                    *p == page && x < b.right && x + w > b.left && y < b.bottom && y + h > b.top
                });
                match hit {
                    Some((_, b)) => y = b.bottom,
                    None => break,
                }
            }
        }
        self.boxes.push((
            page,
            paged_model::Bounds {
                top: y,
                left: x,
                bottom: y + h,
                right: x + w,
            },
        ));
        (x, y)
    }
}

/// Engine ADR 1050 — whether `paragraph` holds a custom-positioned object
/// that wraps text: such objects are placed before its lines are
/// composed ([`place_wrapping_objects`]).
pub(super) fn has_wrapping_objects(paragraph: &paged_model::Paragraph) -> bool {
    paragraph
        .anchored_frames
        .iter()
        .any(|af| !sits_in_line(af) && af.layout.active_wrap().is_some())
}

/// Engine ADR 1050 — place `paragraph`'s wrapping objects before its
/// lines are composed, so the lines set after them — its own included —
/// wrap around them as Word wraps a float: each is placed against the
/// paragraph's FIRST line (`first_baseline_64`, frame-inner 1/64 pt) in
/// the frame the paragraph starts in, and its zone joins that frame's
/// wrap obstacles for the rest of the story. Its drawing waits for the
/// paragraph's end ([`emit_anchored_frames_for_paragraph`]), at the same
/// place. Runs once per paragraph ([`FloatState::pending`]).
pub(super) fn place_wrapping_objects(
    em: &mut StoryEmitter,
    paragraph: &paged_model::Paragraph,
    pages: &[BuiltPage],
    first_baseline_64: i32,
    paragraph_size: f32,
    leading_pt: f32,
    metrics: Option<&FontMetrics>,
) {
    if !std::mem::take(&mut em.floats.pending) {
        return;
    }
    let Some(&target_page) = em.chain_pages.get(em.frame_idx) else {
        return;
    };
    let frame = em.chain[em.frame_idx];
    let (ox, oy) = pages[target_page].spread_origin;
    let (_sx, sy) = frame_spread_top_left(frame.bounds, frame.item_transform);
    let baseline = sy - oy + first_baseline_64.max(0) as f32 / paged_text::shape::ADVANCE_PRECISION;
    let line_metrics = LineRefMetrics::resolve(baseline, paragraph_size, leading_pt, metrics);
    let margin_box = resolve_page_margin_box(em.document, &pages[target_page]);
    for (i, af) in paragraph.anchored_frames.iter().enumerate() {
        if sits_in_line(af) {
            continue;
        }
        let Some(wrap) = af.layout.active_wrap() else {
            continue;
        };
        let (x, y) = custom_top_left(
            em,
            af,
            pages,
            target_page,
            baseline,
            line_metrics,
            margin_box,
        );
        let (x, y) = em.floats.clear_overlap(af, target_page, x, y);
        em.floats.placed.push(PlacedFloat {
            index: i,
            page: target_page,
            frame: em.frame_idx,
            x,
            y,
        });
        let (w, h) = af
            .bounds
            .map(|b| (b.width(), b.height()))
            .unwrap_or((0.0, 0.0));
        let spread = paged_model::Bounds {
            top: y + oy,
            left: x + ox,
            bottom: y + oy + h,
            right: x + ox + w,
        };
        if let Some(shape) = float_wrap_shape(af, wrap, spread) {
            if let Some(wraps) = em.chain_wrap_rects.get_mut(em.frame_idx) {
                wraps.push(shape);
            }
        }
    }
}

/// The wrap zone of a float standing at `spread` (spread coords): its
/// custom contour (`wrap_polygon`) under a contour wrap, else the zone a
/// page item of that box would make.
fn float_wrap_shape(
    af: &paged_model::AnchoredFrame,
    wrap: paged_model::TextWrap,
    spread: paged_model::Bounds,
) -> Option<WrapShape> {
    let side = WrapSide::resolve(wrap.side, false);
    if wrap.mode == paged_model::TextWrapMode::ContourTextWrap && af.layout.wrap_polygon.len() >= 3
    {
        let points: Vec<(f32, f32)> = af
            .layout
            .wrap_polygon
            .iter()
            .map(|p| (spread.left + p[0], spread.top + p[1]))
            .collect();
        if let Some(shape) = WrapShape::from_polygon(&points, wrap.offsets[0].max(0.0), side) {
            return Some(shape);
        }
    }
    WrapSource {
        bounds: spread,
        item_transform: None,
        anchors: &[],
        subpath_starts: &[],
        subpath_open: &[],
        oval: false,
        stroke_color: af.stroke_color.as_deref(),
        stroke_weight: af.stroke_weight,
    }
    .shape(wrap, false)
}

/// Where a custom-positioned object's top-left stands, page-local pt, in
/// the current chain frame, its anchor line's baseline at `baseline_y_pt`
/// with `line_metrics`.
fn custom_top_left(
    em: &StoryEmitter,
    af: &paged_model::AnchoredFrame,
    pages: &[BuiltPage],
    target_page: usize,
    baseline_y_pt: f32,
    line_metrics: LineRefMetrics,
    margin_box: Option<PageMarginBox>,
) -> (f32, f32) {
    let frame = em.chain[em.frame_idx];
    let (ox, oy) = pages[target_page].spread_origin;
    let frame_insets = frame.inset_spacing.unwrap_or([0.0; 4]);
    let (sx, sy) = frame_spread_top_left(frame.bounds, frame.item_transform);
    let para_origin_x = sx - ox + frame_insets[1] + em.column_x_shift_pt;
    let para_origin_y = sy - oy;
    let setting = af.setting.as_ref();
    let (offset_x, offset_y) = setting
        .map(|s| (s.anchor_x_offset, s.anchor_y_offset))
        .unwrap_or((0.0, 0.0));
    let frame_w = af.bounds.map(|b| b.width()).unwrap_or(0.0);
    let frame_h = af.bounds.map(|b| b.height()).unwrap_or(0.0);
    let anchor_point = setting
        .and_then(|s| s.anchor_point.as_deref())
        .unwrap_or("BottomLeftAnchor");
    let ref_x = horizontal_reference_x(
        setting,
        para_origin_x,
        frame,
        &pages[target_page],
        em.column_x_shift_pt,
        margin_box,
    );
    let ref_y = vertical_reference_y(
        setting,
        baseline_y_pt,
        frame,
        &pages[target_page],
        para_origin_y,
        line_metrics,
        margin_box,
    );
    resolve_custom_anchor_pos(
        ref_x,
        ref_y,
        anchor_point,
        frame_w,
        frame_h,
        offset_x,
        offset_y,
    )
}

impl StoryEmitter<'_> {
    /// Engine ADR 1050 — move each behind-text float's commands to the
    /// start of its frame's command range, under the frame's text. Runs
    /// once the story is emitted, beside the other splicing post-passes;
    /// the latest range first, so an earlier one stays where it was.
    pub(super) fn apply_behind_text(&mut self, pages: &mut [BuiltPage]) {
        let mut behind = std::mem::take(&mut self.floats.behind);
        behind.sort_by_key(|&(_, s, _, _)| std::cmp::Reverse(s));
        for (page_idx, s, e, owner) in behind {
            let Some(Some((fs, _))) = self.frame_cmd_ranges.get(owner).copied() else {
                continue;
            };
            let n = e.saturating_sub(s);
            let Some(page) = pages.get_mut(page_idx) else {
                continue;
            };
            if n == 0 || fs >= s || e > page.list.commands.len() {
                continue;
            }
            // `[s, e)` to `fs`: the tail from `e` goes to `s`, which leaves
            // the block at the tail, and the block then goes to `fs`.
            let len = page.list.commands.len();
            page.list.move_tail_to(e, s);
            page.list.move_tail_to(s + (len - e), fs);
            for (j, range) in self.frame_cmd_ranges.iter_mut().enumerate() {
                if self.chain_pages.get(j).copied() != Some(page_idx) {
                    continue;
                }
                if let Some((start, end)) = range {
                    if j != owner && *start >= fs && *start < s {
                        *start += n;
                    }
                    if *end > fs && *end <= s {
                        *end += n;
                    }
                }
            }
        }
    }
}

/// Engine ADR 1050 — the custom-positioned objects of a table cell's
/// paragraph, placed against the cell as Word lays a float out in its cell
/// (`layoutInCell`): the cell's inner box (`(left, top, width)`, page-local)
/// stands for the column and the text frame, the page and its margins stay
/// the page's, and the line references are the paragraph's first line
/// (`baseline_y_pt`, page-local). A float in a cell takes no wrap and does
/// not grow its row, as in Word.
pub(super) fn emit_cell_floats(
    em: &mut StoryEmitter,
    paragraph: &paged_model::Paragraph,
    target_page: usize,
    (left, top, width): (f32, f32, f32),
    baseline_y_pt: f32,
    point_size: f32,
    pages: &mut [BuiltPage],
) {
    let page_w = pages[target_page].width_pt;
    let page_h = pages[target_page].height_pt;
    let margin_box = resolve_page_margin_box(em.document, &pages[target_page]);
    let line = LineRefMetrics::resolve(baseline_y_pt, point_size, point_size * 1.2, None);
    for af in &paragraph.anchored_frames {
        if sits_in_line(af) {
            continue;
        }
        let setting = af.setting.as_ref();
        let (w, h) = af
            .bounds
            .map(|b| (b.width(), b.height()))
            .unwrap_or((0.0, 0.0));
        let anchor_point = setting
            .and_then(|s| s.anchor_point.as_deref())
            .unwrap_or("BottomLeftAnchor");
        let (near_x, far_x) = match setting.and_then(|s| s.horizontal_reference_point.as_deref()) {
            Some("PageEdge") => (0.0, page_w),
            Some("PageMargins") => page_margin_span_h(margin_box, page_w),
            _ => (left, left + width),
        };
        let h_align = setting
            .and_then(|s| s.horizontal_alignment.as_deref())
            .unwrap_or("LeftAlign");
        let ref_x = align_in_span(near_x, far_x, h_align);
        let ref_y = match setting.and_then(|s| s.vertical_reference_point.as_deref()) {
            Some("PageEdge") => align_in_span(
                0.0,
                page_h,
                setting
                    .and_then(|s| s.vertical_alignment.as_deref())
                    .unwrap_or("TopAlign"),
            ),
            Some("PageMargins") => {
                let (t, b) = page_margin_span_v(margin_box, page_h);
                align_in_span(
                    t,
                    b,
                    setting
                        .and_then(|s| s.vertical_alignment.as_deref())
                        .unwrap_or("TopAlign"),
                )
            }
            Some("ColumnEdge") | Some("Column") | Some("TextFrame") => top,
            Some("LineXHeight") => line.x_height_y,
            Some("LineCapHeight") => line.cap_height_y,
            Some("TopOfLeading") => line.top_of_leading_y,
            _ => baseline_y_pt,
        };
        let (offset_x, offset_y) = setting
            .map(|s| (s.anchor_x_offset, s.anchor_y_offset))
            .unwrap_or((0.0, 0.0));
        let (x, y) =
            resolve_custom_anchor_pos(ref_x, ref_y, anchor_point, w, h, offset_x, offset_y);
        let before = pages[target_page].list.commands.len();
        emit_one_anchored_frame(em, af, target_page, x, y, pages);
        if af.layout.behind_text {
            let after = pages[target_page].list.commands.len();
            em.floats
                .behind
                .push((target_page, before, after, em.frame_idx));
        }
    }
}

/// Emit the paragraph's CUSTOM-positioned anchored frames (`Custom` /
/// `Anchored`), against the references their `AnchoredObjectSetting`
/// names. Inline and above-line objects sit in their lines instead and
/// are drawn by [`emit_inline_objects`].
///
/// Anchored TextFrames recurse into their story via the document's
/// frame_chain lookup; anchored Rectangles emit through
/// `emit_rectangle_into` if the parser surfaced bounds for them.
pub(super) fn emit_anchored_frames_for_paragraph(
    em: &mut StoryEmitter,
    paragraph: &paged_model::Paragraph,
    pages: &mut [BuiltPage],
    line_metrics: LineRefMetrics,
    margin_box: Option<PageMarginBox>,
    _total_stats: &mut PipelineStats,
) {
    let target_page = em.chain_pages[em.frame_idx];
    let frame = em.chain[em.frame_idx];
    let (_ox, oy) = pages[target_page].spread_origin;
    let (_sx, sy) = frame_spread_top_left(frame.bounds, frame.item_transform);
    let para_origin_y = sy - oy;
    // Paragraph baseline (page-local pt). y_cursor is in 1/64 pt
    // relative to the host frame's inner origin, so convert + add
    // the frame's spread top-left to get a page-local baseline.
    let baseline_y_pt = if em.y_cursor >= 0 {
        para_origin_y + em.y_cursor as f32 / paged_text::shape::ADVANCE_PRECISION
    } else {
        para_origin_y
    };

    for (i, af) in paragraph.anchored_frames.iter().enumerate() {
        if sits_in_line(af) {
            continue;
        }
        // Engine ADR 1050 — a wrapping object was placed before the
        // paragraph's lines; it is drawn where they wrapped around it.
        let (page, frame_idx, place_x, place_y) = match em.floats.placed_at(i) {
            Some(p) => (p.page, p.frame, p.x, p.y),
            None => {
                // An object is placed against the line holding its anchor
                // (`object-style-options` case 7, InDesign 20.0.1: its top at
                // the first line's baseline + 6 pt in a two-line paragraph),
                // not against where the paragraph ends.
                let anchor_baseline =
                    anchor_line_baseline(em, pages, paragraph, i).unwrap_or(baseline_y_pt);
                let shift = anchor_baseline - baseline_y_pt;
                let line_metrics = LineRefMetrics {
                    x_height_y: line_metrics.x_height_y + shift,
                    cap_height_y: line_metrics.cap_height_y + shift,
                    top_of_leading_y: line_metrics.top_of_leading_y + shift,
                };
                // `Custom` / `Anchored` — honour HorizontalReferencePoint
                // and VerticalReferencePoint with their alignments so the
                // frame anchors against the column / text-frame / page-
                // edge rectangles the IDML declares. IDML 14+ writes
                // `Anchored`; older docs write `Custom`.
                let (x, y) = custom_top_left(
                    em,
                    af,
                    pages,
                    target_page,
                    anchor_baseline,
                    line_metrics,
                    margin_box,
                );
                // A float (ADR 1050) keeps clear of the story's other
                // floats when it may not overlap them.
                let (x, y) = if af.layout.is_unset() {
                    (x, y)
                } else {
                    em.floats.clear_overlap(af, target_page, x, y)
                };
                (target_page, em.frame_idx, x, y)
            }
        };
        let before = pages[page].list.commands.len();
        emit_one_anchored_frame(em, af, page, place_x, place_y, pages);
        if af.layout.behind_text {
            let after = pages[page].list.commands.len();
            em.floats.behind.push((page, before, after, frame_idx));
        }
    }
}

/// Phase 5 — resolve the horizontal reference x for a `Custom`-
/// positioned anchored frame, accounting for `HorizontalReferencePoint`
/// and `HorizontalAlignment`. Returns the page-local pt x that the
/// frame's anchor corner attaches to BEFORE the AnchoredObjectSetting
/// offset and the corner-of-frame correction are applied.
///
/// Supported references:
/// - `AnchorLocation` (default): the anchor character's x. Today we
///   approximate this as the paragraph origin x (the composer doesn't
///   yet surface per-glyph advance; same limitation as InlinePosition).
/// - `ColumnEdge`: the paragraph's column left edge.
/// - `TextFrame`: the host text frame's spread-projected left edge,
///   page-local.
/// - `PageMargins`: the page's margin box left/right, from the W0.6
///   `<MarginPreference>` side map. Falls back to the page edge when the
///   host page declared no margins.
/// - `PageEdge`: the page bounds.
///
/// `HorizontalAlignment` shifts the resolved x by the reference
/// rectangle's width: `LeftAlign` keeps the left, `CenterAlign`
/// centers, `RightAlign` snaps to the right.
fn horizontal_reference_x(
    setting: Option<&paged_model::AnchoredObjectSetting>,
    para_origin_x: f32,
    frame: &paged_model::TextFrame,
    page: &BuiltPage,
    column_x_shift_pt: f32,
    margin_box: Option<PageMarginBox>,
) -> f32 {
    let _ = column_x_shift_pt;
    let reference = setting
        .and_then(|s| s.horizontal_reference_point.as_deref())
        .unwrap_or("AnchorLocation");
    let alignment = setting
        .and_then(|s| s.horizontal_alignment.as_deref())
        .unwrap_or("LeftAlign");
    let frame_spread_bounds = transform_bounds(frame.bounds, frame.item_transform);
    let (ref_left, ref_right) = match reference {
        "AnchorLocation" => (para_origin_x, para_origin_x),
        "ColumnEdge" => {
            // Column edges = the paragraph's effective text box; for
            // single-column frames that's the inset-adjusted frame.
            let insets = frame.inset_spacing.unwrap_or([0.0; 4]);
            let (sx, _sy) = (frame_spread_bounds.left, frame_spread_bounds.top);
            let left_page = sx - page.spread_origin.0 + insets[1];
            let width = (frame_spread_bounds.right - frame_spread_bounds.left).max(0.0)
                - insets[1]
                - insets[3];
            (left_page, left_page + width)
        }
        "TextFrame" => {
            let left = frame_spread_bounds.left - page.spread_origin.0;
            let right = frame_spread_bounds.right - page.spread_origin.0;
            (left, right)
        }
        // PageMargins resolves against the parsed margin box; absent
        // margins degenerate to the page edge.
        "PageMargins" => page_margin_span_h(margin_box, page.width_pt),
        "PageEdge" => (0.0, page.width_pt),
        _ => (para_origin_x, para_origin_x),
    };
    align_in_span(ref_left, ref_right, alignment)
}

/// Horizontal `[near, far]` span for the `PageMargins` reference: the
/// margin box's left/right when the page declared margins, else the page
/// edge `[0, page_width]`. Pure so the margins-vs-page-edge divergence is
/// unit-testable without a `BuiltPage`.
fn page_margin_span_h(margin_box: Option<PageMarginBox>, page_width: f32) -> (f32, f32) {
    match margin_box {
        Some(m) => (m.left, m.right),
        None => (0.0, page_width),
    }
}

/// Vertical analogue of [`page_margin_span_h`].
fn page_margin_span_v(margin_box: Option<PageMarginBox>, page_height: f32) -> (f32, f32) {
    match margin_box {
        Some(m) => (m.top, m.bottom),
        None => (0.0, page_height),
    }
}

/// Pure alignment selection within a `[near, far]` reference span,
/// shared by the horizontal and vertical reference resolvers. Maps an
/// IDML `HorizontalAlignment` / `VerticalAlignment` token to the point
/// in the span the frame's anchor corner attaches to:
/// - `CenterAlign` ⇒ the span's midpoint,
/// - `RightAlign` / `BottomAlign` / `AwayFromBindingSide` ⇒ the far edge,
/// - everything else (`LeftAlign`, `TopAlign`, `TextAlign`,
///   `ToBindingSide`, unknown) ⇒ the near edge.
///
/// `BottomAlign` and `RightAlign` are spelled differently in the two
/// axes but both mean "far edge"; accepting both keeps this one
/// function usable for either axis.
fn align_in_span(near: f32, far: f32, alignment: &str) -> f32 {
    match alignment {
        "CenterAlign" => (near + far) * 0.5,
        "RightAlign" | "BottomAlign" | "AwayFromBindingSide" => far,
        _ => near,
    }
}

/// Phase 5 — vertical analogue of [`horizontal_reference_x`]. Maps
/// `VerticalReferencePoint` + `VerticalAlignment` to the y the frame's
/// anchor corner sits against.
///
/// Supported references:
/// - `LineBaseline` (default): the anchor line's baseline.
/// - `LineXHeight`: the anchor line's x-height (top of the lowercase x).
/// - `LineCapHeight`: the anchor line's cap-height (top of the capitals).
/// - `TopOfLeading`: the top of the anchor line's leading slug.
///   All three come from the head font's metrics threaded in as
///   [`LineRefMetrics`]; each is a zero-width span at its y (anchoring
///   against a horizontal text line, not a rectangle).
/// - `Column`: the host text frame's top (≈ column top).
/// - `TextFrame`: the host text frame's top.
/// - `PageMargins`: the page's margin box top/bottom, from the W0.6
///   `<MarginPreference>` side map; falls back to the page edge when the
///   host page declared no margins.
/// - `PageEdge`: page bounds.
fn vertical_reference_y(
    setting: Option<&paged_model::AnchoredObjectSetting>,
    baseline_y_pt: f32,
    frame: &paged_model::TextFrame,
    page: &BuiltPage,
    para_origin_y: f32,
    line_metrics: LineRefMetrics,
    margin_box: Option<PageMarginBox>,
) -> f32 {
    let _ = para_origin_y;
    let reference = setting
        .and_then(|s| s.vertical_reference_point.as_deref())
        .unwrap_or("LineBaseline");
    let alignment = setting
        .and_then(|s| s.vertical_alignment.as_deref())
        .unwrap_or("TopAlign");
    let frame_spread_bounds = transform_bounds(frame.bounds, frame.item_transform);
    let (ref_top, ref_bottom) = match reference {
        "LineBaseline" => (baseline_y_pt, baseline_y_pt),
        // The three line-relative references resolve against the anchor
        // line's real metrics now (degenerate spans — a text line has no
        // height to align within, so near == far).
        "LineXHeight" => (line_metrics.x_height_y, line_metrics.x_height_y),
        "LineCapHeight" => (line_metrics.cap_height_y, line_metrics.cap_height_y),
        "TopOfLeading" => (line_metrics.top_of_leading_y, line_metrics.top_of_leading_y),
        "Column" | "TextFrame" => {
            let top = frame_spread_bounds.top - page.spread_origin.1;
            let bottom = frame_spread_bounds.bottom - page.spread_origin.1;
            (top, bottom)
        }
        // PageMargins resolves against the parsed margin box; absent
        // margins degenerate to the page edge.
        "PageMargins" => page_margin_span_v(margin_box, page.height_pt),
        "PageEdge" => (0.0, page.height_pt),
        _ => (baseline_y_pt, baseline_y_pt),
    };
    align_in_span(ref_top, ref_bottom, alignment)
}

/// Vertical offset from an anchored frame's top to the reference
/// edge / center named by `anchor_point`. Returns `0` for any
/// `Top*Anchor` (frame's top at the anchor's y), `h/2` for any
/// `*CenterAnchor`, and `h` for any `Bottom*Anchor` / unknown values
/// (frame's bottom at the anchor's y — the legacy default that
/// matched the original anchored-frame placement).
fn anchor_vertical_corner_offset(anchor_point: &str, h: f32) -> f32 {
    match anchor_point {
        "TopLeftAnchor" | "TopCenterAnchor" | "TopRightAnchor" => 0.0,
        "LeftCenterAnchor" | "CenterAnchor" | "RightCenterAnchor" => h * 0.5,
        // Bottom* and unknown values fall through to the legacy
        // bottom-anchored placement (frame's bottom at the anchor y).
        _ => h,
    }
}

/// Horizontal analogue of [`anchor_vertical_corner_offset`]: the
/// offset from an anchored frame's left edge to the column of the
/// named `anchor_point`. `0` for any `*LeftAnchor` (frame's left at
/// the anchor x), `w/2` for any `*CenterAnchor` / `CenterAnchor`, and
/// `w` for any `*RightAnchor` (frame's right at the anchor x). Unknown
/// values default to `0` (left-anchored) — the conservative choice
/// that leaves the frame at the reference x rather than off to the
/// left of it.
fn anchor_horizontal_corner_offset(anchor_point: &str, w: f32) -> f32 {
    match anchor_point {
        "TopRightAnchor" | "RightCenterAnchor" | "BottomRightAnchor" => w,
        "TopCenterAnchor" | "CenterAnchor" | "BottomCenterAnchor" => w * 0.5,
        // Left* and unknown values keep the frame's left edge on the
        // anchor x.
        _ => 0.0,
    }
}

/// Pure placement math for a `Custom` / `Anchored` frame: given a
/// resolved reference rectangle (in page-local pt), the named anchor
/// corner, the frame's size, and the X/Y offsets, return the frame's
/// top-left. This is exactly the composition the Custom branch of
/// [`emit_anchored_frames_for_paragraph`] performs once the reference
/// rect has been projected and the alignment applied — factored out so
/// the reference-point math is unit-testable without a `BuiltPage` /
/// `TextFrame`.
///
/// `ref_x` / `ref_y` are the post-alignment reference point (the
/// output of [`align_in_span`] on each axis); `anchor_point` selects
/// which corner of the frame attaches there; `(w, h)` is the frame's
/// size; `(offset_x, offset_y)` are the `AnchorXoffset` /
/// `AnchorYoffset` nudges.
fn resolve_custom_anchor_pos(
    ref_x: f32,
    ref_y: f32,
    anchor_point: &str,
    w: f32,
    h: f32,
    offset_x: f32,
    offset_y: f32,
) -> (f32, f32) {
    let dx = anchor_horizontal_corner_offset(anchor_point, w);
    let dy = anchor_vertical_corner_offset(anchor_point, h);
    (ref_x + offset_x - dx, ref_y + offset_y - dy)
}

/// Emit a single anchored frame (or recurse through a Group). Splits
/// out of `emit_anchored_frames_for_paragraph` so anchored Groups can
/// reuse the same placement logic for each child without duplicating
/// the position-resolution preamble.
///
/// `place_x` / `place_y` are the page-local pt coordinates of the
/// frame's top-left as resolved from the AnchoredObjectSetting
/// (InlinePosition / AbovePosition / Custom). For Group children, the
/// caller offsets these by the child's bounds delta within the group.
pub(super) fn emit_one_anchored_frame(
    em: &mut StoryEmitter,
    af: &paged_model::AnchoredFrame,
    target_page: usize,
    place_x: f32,
    place_y: f32,
    pages: &mut [BuiltPage],
) {
    let frame_w = af.bounds.map(|b| b.width()).unwrap_or(0.0);
    let frame_h = af.bounds.map(|b| b.height()).unwrap_or(0.0);
    match af.frame_kind {
        paged_model::AnchoredFrameKind::Rectangle | paged_model::AnchoredFrameKind::TextFrame => {
            // Rectangles AND TextFrames render the frame's box +
            // fill / stroke through the same `emit_rectangle_into`
            // pipeline used by spread-level Rectangles. TextFrames
            // additionally host a story; the story-recursion layer
            // is queued (anchored.idml's TextFrame variants ship
            // FillColor=Color/Paper which makes the frame visible
            // even without the inner text). The synthesizer below
            // bakes the page-local placement into a Rectangle whose
            // bounds sit in spread coords so `frame_outer_transform`
            // unwinds back to the right page-local position.
            // A picture frame with a look (engine ADR 1045) paints its body
            // in the picture pass, around its picture, so its opacity,
            // blend mode and effects take the picture in: see
            // `emit_anchored_rect_image`.
            if frame_w > 0.0 && frame_h > 0.0 && !paints_with_picture(af) {
                emit_anchored_rect_via_pipeline(
                    em,
                    af,
                    target_page,
                    place_x,
                    place_y,
                    frame_w,
                    frame_h,
                    pages,
                );
            }
            // Capture image-bearing anchored Rectangles (incl. Group
            // children). Rendering routes through the per-page +
            // decoded-image caches owned by `build_document`, so
            // we record placement here and the post-pass replays via
            // `emit_rectangle_image`. Anchored TextFrames don't carry
            // an `image_link` (the parser only sets it for Rectangles
            // / Groups), but the guard is symmetric for safety.
            if has_picture(af) && frame_w > 0.0 && frame_h > 0.0 {
                em.anchored_image_queue.push(AnchoredImageEmit {
                    target_page,
                    place_x,
                    place_y,
                    width: frame_w,
                    height: frame_h,
                    af: af.clone(),
                });
            }
            if matches!(af.frame_kind, paged_model::AnchoredFrameKind::TextFrame) {
                if let Some(story_id) = af.parent_story.as_deref() {
                    if frame_w > 0.0 && frame_h > 0.0 {
                        emit_anchored_textframe_story(
                            em,
                            af,
                            story_id,
                            target_page,
                            place_x,
                            place_y,
                            frame_w,
                            frame_h,
                            pages,
                        );
                    }
                }
            }
        }
        paged_model::AnchoredFrameKind::Group => {
            // Recurse through the group's children. The group's own
            // ItemTransform (typically a pure translate of the form
            // `[1 0 0 1 tx ty]`) shifts every child by `(tx, ty)` in
            // page-local pt. Each child's `bounds.left` /
            // `bounds.top` are relative to the group's inner-coord
            // origin; we offset by the difference between the
            // child's and the group's `bounds` so the children land
            // at the right spot inside the group's placement rect.
            // Image-link emission for Group children is deferred —
            // the per-page image cache lives outside StoryEmitter.
            let (group_tx, group_ty) = af
                .item_transform
                .map(|m| (m[4], m[5]))
                .unwrap_or((0.0, 0.0));
            let (group_bx, group_by) = af.bounds.map(|b| (b.left, b.top)).unwrap_or((0.0, 0.0));
            for child in &af.children {
                // Child's offset within the group's inner coord
                // system is `child.bounds.{left,top} - group.bounds.{left,top}`.
                // Plus the child's own item_transform (translate
                // component) and the group's item_transform.
                let (child_bx, child_by) =
                    child.bounds.map(|b| (b.left, b.top)).unwrap_or((0.0, 0.0));
                let (child_tx, child_ty) = child
                    .item_transform
                    .map(|m| (m[4], m[5]))
                    .unwrap_or((0.0, 0.0));
                let child_place_x = place_x + group_tx + child_tx + (child_bx - group_bx);
                let child_place_y = place_y + group_ty + child_ty + (child_by - group_by);
                emit_one_anchored_frame(
                    em,
                    child,
                    target_page,
                    child_place_x,
                    child_place_y,
                    pages,
                );
            }
        }
    }
}

/// Synthesize a Rectangle for an anchored frame placed at
/// `(place_x, place_y)` page-local pt with size `(w, h)` and route it
/// through `emit_rectangle_into` so fill / stroke / drop-shadow
/// modules emit identically to a spread-level Rectangle. The
/// synthetic Rectangle's bounds sit in spread coords (page-local +
/// spread_origin) so `frame_outer_transform` produces a translate of
/// `-spread_origin` and lands the geometry back on `(place_x, place_y)`.
fn emit_anchored_rect_via_pipeline(
    em: &StoryEmitter,
    af: &paged_model::AnchoredFrame,
    target_page: usize,
    place_x: f32,
    place_y: f32,
    w: f32,
    h: f32,
    pages: &mut [BuiltPage],
) {
    let (ox, oy) = pages[target_page].spread_origin;
    let bounds = paged_model::Bounds {
        top: place_y + oy,
        left: place_x + ox,
        bottom: place_y + oy + h,
        right: place_x + ox + w,
    };
    let synthetic = synthetic_rectangle(af, bounds, false);
    // A shape whose outline paints as a path item's does (its preset's
    // shaded faces, Office's line ends) is the Polygon of that outline.
    if let Some(poly) = synthetic_path_item(af, &synthetic) {
        super::text_path::emit_polygon_into(
            &mut pages[target_page],
            &poly,
            em.document,
            em.palette,
            em.options.fallback_frame_fill,
            em.color_ctx,
            &mut |_: &mut BuiltPage| {},
            &mut |_: &mut BuiltPage| {},
        );
        return;
    }
    // `emit_rectangle_into` increments `page.stats.frames` internally.
    // An anchored frame's picture paints in its own pass (see
    // `emit_anchored_rect_image`).
    emit_rectangle_into(
        &mut pages[target_page],
        &synthetic,
        em.document,
        em.palette,
        em.options.fallback_frame_fill,
        em.color_ctx,
        None,
        &mut |_: &mut BuiltPage| {},
        &mut |_: &mut BuiltPage| {},
    );
}

/// Image-emit pass for an anchored Rectangle whose `image_link` is
/// populated. Synthesises a Rectangle in spread coords (mirroring
/// `emit_anchored_rect_via_pipeline`'s placement math, plus the
/// image fields the parent helper drops) and hands it to
/// `emit_rectangle_image` so the per-page + decoded-image caches in
/// `build_document`'s scope are reused.
///
/// The image stamps *on top* of the rectangle's own fill / stroke
/// emitted earlier by the body / master story pass — same z-order
/// as a spread-level Rectangle whose `<Image>` child overlays the
/// rectangle's solid fill.
///
/// A picture frame with a look (engine ADR 1045: an opacity, a blend
/// mode, an effect, a target setting) is painted WHOLE here instead —
/// its fill, picture and stroke as one run through `emit_rectangle_into`,
/// the picture as the run's content — so the look takes the picture in,
/// as a free frame's does (ADR 203, ADR 1008). Its body was not drawn in
/// the story pass ([`paints_with_picture`]).
#[allow(clippy::too_many_arguments)]
pub(super) fn emit_anchored_rect_image(
    page: &mut BuiltPage,
    af: &paged_model::AnchoredFrame,
    place_x: f32,
    place_y: f32,
    w: f32,
    h: f32,
    options: &PipelineOptions,
    look: AnchoredLook<'_>,
    page_image_cache: &mut HashMap<String, paged_compose::ImageId>,
    decoded_cache: &mut HashMap<String, paged_compose::DecodedImage>,
) {
    let (ox, oy) = page.spread_origin;
    let bounds = paged_model::Bounds {
        top: place_y + oy,
        left: place_x + ox,
        bottom: place_y + oy + h,
        right: place_x + ox + w,
    };
    let mut synthetic = synthetic_rectangle(af, bounds, true);
    // An anchored frame's `<Image>` keeps no metadata of its own here: it
    // follows the document's Color Settings.
    let rendering = image_rendering(options, None);
    if !paints_with_picture(af) {
        emit_rectangle_image(
            page,
            &synthetic,
            options,
            page_image_cache,
            decoded_cache,
            None,
            rendering,
        );
        return;
    }
    // A picture frame with neither a fill nor a stroke paints only its
    // picture, so its object shadow is cast by the picture (a Word or
    // Office picture's shadow): stamped under the picture's box, inside
    // the object's group. The outline-cast object shadow finds nothing to
    // cast from on such a frame. A stored stack draws its own shadow.
    let bare = frame_fill_is_transparent(synthetic.fill_color.as_deref())
        && !frame_stroke_is_visible(
            synthetic.stroke_color.as_deref(),
            synthetic.stroke_weight.unwrap_or(0.0),
        )
        && synthetic.effect_stack.is_empty();
    let object_shadow = if bare {
        synthetic.drop_shadow.take()
    } else {
        None
    };
    let shadow = resolve_frame_shadow(
        synthetic
            .content_drop_shadow
            .as_ref()
            .or(object_shadow.as_ref()),
        None,
        look.palette,
        look.color_ctx,
    );
    emit_rectangle_into(
        page,
        &synthetic,
        look.document,
        look.palette,
        options.fallback_frame_fill,
        look.color_ctx,
        None,
        &mut |page: &mut BuiltPage| {
            emit_rectangle_image(
                page,
                &synthetic,
                options,
                page_image_cache,
                decoded_cache,
                shadow,
                rendering,
            )
        },
        &mut |_: &mut BuiltPage| {},
    );
}

/// What the picture pass needs to paint a whole anchored frame.
#[derive(Clone, Copy)]
pub(super) struct AnchoredLook<'a> {
    pub document: &'a Document,
    pub palette: &'a Graphic,
    pub color_ctx: ColorCtx<'a>,
}

/// Whether an anchored frame places a picture: a link, or its own
/// embedded bytes (engine ADR 1313).
pub(super) fn has_picture(af: &paged_model::AnchoredFrame) -> bool {
    af.image_link.is_some() || af.image_bytes.is_some()
}

/// Whether an anchored frame paints its body in the picture pass: it
/// places a picture and carries a look the picture must be inside of
/// (engine ADR 1045). A frame without a look keeps the two passes, and
/// so its display list, exactly as before.
pub(super) fn paints_with_picture(af: &paged_model::AnchoredFrame) -> bool {
    has_picture(af)
        && matches!(af.frame_kind, paged_model::AnchoredFrameKind::Rectangle)
        && af.has_transparency()
}

/// The rectangle an anchored frame paints as, its bounds in spread
/// coordinates: the anchored frame's own paint and look (engine ADR 1045:
/// the free frames' fields, copied), and its picture when `with_image`.
/// An anchored frame's turn, as its placed frame's `item_transform`: the
/// linear part of the frame's own `item_transform` (a rotation, a shear, a
/// flip) about the centre of `bounds`, the box it was placed in (spread
/// pt). The placement put the unturned box; Word and Office turn a shape
/// about its centre, its extent and position being the unturned box's.
/// `None` for an upright frame. The translation of the frame's own
/// `item_transform` is not used: placement is the anchor's.
pub(super) fn anchored_turn(
    af: &paged_model::AnchoredFrame,
    bounds: paged_model::Bounds,
) -> Option<[f32; 6]> {
    let m = af.item_transform?;
    let [a, b, c, d] = [m[0], m[1], m[2], m[3]];
    let upright =
        (a - 1.0).abs() < 1e-5 && b.abs() < 1e-5 && c.abs() < 1e-5 && (d - 1.0).abs() < 1e-5;
    if upright {
        return None;
    }
    let (cx, cy) = (
        (bounds.left + bounds.right) * 0.5,
        (bounds.top + bounds.bottom) * 0.5,
    );
    Some([a, b, c, d, cx - a * cx - c * cy, cy - b * cx - d * cy])
}

fn synthetic_rectangle(
    af: &paged_model::AnchoredFrame,
    bounds: paged_model::Bounds,
    with_image: bool,
) -> Rectangle {
    Rectangle {
        self_id: af.self_id.clone(),
        bounds,
        item_transform: anchored_turn(af, bounds),
        fill_color: af.fill_color.clone(),
        fill_tint: af.fill_tint,
        stroke_color: af.stroke_color.clone(),
        stroke_weight: af.stroke_weight,
        drop_shadow: af.drop_shadow.clone(),
        stroke_drop_shadow: af.stroke_drop_shadow.clone(),
        fill_transparency: af.fill_transparency.clone(),
        stroke_transparency: af.stroke_transparency.clone(),
        content_transparency: af.content_transparency.clone(),
        fill_drop_shadow: af.fill_drop_shadow.clone(),
        content_drop_shadow: af.content_drop_shadow.clone(),
        image_link: af.image_link.clone().filter(|_| with_image),
        has_image_element: with_image && has_picture(af),
        has_inline_pdf: false,
        has_inline_eps: false,
        placed_pdf: None,
        // The picture's placement is in the frame's own box, as the
        // frame's `bounds` are; the box now sits where the anchored pass
        // put it, so the placement moves with it (engine ADR 1045,
        // amendment 2026-11-02), as the gradient start below does.
        image_item_transform: af.image_item_transform.filter(|_| with_image).map(
            |[a, b, c, d, e, f]| {
                [
                    a,
                    b,
                    c,
                    d,
                    e + bounds.left - af_left(af),
                    f + bounds.top - af_top(af),
                ]
            },
        ),
        // The embedded lane (engine ADR 1313): bytes win over the link,
        // as on a free frame (Q-03).
        image_bytes: af.image_bytes.clone().filter(|_| with_image),
        image_clip: None,
        applied_object_style: af.applied_object_style.clone(),
        text_wrap: None,
        frame_fitting: af.frame_fitting.clone().filter(|_| with_image),
        stroke_type: af.stroke_type.clone(),
        stroke_gap_color: None,
        stroke_gap_tint: None,
        stroke_dash: af.stroke_dash.clone(),
        stroke_alignment: af.stroke_alignment.clone(),
        end_cap: af.end_cap.clone(),
        end_join: af.end_join.clone(),
        miter_limit: af.miter_limit,
        item_layer: None,
        corner_radius: None,
        corner_option: None,
        corners: Default::default(),
        is_anchored: true,
        opacity: af.opacity,
        blend_mode: af.blend_mode.clone(),
        effects: af.effects.clone(),
        effect_stack: af.effect_stack.clone(),
        appearance: Vec::new(),
        gradient_fill_angle: af.gradient_fill_angle,
        // Without a `GradientFillStart` / `Length` of its own the ramp
        // takes InDesign's default placement — bottom-left corner, the
        // frame's width — which `gradient-geometry` case 27 measures. A
        // start is in the frame's inner coordinates, which for a frame
        // placed by the anchored pass are its own box from (0, 0): moved
        // with the box onto the page.
        gradient_fill_length: af.gradient_fill_length,
        gradient_fill_start: af
            .gradient_fill_start
            .map(|[x, y]| [bounds.left + x - af_left(af), bounds.top + y - af_top(af)]),
        gradient_stroke_angle: None,
        gradient_stroke_length: None,
        gradient_stroke_mode: paged_model::StrokeGradientMode::Within,
        text_paths: Vec::new(),
        // Anchored frames don't currently carry overprint attrs in our
        // AnchoredFrame mirror; default to knockout (the IDML default).
        overprint_fill: false,
        overprint_stroke: false,
        nonprinting: false,
        visible: true,
        locked: false,
        // Engine ADR 1050, amendment 2026-11-08: an outline of the frame's
        // own box, moved with the box onto the page.
        anchors: af
            .anchors
            .iter()
            .map(|a| paged_model::PathAnchor {
                anchor: (a.anchor.0 + bounds.left, a.anchor.1 + bounds.top),
                left: (a.left.0 + bounds.left, a.left.1 + bounds.top),
                right: (a.right.0 + bounds.left, a.right.1 + bounds.top),
            })
            .collect(),
        subpath_starts: af.subpath_starts.clone(),
        subpath_open: af.subpath_open.clone(),
        fill_rule: paged_model::FillRule::NonZero,
        // Engine ADR 1037, amendment 2026-11-11: the picture's filter stack.
        image_adjustments: af.image_adjustments.clone(),
        media: None,
        fill_mesh: None,
        pattern_transform: None,
    }
}

/// Engine ADR 1096 (amendment 1) and ADR 1093 (amendment 3) — an anchored
/// shape whose outline paints as a path item's: one with Office's line
/// ends, or a live preset with shaded faces or stroke-only contours. It is
/// the Polygon of the synthetic rectangle `r` (its look, its outline on the
/// page), with the frame's preset moved with the outline and its heads.
/// `None` for every other anchored frame, which paints as the rectangle.
fn synthetic_path_item(
    af: &paged_model::AnchoredFrame,
    r: &Rectangle,
) -> Option<paged_model::Polygon> {
    if r.anchors.is_empty() {
        return None;
    }
    let (dx, dy) = (r.bounds.left - af_left(af), r.bounds.top - af_top(af));
    let preset = af.preset.clone().map(|mut p| {
        p.frame[0] += dx;
        p.frame[1] += dy;
        p
    });
    let heads = af.start_office_head.is_some() || af.end_office_head.is_some();
    let faces = super::text_path::preset_faces(
        preset.as_ref(),
        &r.anchors,
        &r.subpath_starts,
        &r.subpath_open,
    )
    .is_some();
    if !heads && !faces {
        return None;
    }
    let nearest = |h: Option<paged_model::OfficeLineEnd>| {
        h.map_or(paged_model::ArrowheadType::None, |h| h.nearest_arrowhead())
    };
    let mut p = paged_model::Polygon::new(r.self_id.clone().unwrap_or_default(), r.bounds);
    p.item_transform = r.item_transform;
    p.fill_color = r.fill_color.clone();
    p.fill_tint = r.fill_tint;
    p.stroke_color = r.stroke_color.clone();
    p.stroke_weight = r.stroke_weight;
    p.stroke_type = r.stroke_type.clone();
    p.stroke_alignment = r.stroke_alignment.clone();
    p.stroke_dash = r.stroke_dash.clone();
    p.end_cap = r.end_cap.clone();
    p.end_join = r.end_join.clone();
    p.miter_limit = r.miter_limit;
    p.drop_shadow = r.drop_shadow.clone();
    p.effects = r.effects.clone();
    p.effect_stack = r.effect_stack.clone();
    p.fill_transparency = r.fill_transparency.clone();
    p.stroke_transparency = r.stroke_transparency.clone();
    p.content_transparency = r.content_transparency.clone();
    p.fill_drop_shadow = r.fill_drop_shadow.clone();
    p.content_drop_shadow = r.content_drop_shadow.clone();
    p.opacity = r.opacity;
    p.blend_mode = r.blend_mode.clone();
    p.applied_object_style = r.applied_object_style.clone();
    p.gradient_fill_angle = r.gradient_fill_angle;
    p.gradient_fill_length = r.gradient_fill_length;
    p.gradient_fill_start = r.gradient_fill_start;
    p.anchors = r.anchors.clone();
    p.subpath_starts = r.subpath_starts.clone();
    p.subpath_open = r.subpath_open.clone();
    p.fill_rule = r.fill_rule;
    p.start_office_head = af.start_office_head;
    p.end_office_head = af.end_office_head;
    p.start_arrow = nearest(af.start_office_head);
    p.end_arrow = nearest(af.end_office_head);
    p.preset = preset;
    Some(p)
}

/// The left and top of an anchored frame's own box (its `bounds` in its
/// inner coordinates; 0 without one).
fn af_left(af: &paged_model::AnchoredFrame) -> f32 {
    af.bounds.map_or(0.0, |b| b.left)
}

fn af_top(af: &paged_model::AnchoredFrame) -> f32 {
    af.bounds.map_or(0.0, |b| b.top)
}

/// Flow the story referenced by an anchored TextFrame into the
/// placed rectangle. Synthesises a single-frame chain whose `bounds`
/// sit in spread coords (so `frame_outer_transform` produces a
/// `-spread_origin` translate that lands the geometry on
/// `(place_x, place_y)`), then runs the existing per-paragraph emit
/// loop on a fresh sub-`StoryEmitter`. The sub-emitter inherits the
/// parent's document / palette / font_table / cmyk / hyphenator
/// borrows so no extra plumbing is needed.
///
/// Recursion is bounded by [`MAX_ANCHORED_STORY_RECURSION`]: an
/// anchored TextFrame inside an anchored TextFrame is fine, but a
/// pathological cycle (anchored TextFrame whose story re-references
/// itself) is short-circuited with a `tracing::warn!`.
///
/// Inset spacing on the synthetic frame is `[0; 4]` because parsed
/// `AnchoredFrame` records don't carry `<TextFramePreference
/// InsetSpacing>` — anchored frames in real-world IDMLs typically
/// rely on the ObjectStyle cascade for insets, which the renderer's
/// `emit_text_frame_into` pre-pass already drew the box from. The
/// inner story flows edge-to-edge inside the frame's bounds.
pub(super) fn emit_anchored_textframe_story<'a>(
    em: &mut StoryEmitter<'a>,
    af: &paged_model::AnchoredFrame,
    story_id: &str,
    target_page: usize,
    place_x: f32,
    place_y: f32,
    w: f32,
    h: f32,
    pages: &mut [BuiltPage],
) {
    if em.anchored_recursion_depth >= MAX_ANCHORED_STORY_RECURSION {
        tracing::warn!(
            target: "paged_renderer::pipeline",
            depth = em.anchored_recursion_depth,
            story_id = story_id,
            "anchored TextFrame recursion depth cap hit; skipping inner story"
        );
        return;
    }
    let Some(parsed) = em.document.stories.iter().find(|s| s.self_id == story_id) else {
        return;
    };
    // Build the synthetic TextFrame's bounds in spread coords. The
    // sub-emitter's per-line walk transforms `bounds` through the
    // (None) item_transform and subtracts the page's spread_origin —
    // the shape of `emit_anchored_rect_via_pipeline` for fill /
    // stroke, but here driving the StoryEmitter rather than
    // `emit_rectangle_into`.
    let (ox, oy) = pages[target_page].spread_origin;
    let bounds = paged_model::Bounds {
        top: place_y + oy,
        left: place_x + ox,
        bottom: place_y + oy + h,
        right: place_x + ox + w,
    };
    let synthetic = TextFrame {
        self_id: af.self_id.clone(),
        parent_story: Some(story_id.to_string()),
        bounds,
        // A turned box turns its text with it, about the box's centre.
        item_transform: anchored_turn(af, bounds),
        fill_color: None,
        fill_tint: None,
        stroke_color: None,
        stroke_weight: None,
        stroke_type: None,
        stroke_gap_color: None,
        stroke_gap_tint: None,
        stroke_dash: Vec::new(),
        stroke_alignment: None,
        drop_shadow: None,
        stroke_drop_shadow: None,
        fill_transparency: None,
        stroke_transparency: None,
        content_transparency: None,
        fill_drop_shadow: None,
        content_drop_shadow: None,
        next_text_frame: None,
        // Engine ADR 1050 — a Word text box's own insets and vertical
        // alignment; an IDML anchored frame states none here.
        vertical_justification: af
            .layout
            .vertical_justification
            .as_deref()
            .and_then(paged_model::VerticalJustification::from_idml),
        first_baseline_offset: None,
        minimum_first_baseline_offset: None,
        inset_spacing: af.layout.inset_spacing,
        auto_sizing: None,
        auto_sizing_reference_point: None,
        minimum_width_for_auto_sizing: None,
        minimum_height_for_auto_sizing: None,
        use_minimum_height_for_auto_sizing: None,
        column_count: None,
        column_gutter: None,
        column_balance: None,
        baseline_frame_grid: None,
        applied_object_style: af.applied_object_style.clone(),
        text_wrap: None,
        ignore_wrap: None,
        column_rule: None,
        footnotes: Default::default(),
        item_layer: None,
        is_anchored: true,
        opacity: None,
        blend_mode: None,
        anchors: Vec::new(),
        subpath_starts: Vec::new(),
        subpath_open: Vec::new(),
        fill_rule: paged_model::FillRule::NonZero,
        gradient_stroke_mode: paged_model::StrokeGradientMode::Within,
        fill_mesh: None,
        pattern_transform: None,
        effects: None,
        effect_stack: Vec::new(),
        appearance: Vec::new(),
        gradient_fill_angle: None,
        gradient_fill_length: None,
        gradient_fill_start: None,
        gradient_stroke_angle: None,
        gradient_stroke_length: None,
        applied_toc_style: None,
        overprint_fill: false,
        overprint_stroke: false,
        nonprinting: false,
        visible: true,
        locked: false,
        // C-18: the synthetic frame exists only to run the composer
        // over the anchored object's story; it paints no body, so it
        // carries no corner geometry.
        corner_radius: None,
        corner_option: None,
        corners: Default::default(),
        // Engine ADR 1091 — a Word text box's WordArt warp.
        text_warp: af.text_warp.clone(),
        shrink_to_fit: None,
        preset_text: None,
    };
    // Sub-emitter borrows from the parent's `'a` so the document /
    // palette / font_table refs share lifetimes with the body pass.
    // The synthetic frame lives on this stack frame; the sub-emitter
    // is dropped before this function returns, so the chain's
    // `&TextFrame` borrow is sound.
    let chain: Vec<&TextFrame> = vec![&synthetic];
    let chain_pages: Vec<usize> = vec![target_page];
    let head_wrap_rects: &[WrapShape] = &[];
    let chain_wrap_rects: Vec<&[WrapShape]> = vec![&[]];
    let sub = StoryEmitter::new(
        em.document,
        em.options,
        em.palette,
        em.color_ctx,
        em.font_table,
        chain,
        chain_pages,
        em.page_labels,
        em.hyphenator,
        head_wrap_rects,
        chain_wrap_rects,
    );
    // An anchored frame's story is a story like any other: it keeps its
    // parent's language set, so its own paragraphs get their own
    // dictionaries.
    let sub = match em.hyphenators {
        Some(set) => sub.with_languages(set),
        None => sub,
    };
    let mut sub = sub
        .with_optical_margin(
            parsed.story.optical_margin_alignment,
            parsed.story.optical_margin_size,
        )
        .with_anchored_recursion_depth(em.anchored_recursion_depth + 1);
    // Engine ADR 1050 — a Word text box's lines are its story's, so a caret
    // and a selection can stand in them.
    if !af.layout.is_unset() {
        sub = sub.with_story_id(story_id);
    }
    // The story-pass entry point uses a fresh PipelineStats per call
    // for stat aggregation; we accumulate into a discard local rather
    // than the document-wide `total_stats` because anchored stories
    // already counted into `frames` via the synthetic-rect emission.
    // The user-visible counters that matter (paragraphs / runs /
    // glyphs) get added to the page stats by the body emit functions
    // directly.
    let mut sub_stats = PipelineStats::default();
    for paragraph in &parsed.story.paragraphs {
        sub.emit_paragraph(paragraph, pages, &mut sub_stats);
    }
    sub.apply_vertical_justification(pages);
    sub.apply_text_warp(pages);
    sub.apply_behind_text(pages);
    sub.apply_column_rules(pages);
    sub.apply_blend_groups(pages);
}

#[cfg(test)]
mod tests {
    use super::*;

    const EPS: f32 = 1e-4;

    fn close(a: f32, b: f32) -> bool {
        (a - b).abs() < EPS
    }

    // --- align_in_span: the shared L/C/R (and T/C/B) selector ----------

    #[test]
    fn align_in_span_picks_near_center_far() {
        // Span [100, 180] (width 80).
        assert!(close(align_in_span(100.0, 180.0, "LeftAlign"), 100.0));
        assert!(close(align_in_span(100.0, 180.0, "TopAlign"), 100.0));
        assert!(close(align_in_span(100.0, 180.0, "CenterAlign"), 140.0));
        assert!(close(align_in_span(100.0, 180.0, "RightAlign"), 180.0));
        assert!(close(align_in_span(100.0, 180.0, "BottomAlign"), 180.0));
        assert!(close(
            align_in_span(100.0, 180.0, "AwayFromBindingSide"),
            180.0
        ));
        // Unknown / binding-side-toward ⇒ near edge.
        assert!(close(align_in_span(100.0, 180.0, "ToBindingSide"), 100.0));
        assert!(close(align_in_span(100.0, 180.0, "Whatever"), 100.0));
    }

    // --- corner offsets: frame-local correction for the anchor point ---

    #[test]
    fn horizontal_corner_offset_left_center_right() {
        let w = 60.0;
        assert!(close(
            anchor_horizontal_corner_offset("TopLeftAnchor", w),
            0.0
        ));
        assert!(close(
            anchor_horizontal_corner_offset("BottomLeftAnchor", w),
            0.0
        ));
        assert!(close(
            anchor_horizontal_corner_offset("TopCenterAnchor", w),
            30.0
        ));
        assert!(close(
            anchor_horizontal_corner_offset("CenterAnchor", w),
            30.0
        ));
        assert!(close(
            anchor_horizontal_corner_offset("TopRightAnchor", w),
            60.0
        ));
        assert!(close(
            anchor_horizontal_corner_offset("BottomRightAnchor", w),
            60.0
        ));
        // Unknown ⇒ left (0), the conservative default.
        assert!(close(anchor_horizontal_corner_offset("Mystery", w), 0.0));
    }

    #[test]
    fn vertical_corner_offset_top_center_bottom() {
        let h = 36.0;
        assert!(close(
            anchor_vertical_corner_offset("TopLeftAnchor", h),
            0.0
        ));
        assert!(close(
            anchor_vertical_corner_offset("TopRightAnchor", h),
            0.0
        ));
        assert!(close(
            anchor_vertical_corner_offset("CenterAnchor", h),
            18.0
        ));
        assert!(close(
            anchor_vertical_corner_offset("RightCenterAnchor", h),
            18.0
        ));
        // Bottom* and unknown ⇒ full height (legacy bottom-anchored).
        assert!(close(
            anchor_vertical_corner_offset("BottomLeftAnchor", h),
            36.0
        ));
        assert!(close(anchor_vertical_corner_offset("Mystery", h), 36.0));
    }

    // --- resolve_custom_anchor_pos: reference rect → frame top-left ----
    //
    // The reference span used below models a 80×120 pt reference rect
    // whose top-left is (100, 200); each case picks the post-alignment
    // reference point with `align_in_span` and asserts the resulting
    // frame top-left for a 60×36 pt frame. ≥6 reference / anchor combos.

    /// Reference rect helper: left/right and top/bottom of the span.
    const REF_L: f32 = 100.0;
    const REF_R: f32 = 180.0; // 80 wide
    const REF_T: f32 = 200.0;
    const REF_B: f32 = 320.0; // 120 tall
    const FRAME_W: f32 = 60.0;
    const FRAME_H: f32 = 36.0;

    #[test]
    fn custom_top_left_anchor_left_top_align_no_offset() {
        // 1) TopLeft anchor, Left/Top alignment ⇒ frame top-left sits
        //    exactly on the reference's top-left.
        let rx = align_in_span(REF_L, REF_R, "LeftAlign");
        let ry = align_in_span(REF_T, REF_B, "TopAlign");
        let (x, y) = resolve_custom_anchor_pos(rx, ry, "TopLeftAnchor", FRAME_W, FRAME_H, 0.0, 0.0);
        assert!(close(x, 100.0) && close(y, 200.0), "got ({x}, {y})");
    }

    #[test]
    fn custom_top_left_anchor_with_offsets() {
        // 2) Same anchor, with +24/+12 offsets (the gen custom_offset
        //    case) ⇒ shifted by the offsets.
        let rx = align_in_span(REF_L, REF_R, "LeftAlign");
        let ry = align_in_span(REF_T, REF_B, "TopAlign");
        let (x, y) =
            resolve_custom_anchor_pos(rx, ry, "TopLeftAnchor", FRAME_W, FRAME_H, 24.0, 12.0);
        assert!(close(x, 124.0) && close(y, 212.0), "got ({x}, {y})");
    }

    #[test]
    fn custom_top_right_anchor_right_align() {
        // 3) TopRight anchor + RightAlign ⇒ frame's right edge on the
        //    reference's right edge: x = 180 - 60 = 120; top at ref top.
        let rx = align_in_span(REF_L, REF_R, "RightAlign");
        let ry = align_in_span(REF_T, REF_B, "TopAlign");
        let (x, y) =
            resolve_custom_anchor_pos(rx, ry, "TopRightAnchor", FRAME_W, FRAME_H, 0.0, 0.0);
        assert!(close(x, 120.0) && close(y, 200.0), "got ({x}, {y})");
    }

    #[test]
    fn custom_center_anchor_center_align() {
        // 4) Center anchor + CenterAlign on both axes ⇒ frame centred
        //    on the reference centre. ref centre = (140, 260); frame
        //    top-left = centre - (w/2, h/2) = (140-30, 260-18).
        let rx = align_in_span(REF_L, REF_R, "CenterAlign");
        let ry = align_in_span(REF_T, REF_B, "CenterAlign");
        let (x, y) = resolve_custom_anchor_pos(rx, ry, "CenterAnchor", FRAME_W, FRAME_H, 0.0, 0.0);
        assert!(close(x, 110.0) && close(y, 242.0), "got ({x}, {y})");
    }

    #[test]
    fn custom_bottom_right_anchor_right_bottom_align() {
        // 5) BottomRight anchor + Right/Bottom alignment ⇒ frame's
        //    bottom-right corner on the reference's bottom-right corner:
        //    x = 180 - 60 = 120; y = 320 - 36 = 284.
        let rx = align_in_span(REF_L, REF_R, "RightAlign");
        let ry = align_in_span(REF_T, REF_B, "BottomAlign");
        let (x, y) =
            resolve_custom_anchor_pos(rx, ry, "BottomRightAnchor", FRAME_W, FRAME_H, 0.0, 0.0);
        assert!(close(x, 120.0) && close(y, 284.0), "got ({x}, {y})");
    }

    #[test]
    fn custom_bottom_left_anchor_bottom_align_default_corner() {
        // 6) BottomLeft anchor (default) + Bottom alignment ⇒ frame's
        //    bottom-left corner on the reference's bottom-left: x stays
        //    at ref left (100), y = 320 - 36 = 284.
        let rx = align_in_span(REF_L, REF_R, "LeftAlign");
        let ry = align_in_span(REF_T, REF_B, "BottomAlign");
        let (x, y) =
            resolve_custom_anchor_pos(rx, ry, "BottomLeftAnchor", FRAME_W, FRAME_H, 0.0, 0.0);
        assert!(close(x, 100.0) && close(y, 284.0), "got ({x}, {y})");
    }

    #[test]
    fn custom_top_center_anchor_center_align_horizontal_only() {
        // 7) TopCenter anchor + CenterAlign horizontal, TopAlign
        //    vertical ⇒ frame horizontally centred on ref centre x,
        //    top on ref top. centre x = 140; frame left = 140 - 30 = 110.
        let rx = align_in_span(REF_L, REF_R, "CenterAlign");
        let ry = align_in_span(REF_T, REF_B, "TopAlign");
        let (x, y) =
            resolve_custom_anchor_pos(rx, ry, "TopCenterAnchor", FRAME_W, FRAME_H, 0.0, 0.0);
        assert!(close(x, 110.0) && close(y, 200.0), "got ({x}, {y})");
    }

    // --- LineRefMetrics: x-height / cap-height / top-of-leading -------
    //
    // A known test face: cap-height 0.700, x-height 0.520, ascender
    // 0.800, descender 0.200 (em-fractions). These are the kind of
    // values an OS/2 v2 + hhea table exposes. Point size 20 pt, leading
    // 24 pt (120% auto), baseline at page-local y = 500.

    fn test_face() -> FontMetrics {
        FontMetrics {
            cap_height: Some(0.700),
            x_height: Some(0.520),
            ascender: 0.800,
            descender: 0.200,
            em_top: None,
            hhea_ascender: 0.800,
        }
    }

    const BASELINE_Y: f32 = 500.0;
    const PT: f32 = 20.0;
    const LEADING: f32 = 24.0;

    #[test]
    fn line_x_height_is_baseline_minus_xheight_times_pt() {
        let m = test_face();
        let lm = LineRefMetrics::resolve(BASELINE_Y, PT, LEADING, Some(&m));
        // x-height top sits 0.520 × 20 = 10.4 pt above the baseline.
        assert!(close(lm.x_height_y, 500.0 - 10.4), "got {}", lm.x_height_y);
    }

    #[test]
    fn line_cap_height_is_baseline_minus_capheight_times_pt() {
        let m = test_face();
        let lm = LineRefMetrics::resolve(BASELINE_Y, PT, LEADING, Some(&m));
        // cap-height top sits 0.700 × 20 = 14.0 pt above the baseline.
        assert!(
            close(lm.cap_height_y, 500.0 - 14.0),
            "got {}",
            lm.cap_height_y
        );
    }

    #[test]
    fn top_of_leading_splits_leading_by_ascent_descent_ratio() {
        let m = test_face();
        let lm = LineRefMetrics::resolve(BASELINE_Y, PT, LEADING, Some(&m));
        // above-fraction = 0.800 / (0.800 + 0.200) = 0.8; leading_above
        // = 24 × 0.8 = 19.2 pt above the baseline.
        assert!(
            close(lm.top_of_leading_y, 500.0 - 19.2),
            "got {}",
            lm.top_of_leading_y
        );
        // The three references are strictly ordered above the baseline:
        // top-of-leading is highest, then cap-height, then x-height.
        assert!(lm.top_of_leading_y < lm.cap_height_y);
        assert!(lm.cap_height_y < lm.x_height_y);
        assert!(lm.x_height_y < BASELINE_Y);
    }

    #[test]
    fn line_metrics_fall_back_when_face_lacks_os2_cap_xheight() {
        // A legacy face that exposes no OS/2 cap-height / x-height: the
        // resolver falls back to 0.70 em cap, 0.50 em x (the same
        // fallbacks `first_baseline_for_frame` uses). Descender present
        // so the leading split still uses the real ratio.
        let m = FontMetrics {
            cap_height: None,
            x_height: None,
            ascender: 0.750,
            descender: 0.250,
            em_top: None,
            hhea_ascender: 0.750,
        };
        let lm = LineRefMetrics::resolve(BASELINE_Y, PT, LEADING, Some(&m));
        assert!(
            close(lm.cap_height_y, 500.0 - 0.70 * PT),
            "got {}",
            lm.cap_height_y
        );
        assert!(
            close(lm.x_height_y, 500.0 - 0.50 * PT),
            "got {}",
            lm.x_height_y
        );
        // above-fraction = 0.75 / 1.0 = 0.75; leading_above = 24 × 0.75 = 18.
        assert!(
            close(lm.top_of_leading_y, 500.0 - 18.0),
            "got {}",
            lm.top_of_leading_y
        );
    }

    #[test]
    fn line_metrics_no_face_uses_full_fallback() {
        // No metrics at all (font_id missed in the metrics map): cap
        // 0.70, x 0.50, leading split 0.8/0.2.
        let lm = LineRefMetrics::resolve(BASELINE_Y, PT, LEADING, None);
        assert!(close(lm.cap_height_y, 500.0 - 0.70 * PT));
        assert!(close(lm.x_height_y, 500.0 - 0.50 * PT));
        assert!(close(lm.top_of_leading_y, 500.0 - 0.8 * LEADING));
    }

    #[test]
    fn top_of_leading_handles_degenerate_metrics() {
        // ascender + descender == 0 ⇒ fall back to the 0.8 split rather
        // than dividing by zero.
        let m = FontMetrics {
            cap_height: Some(0.7),
            x_height: Some(0.5),
            ascender: 0.0,
            descender: 0.0,
            em_top: None,
            hhea_ascender: 0.0,
        };
        let lm = LineRefMetrics::resolve(BASELINE_Y, PT, LEADING, Some(&m));
        assert!(lm.top_of_leading_y.is_finite());
        assert!(close(lm.top_of_leading_y, 500.0 - 0.8 * LEADING));
    }

    // --- line_object_shift: a picture's line, InDesign's and Word's ----
    //
    // Word's numbers are its answer to the doc module's first-fit probe
    // (`paged-text/tests/fixtures/first-fit.word.json`): Courier New 10 pt,
    // whose hhea ascent is 1705/2048 em and single line 2320/2048 em (the
    // lowering's measured table), a 20 x 40 pt picture.

    const COURIER_ASCENT: f32 = 1705.0 / 2048.0;
    const COURIER_SINGLE: f32 = 2320.0 / 2048.0;

    fn picture(height: f32) -> InlineObjects {
        InlineObjects {
            objects: vec![InlineObject {
                frame: 0,
                above_line: false,
                width: 20.0,
                height,
                stroke_half: 0.0,
                y_offset: 0.0,
                alignment: String::new(),
                equation: None,
            }],
            next: 0,
            placed: vec![None],
            equations: Vec::new(),
        }
    }

    const ON_LINE: [LineObject; 1] = [LineObject {
        object: 0,
        cluster: 0,
        point_size: 10.0,
    }];

    fn to_64(pt: f32) -> i32 {
        (pt * paged_text::shape::ADVANCE_PRECISION).round() as i32
    }

    fn to_pt(v: i32) -> f32 {
        v as f32 / paged_text::shape::ADVANCE_PRECISION
    }

    /// How far below the line before it a line holding a `height` pt
    /// picture sits, under auto leading `pitch` pt (10 pt text).
    fn step(height: f32, pitch: f32, word: bool) -> f32 {
        let word = word.then_some(WordLine {
            auto_leading: pitch / 10.0,
            ascent: COURIER_ASCENT,
        });
        let l = to_64(pitch);
        to_pt(l + line_object_shift(&picture(height), &ON_LINE, true, l, None, word))
    }

    /// Word's baseline step INTO a picture case's line `k` from line
    /// `k - 1` of the same paragraph (same face: the difference of the
    /// glyph tops pdftotext reports).
    fn word_step(label: &str, k: usize) -> f32 {
        let answer: serde_json::Value = serde_json::from_str(include_str!(
            "../../../paged-text/tests/fixtures/first-fit.word.json"
        ))
        .unwrap();
        let case = answer["cases"]
            .as_array()
            .unwrap()
            .iter()
            .find(|c| c["label"] == label)
            .unwrap();
        let lines = case["word_lines"].as_array().unwrap();
        let top = |i: usize| lines[i]["top_pt"].as_f64().unwrap() as f32;
        top(k) - top(k - 1)
    }

    /// Word places its line positions on a grid of about a quarter point
    /// (its 11.33 pt single lines step 11.25 and 11.5 in the PDF).
    const WORD_GRID: f32 = 0.2;

    #[test]
    fn a_picture_line_under_word_first_fit_takes_words_height() {
        let single = COURIER_SINGLE * 10.0;
        let one_and_half = single * 1.5;
        // P06: single spacing, the picture on the paragraph's 2nd line.
        let word = word_step("P06", 1);
        let ours = step(40.0, single, true);
        assert!(
            (ours - word).abs() < WORD_GRID,
            "P06: {ours} vs Word {word}"
        );
        assert!((ours - 43.0).abs() < 0.01, "40 pt plus the 3 pt descent");
        // ... and the line after it steps the text's pitch again.
        assert!((word_step("P06", 2) - single).abs() < WORD_GRID);
        // P07: 1.5 lines. The extra half line stays below the baseline.
        let word = word_step("P07", 1);
        let ours = step(40.0, one_and_half, true);
        assert!(
            (ours - word).abs() < WORD_GRID,
            "P07: {ours} vs Word {word}"
        );
        assert!((word_step("P07", 2) - one_and_half).abs() < WORD_GRID);
        // P05: a 4 pt picture is lower than the text: the pitch holds.
        assert!((step(4.0, single, true) - single).abs() < 0.01);
        // P03: at least 14 pt, which the lowering sets as auto leading at
        // the single line with the text runs at 14 pt (the line's leading
        // below): 40 + 3, as at single spacing — Word's 43.1 (from P02o
        // and P03n, `word_step` cannot see across paragraphs).
        let l = to_64(14.0);
        let w = WordLine {
            auto_leading: COURIER_SINGLE,
            ascent: COURIER_ASCENT,
        };
        let ours = to_pt(l + line_object_shift(&picture(40.0), &ON_LINE, true, l, None, Some(w)));
        assert!((ours - 43.0).abs() < 0.01, "P03: {ours}");
    }

    #[test]
    fn a_picture_line_keeps_indesigns_rule_outside_word_first_fit() {
        // `rise + 0.2 x pt`, measured on InDesign 20.0.1: 42 pt, whatever
        // the auto leading — the rule Word's lines were set by before.
        assert!((step(40.0, 12.0, false) - 42.0).abs() < 0.01);
        assert!((step(40.0, COURIER_SINGLE * 15.0, false) - 42.0).abs() < 0.01);
        // At a frame's first line both put the baseline a rise below the
        // top (Word's P01, the first line of page 2: its glyph top at
        // 103.70 pt, 72 + 40 less the 8.3 pt ascent pdftotext reports).
        let first = Some((to_64(8.0), 0));
        let w = Some(WordLine {
            auto_leading: COURIER_SINGLE,
            ascent: COURIER_ASCENT,
        });
        for word in [None, w] {
            let d = line_object_shift(&picture(40.0), &ON_LINE, true, to_64(11.33), first, word);
            assert!((to_pt(to_64(8.0) + d) - 40.0).abs() < 0.01);
        }
    }

    // --- PageMargins vs PageEdge span divergence ----------------------

    const PAGE_W: f32 = 595.276;
    const PAGE_H: f32 = 841.890;

    fn margin_box() -> PageMarginBox {
        // 36 pt top, 48 bottom, 54 left, 54 right → page-local box.
        PageMarginBox {
            left: 54.0,
            top: 36.0,
            right: PAGE_W - 54.0,
            bottom: PAGE_H - 48.0,
        }
    }

    #[test]
    fn page_margins_h_span_uses_margin_box_when_present() {
        let (near, far) = page_margin_span_h(Some(margin_box()), PAGE_W);
        assert!(
            close(near, 54.0) && close(far, PAGE_W - 54.0),
            "got ({near}, {far})"
        );
        // RightAlign snaps to the margin's right edge, NOT the page edge.
        assert!(close(align_in_span(near, far, "RightAlign"), PAGE_W - 54.0));
    }

    #[test]
    fn page_margins_h_span_degenerates_to_page_edge_when_absent() {
        let (near, far) = page_margin_span_h(None, PAGE_W);
        assert!(
            close(near, 0.0) && close(far, PAGE_W),
            "got ({near}, {far})"
        );
    }

    #[test]
    fn page_margins_v_span_uses_margin_box_when_present() {
        let (near, far) = page_margin_span_v(Some(margin_box()), PAGE_H);
        assert!(
            close(near, 36.0) && close(far, PAGE_H - 48.0),
            "got ({near}, {far})"
        );
        assert!(close(
            align_in_span(near, far, "BottomAlign"),
            PAGE_H - 48.0
        ));
    }

    #[test]
    fn page_margins_v_span_degenerates_to_page_edge_when_absent() {
        let (near, far) = page_margin_span_v(None, PAGE_H);
        assert!(
            close(near, 0.0) && close(far, PAGE_H),
            "got ({near}, {far})"
        );
    }

    #[test]
    fn page_margins_diverge_from_page_edge() {
        // The whole point of W1.16's margin wire-up: with margins parsed,
        // a `PageMargins` LeftAlign lands at the margin's left (54), NOT
        // at the page edge (0) that `PageEdge` would give.
        let (m_near, _) = page_margin_span_h(Some(margin_box()), PAGE_W);
        let (e_near, _) = page_margin_span_h(None, PAGE_W);
        assert!(
            !close(m_near, e_near),
            "margins must diverge from page edge"
        );
        assert!(close(m_near, 54.0) && close(e_near, 0.0));
    }
}

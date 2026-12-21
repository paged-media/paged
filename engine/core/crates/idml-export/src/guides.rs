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

//! `<Guide>` save-back — ruler guides inserted, moved or deleted by the
//! model (`InsertGuide` / `MoveGuide` / `DeleteGuide`).
//!
//! A 134-page book authored through the engine carried one runtime
//! guide; its export carried none, because neither the spread rewrite
//! nor the minted-spread emitter had a `<Guide>` lane. This is that
//! lane, as its own streaming pass over a spread part so the (already
//! dense) page-item rewrite stays untouched: it runs BEFORE
//! `rewrite_spread`, which then streams the guide-patched bytes and
//! derives its provenance from those same bytes.
//!
//! # Identity
//!
//! A [`RulerGuide`] has no `Self`; the model addresses guides by
//! POSITION within the spread (`Guide/<spread>/<n>`), and that is the
//! matching rule here too: the n-th source `<Guide>` the PARSER accepts
//! (Orientation + Location present and parseable — the rule is mirrored
//! from `idml_import::parse_spread`) patches against the n-th model
//! guide; source guides beyond the model's count are DROPPED (deleted
//! guides), model guides beyond the source's count are NEW. A source
//! `<Guide>` the parser would not accept passes through verbatim and is
//! not counted, so it can neither be moved nor deleted by accident.
//!
//! A guide of the model that lies on another page than the source one at
//! its place is a new guide, and the source one is dropped: a `<Guide>`
//! belongs to the `<Page>` it stands in.
//!
//! # Where a guide is counted from
//!
//! A `<Guide>` inside its `<Page>` counts as InDesign does, from the
//! spread and the spine (`idml_import::ruler_guide`); one that stands
//! outside every page keeps the plain reading it was read with.
//!
//! # Placement of new guides
//!
//! InDesign writes a page's ruler guides as children of that `<Page>`
//! (measured on real exports: `<Page …><Properties>…</Properties><Guide
//! …>…</Guide></Page>`), so a new guide goes inside the page its
//! `page_index` names (clamped to the last page); a spread with no
//! pages takes them just before `</Spread>`. A self-closing `<Page/>`
//! that gains guides is expanded into an open element.
//!
//! # Spelling
//!
//! Mirrors an InDesign 2025 export: `Self OverriddenPageItemProps=""
//! Orientation Location FitToPage="true" ViewThreshold="5"
//! Locked="false" ItemLayer PageIndex GuideType="Ruler" GuideZone="1"`
//! with `<Properties><GuideColor type="enumeration">Cyan</GuideColor>
//! </Properties>`. `ItemLayer` is the document's first layer when the
//! caller knows one, and omitted otherwise (InDesign defaults it) — an
//! unmeasured corner, flagged in the work report.

use std::io::Cursor;

use quick_xml::events::{BytesEnd, BytesStart, BytesText, Event};
use quick_xml::{Reader, Writer};

use idml_import::ruler_guide::{idml_location, idml_page_index};
use idml_import::{GuideOrientation, Page, RulerGuide, Spread};

use crate::rewrite::{
    attr_value, emit_start_with_attrs, format_f32, patch_start, preserving_f32_patch, Patch,
};

/// Whether the parser would model this `<Guide>` (see the module doc).
fn is_modelled_guide(e: &BytesStart) -> bool {
    let orientation_ok = matches!(
        attr_value(e, b"Orientation").as_deref(),
        Some("Vertical") | Some("Horizontal")
    );
    let location_ok = attr_value(e, b"Location")
        .and_then(|s| s.parse::<f32>().ok())
        .is_some();
    orientation_ok && location_ok
}

fn orientation_idml(o: GuideOrientation) -> &'static str {
    match o {
        GuideOrientation::Vertical => "Vertical",
        GuideOrientation::Horizontal => "Horizontal",
    }
}

/// Patch a source `<Guide>` start tag against its model guide, keeping
/// the on-disk bytes of every attribute that already agrees — and the
/// whole original tag (its `/>` spacing included) when nothing changed.
/// `on`: the pages of its spread and the one it stands in, if any.
fn patch_guide(
    e: &BytesStart,
    g: &RulerGuide,
    on: Option<(&[Page], usize)>,
) -> Result<BytesStart<'static>, quick_xml::Error> {
    let rebuilt = patch_guide_rebuilt(e, g, on)?;
    Ok(if e.trim_ascii_end() == rebuilt.trim_ascii_end() {
        e.clone().into_owned()
    } else {
        rebuilt
    })
}

fn patch_guide_rebuilt(
    e: &BytesStart,
    g: &RulerGuide,
    on: Option<(&[Page], usize)>,
) -> Result<BytesStart<'static>, quick_xml::Error> {
    let (location, page_index) = placed_at(g, on);
    // Read back from a right page, the sum of two roundings.
    let slack = if location == g.location { 0.0 } else { 1e-3 };
    let mut extras: Vec<(&str, String)> = vec![
        ("Orientation", orientation_idml(g.orientation).to_string()),
        ("Location", format_f32(location)),
        ("PageIndex", page_index.clone()),
    ];
    // An unlocked guide's source needs no `Locked` it did not say.
    if g.locked {
        extras.push(("Locked", "true".to_string()));
    }
    patch_start(
        e,
        |k, raw| {
            let raw = std::str::from_utf8(raw).ok();
            match k {
                b"Orientation" => Some(if raw == Some(orientation_idml(g.orientation)) {
                    Patch::Keep
                } else {
                    Patch::Set(orientation_idml(g.orientation).to_string())
                }),
                b"Location" => Some(match raw.and_then(|s| s.trim().parse::<f32>().ok()) {
                    Some(was) if (was - location).abs() <= slack => Patch::Keep,
                    _ => preserving_f32_patch(raw, Some(location)),
                }),
                // The page it stands in says which page it is of.
                b"PageIndex" => Some(if on.is_some() || raw == Some(page_index.as_str()) {
                    Patch::Keep
                } else {
                    Patch::Set(page_index.clone())
                }),
                // Engine ADR 1398 — the guide's lock.
                b"Locked" => Some(if raw.map(|s| s == "true") == Some(g.locked) {
                    Patch::Keep
                } else {
                    Patch::Set(g.locked.to_string())
                }),
                _ => None,
            }
        },
        &extras,
    )
}

/// The `Location` and `PageIndex` of `g` on page `on` of its spread.
fn placed_at(g: &RulerGuide, on: Option<(&[Page], usize)>) -> (f32, String) {
    match on {
        Some((pages, i)) => (
            idml_location(g, pages, i),
            idml_page_index(pages, i).to_string(),
        ),
        None => (g.location, g.page_index.to_string()),
    }
}

/// Emit one NEW `<Guide>` in InDesign's spelling. `self_id` must be
/// unique in the document; `layer` is the `ItemLayer` to bind, if known.
pub(crate) fn write_guide(
    writer: &mut Writer<Cursor<Vec<u8>>>,
    g: &RulerGuide,
    on: Option<(&[Page], usize)>,
    self_id: &str,
    layer: Option<&str>,
) -> Result<(), quick_xml::Error> {
    let (location, page_index) = placed_at(g, on);
    let mut attrs: Vec<(&str, String)> = vec![
        ("Self", self_id.to_string()),
        ("OverriddenPageItemProps", String::new()),
        ("Orientation", orientation_idml(g.orientation).to_string()),
        ("Location", format_f32(location)),
        // Engine ADR 1011, amendment 3 — `false` for a guide of the spread.
        ("FitToPage", (!g.spread).to_string()),
        ("ViewThreshold", "5".to_string()),
        ("Locked", g.locked.to_string()),
    ];
    if let Some(layer) = layer {
        attrs.push(("ItemLayer", layer.to_string()));
    }
    attrs.push(("PageIndex", page_index));
    attrs.push(("GuideType", "Ruler".to_string()));
    attrs.push(("GuideZone", "1".to_string()));
    emit_start_with_attrs(writer, "Guide", &attrs)?;
    writer.write_event(Event::Start(BytesStart::new("Properties")))?;
    let mut color = BytesStart::new("GuideColor");
    color.push_attribute(("type", "enumeration"));
    writer.write_event(Event::Start(color))?;
    writer.write_event(Event::Text(BytesText::new("Cyan")))?;
    writer.write_event(Event::End(BytesEnd::new("GuideColor")))?;
    writer.write_event(Event::End(BytesEnd::new("Properties")))?;
    writer.write_event(Event::End(BytesEnd::new("Guide")))?;
    Ok(())
}

/// The `Self` a new guide takes: the model's own guide address
/// (`Guide/<spread>/<n>`), which is unique per spread and never collides
/// with an InDesign `u…` id.
pub(crate) fn guide_self_id(spread_self: Option<&str>, index: usize) -> String {
    format!("Guide/{}/{}", spread_self.unwrap_or_default(), index)
}

/// The guides of the model the source does not hold yet, and where they go.
struct NewGuides<'a> {
    spread: &'a Spread,
    layer: Option<&'a str>,
    /// By the model's position: written already, or standing in the source.
    placed: Vec<bool>,
    /// The `Self` ids of the source guides that stay.
    ids: Vec<String>,
}

impl NewGuides<'_> {
    /// The page guide `i` lies on: its index, clamped to the last page.
    fn page_of(&self, i: usize) -> Option<usize> {
        let last = self.spread.pages.len().checked_sub(1)?;
        Some((self.spread.guides[i].page_index as usize).min(last))
    }

    /// Those still to write on `page` (`None`: all of them).
    fn waiting(&self, page: Option<usize>) -> Vec<usize> {
        (0..self.placed.len())
            .filter(|i| !self.placed[*i] && (page.is_none() || self.page_of(*i) == page))
            .collect()
    }

    fn id(&mut self, i: usize) -> String {
        let spread = self.spread.self_id.as_deref();
        let free = std::iter::once(i)
            .chain(self.placed.len()..)
            .map(|n| guide_self_id(spread, n))
            .find(|id| !self.ids.contains(id))
            .expect("an endless supply");
        self.ids.push(free.clone());
        free
    }

    fn write(
        &mut self,
        writer: &mut Writer<Cursor<Vec<u8>>>,
        page: Option<usize>,
    ) -> Result<(), quick_xml::Error> {
        for i in self.waiting(page) {
            let id = self.id(i);
            let on = page.map(|p| (self.spread.pages.as_slice(), p));
            write_guide(writer, &self.spread.guides[i], on, &id, self.layer)?;
            self.placed[i] = true;
        }
        Ok(())
    }
}

/// Whether the parser models this `<Page>` (it needs its bounds).
fn is_modelled_page(e: &BytesStart) -> bool {
    attr_value(e, b"GeometricBounds").is_some()
}

/// Bring a spread part's `<Guide>` elements in line with the guides of
/// `spread` (see the module doc). Byte-identical to `original` when the
/// source guides already match the model.
pub fn rewrite_guides(
    original: &[u8],
    spread: &Spread,
    layer: Option<&str>,
) -> Result<Vec<u8>, quick_xml::Error> {
    let guides = &spread.guides;
    // Pre-pass: the source guides the parser models, each with the page it
    // stands in, so new guides can be routed to their page in the single
    // streaming pass below.
    let mut source: Vec<(Option<usize>, Option<String>)> = Vec::new();
    {
        let mut reader = Reader::from_reader(original);
        reader.config_mut().trim_text(false);
        let mut buf = Vec::new();
        let mut pages_n = 0usize;
        let mut open = None;
        loop {
            let event = reader.read_event_into(&mut buf)?;
            let starts = matches!(event, Event::Start(_));
            match event {
                Event::Eof => break,
                Event::Start(ref e) | Event::Empty(ref e) => match e.name().as_ref() {
                    b"Guide" if is_modelled_guide(e) => {
                        source.push((open, attr_value(e, b"Self")));
                    }
                    b"Page" if is_modelled_page(e) => {
                        open = starts.then_some(pages_n);
                        pages_n += 1;
                    }
                    _ => {}
                },
                Event::End(ref e) if e.name().as_ref() == b"Page" => open = None,
                _ => {}
            }
            buf.clear();
        }
    }
    if source.is_empty() && guides.is_empty() {
        // Nothing to patch, drop or add.
        return Ok(original.to_vec());
    }
    let mut new = NewGuides {
        spread,
        layer,
        placed: vec![false; guides.len()],
        ids: Vec::new(),
    };
    // The source guides that stay, patched.
    let stays: Vec<bool> = (source.iter().enumerate())
        .map(|(i, (page, _))| i < guides.len() && (page.is_none() || new.page_of(i) == *page))
        .collect();
    for (i, (_, id)) in source.iter().enumerate().filter(|(i, _)| stays[*i]) {
        new.placed[i] = true;
        new.ids.extend(id.clone());
    }

    let mut reader = Reader::from_reader(original);
    let config = reader.config_mut();
    config.expand_empty_elements = false;
    config.trim_text(false);
    let mut writer = Writer::new(Cursor::new(Vec::new()));
    let mut buf = Vec::new();

    let mut seen = 0usize;
    let mut depth = 0usize;
    // Depth of a `<Guide>` subtree being dropped; events vanish until
    // its End at this depth.
    let mut skip_depth: Option<usize> = None;
    // The open `<Page>` (its depth and zero-based index) — new guides
    // for it go in before its End.
    let mut open_page: Option<(usize, usize)> = None;
    let mut pages_seen = 0usize;

    loop {
        match reader.read_event_into(&mut buf)? {
            Event::Eof => break,
            Event::Start(e) => {
                depth += 1;
                if skip_depth.is_some() {
                    buf.clear();
                    continue;
                }
                match e.name().as_ref() {
                    b"Guide" if is_modelled_guide(&e) => {
                        let i = seen;
                        seen += 1;
                        if stays[i] {
                            let on = source[i].0.map(|p| (spread.pages.as_slice(), p));
                            writer.write_event(Event::Start(patch_guide(&e, &guides[i], on)?))?;
                        } else {
                            skip_depth = Some(depth);
                        }
                    }
                    b"Page" if is_modelled_page(&e) => {
                        open_page = Some((depth, pages_seen));
                        pages_seen += 1;
                        writer.write_event(Event::Start(e.into_owned()))?;
                    }
                    _ => writer.write_event(Event::Start(e.into_owned()))?,
                }
            }
            Event::Empty(e) => {
                if skip_depth.is_some() {
                    buf.clear();
                    continue;
                }
                match e.name().as_ref() {
                    b"Guide" if is_modelled_guide(&e) => {
                        let i = seen;
                        seen += 1;
                        if stays[i] {
                            let on = source[i].0.map(|p| (spread.pages.as_slice(), p));
                            writer.write_event(Event::Empty(patch_guide(&e, &guides[i], on)?))?;
                        }
                        // else: a deleted guide — dropped.
                    }
                    b"Page" if is_modelled_page(&e) => {
                        let idx = pages_seen;
                        pages_seen += 1;
                        if new.waiting(Some(idx)).is_empty() {
                            writer.write_event(Event::Empty(e.into_owned()))?;
                        } else {
                            // Expand the self-closing page around its
                            // new guides.
                            writer.write_event(Event::Start(e.borrow()))?;
                            new.write(&mut writer, Some(idx))?;
                            writer.write_event(Event::End(BytesEnd::new("Page")))?;
                        }
                    }
                    _ => writer.write_event(Event::Empty(e.into_owned()))?,
                }
            }
            Event::End(e) => {
                if let Some(d) = skip_depth {
                    if d == depth {
                        skip_depth = None;
                    }
                    depth = depth.saturating_sub(1);
                    buf.clear();
                    continue;
                }
                match e.name().as_ref() {
                    b"Page" if open_page.map(|(d, _)| d) == Some(depth) => {
                        let (_, idx) = open_page.take().expect("checked");
                        new.write(&mut writer, Some(idx))?;
                    }
                    // Whatever found no page (a spread without pages)
                    // lands at spread level.
                    b"Spread" | b"MasterSpread" => new.write(&mut writer, None)?,
                    _ => {}
                }
                writer.write_event(Event::End(e))?;
                depth = depth.saturating_sub(1);
            }
            other => writer.write_event(other)?,
        }
        buf.clear();
    }
    Ok(writer.into_inner().into_inner())
}

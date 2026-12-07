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

//! The flattening plan of a page and its raster regions (engine ADR
//! 1336).
//!
//! A region is a set of transparent atoms whose footprints overlap. Its
//! image is the page as the CPU rasteriser draws it up to the region's
//! last atom, over the paper, cut to the footprints: exactly what the
//! page shows there at that point. The image is placed where the
//! region's atoms share a context (the clips and plain groups around all
//! of them), right after the last one, so the clips in force there let
//! every footprint through. Each atom is skipped where it stood.
//!
//! What the region covers that the page paints between its first atom
//! and its image stays vector underneath and shows in the image; an
//! opaque object there that nothing after it (up to the image) overlaps
//! is drawn again on top of the image — text above a drop shadow stays
//! live text.

use std::collections::{BTreeMap, HashMap};
use std::ops::Range;

use paged_compose::{DisplayCommand as C, DisplayList, Rect};

use super::{classify, overlaps, union, Atom, Classification, FlattenText, FlattenerKind};
use crate::{ExportDiagnostic, ExportError, ExportInput};

/// The most pixels one region's image may have; a larger region is drawn
/// at the resolution that fits (and the finding says which).
const MAX_REGION_PIXELS: f64 = 64.0e6;

/// One thing the walker draws in place of transparency.
pub(crate) enum FlatOp {
    /// The page as drawn up to here, over the paper, cut to `clip` (page
    /// pt rects).
    Raster {
        raster: super::FlatRaster,
        clip: Vec<Rect>,
    },
    /// Draw the opaque commands `range` again, inside the clips the
    /// `PushClip` commands `clips` push.
    Replay {
        clips: Vec<usize>,
        range: Range<usize>,
    },
    /// An opaque piece of a vector-flattened object (engine ADR 1337):
    /// `path` (page space) filled with `paint`, inside the clips `clips`
    /// (page space).
    Fill {
        path: paged_compose::PathData,
        paint: paged_compose::Paint,
        clips: Vec<paged_compose::PathData>,
    },
    /// As `Fill`, stroked.
    Stroke {
        path: paged_compose::PathData,
        paint: paged_compose::Paint,
        stroke: paged_compose::Stroke,
        clips: Vec<paged_compose::PathData>,
    },
}

/// How the walker draws a page of a PDF/X-1a or X-3 export.
#[derive(Default)]
pub(crate) struct FlattenPlan {
    /// The transparent atoms, by their first command: the last one. The
    /// walker skips them.
    pub skip: HashMap<usize, usize>,
    /// What the walker draws before the command at each index (at the
    /// list's length: after the last).
    pub before: BTreeMap<usize, Vec<FlatOp>>,
    /// Text is drawn as outlines on this page ([`FlattenText::Outlines`]).
    pub outline_text: bool,
}

/// The plan of one page.
pub(crate) fn plan_page(
    input: &ExportInput<'_>,
    list: &DisplayList,
    page_index: usize,
    device: Option<&crate::color::DeviceCmyk>,
    pictures: &mut super::InkPictures,
    diagnostics: &mut Vec<ExportDiagnostic>,
) -> Result<FlattenPlan, ExportError> {
    let classification = classify(list);
    let transparent: Vec<usize> = (0..classification.atoms.len())
        .filter(|&k| classification.atoms[k].is_transparent())
        .collect();
    if transparent.is_empty() {
        return Ok(FlattenPlan::default());
    }
    let standard = input.options.standard;
    let Some(settings) = input.options.flattener else {
        return Err(ExportError::TransparencyNotFlattened {
            standard: standard.title(),
            objects: super::transparent_objects(input.doc, &[page_index]),
        });
    };
    let mut plan = FlattenPlan {
        outline_text: settings.text == FlattenText::Outlines,
        ..Default::default()
    };

    // Engine ADR 1337 — what the vector flattener can replace by opaque
    // pieces; the rest, with why, goes to the raster regions.
    let mut vector_ops: Vec<(usize, Vec<FlatOp>)> = Vec::new();
    let mut to_raster: Vec<usize> = Vec::new();
    let mut reasons: HashMap<usize, &'static str> = HashMap::new();
    for &k in &transparent {
        if settings.kind == FlattenerKind::Vector {
            match super::vector::decompose(device, list, &classification, k) {
                Ok(ops) => {
                    let finding = ExportDiagnostic::TransparencyVectorized {
                        what: vector_what(&classification.atoms[k]),
                    };
                    if !diagnostics.contains(&finding) {
                        diagnostics.push(finding);
                    }
                    vector_ops.push((k, ops));
                    continue;
                }
                Err(reason) => {
                    reasons.insert(k, reason);
                }
            }
        }
        to_raster.push(k);
    }

    let mut inks = super::cmyk::InkLists::new(pictures);
    for region in regions(&classification, &to_raster) {
        let placed = place(
            list,
            &classification,
            &region,
            settings.preset,
            &reasons,
            page_index,
            device,
            &mut inks,
        )?;
        let finding = ExportDiagnostic::TransparencyRasterized {
            ppi: placed.ppi.round(),
            reason: placed.reason,
        };
        if !diagnostics.contains(&finding) {
            diagnostics.push(finding);
        }
        let ops = plan.before.entry(placed.at).or_default();
        ops.push(FlatOp::Raster {
            raster: placed.raster,
            clip: region.footprints.clone(),
        });
        ops.extend(placed.replays);
    }
    for &k in &transparent {
        let atom = &classification.atoms[k];
        plan.skip.insert(atom.start, atom.end);
    }
    for (k, ops) in vector_ops {
        let start = classification.atoms[k].start;
        plan.before.entry(start).or_default().extend(ops);
    }
    Ok(plan)
}

/// What a vector-flattened atom is, for its finding.
fn vector_what(atom: &Atom) -> &'static str {
    match atom.cause {
        Some(super::Cause::Opacity(_)) => "an object with an opacity",
        Some(super::Cause::Blend(_)) => "an object in a blend mode",
        _ => "a translucent object",
    }
}

/// A set of transparent atoms whose footprints overlap.
struct Region {
    /// Indices into the classification's atoms, in paint order.
    atoms: Vec<usize>,
    /// Their footprints, page pt.
    footprints: Vec<Rect>,
}

impl Region {
    fn bounds(&self) -> Rect {
        self.footprints
            .iter()
            .copied()
            .reduce(union)
            .unwrap_or(Rect {
                x: 0.0,
                y: 0.0,
                w: 0.0,
                h: 0.0,
            })
    }
}

/// Group `atoms` (transparent, by index) into regions: two atoms whose
/// footprints overlap are in one region. An atom that paints nothing
/// needs no image.
fn regions(classification: &Classification, atoms: &[usize]) -> Vec<Region> {
    let painted: Vec<(usize, Rect)> = atoms
        .iter()
        .filter_map(|&k| {
            let e = classification.atoms[k].extent?;
            (e.w > 0.0 && e.h > 0.0).then_some((k, e))
        })
        .collect();
    // Union-find over the footprints.
    let mut parent: Vec<usize> = (0..painted.len()).collect();
    fn root(parent: &mut [usize], mut a: usize) -> usize {
        while parent[a] != a {
            parent[a] = parent[parent[a]];
            a = parent[a];
        }
        a
    }
    for a in 0..painted.len() {
        for b in a + 1..painted.len() {
            if overlaps(painted[a].1, painted[b].1) {
                let (ra, rb) = (root(&mut parent, a), root(&mut parent, b));
                if ra != rb {
                    parent[ra.max(rb)] = ra.min(rb);
                }
            }
        }
    }
    let mut by_root: BTreeMap<usize, Region> = BTreeMap::new();
    for (i, &(k, e)) in painted.iter().enumerate() {
        let r = root(&mut parent, i);
        let region = by_root.entry(r).or_insert_with(|| Region {
            atoms: Vec::new(),
            footprints: Vec::new(),
        });
        region.atoms.push(k);
        region.footprints.push(e);
    }
    by_root.into_values().collect()
}

/// A region's image, where it goes and what is drawn again over it.
struct Placed {
    /// The command index the image is drawn before.
    at: usize,
    raster: super::FlatRaster,
    ppi: f32,
    reason: &'static str,
    replays: Vec<FlatOp>,
}

fn place(
    list: &DisplayList,
    classification: &Classification,
    region: &Region,
    preset: super::FlattenerPreset,
    reasons: &HashMap<usize, &'static str>,
    page_index: usize,
    device: Option<&crate::color::DeviceCmyk>,
    inks: &mut super::cmyk::InkLists<'_>,
) -> Result<Placed, ExportError> {
    let atoms = &classification.atoms;
    let members: Vec<&Atom> = region.atoms.iter().map(|&k| &atoms[k]).collect();
    let first = members.iter().map(|a| a.start).min().unwrap_or(0);
    let last = members
        .iter()
        .max_by_key(|a| a.end)
        .expect("a region has an atom");
    // The context every member shares, and the image's place in it: right
    // after the last member, or after the bracket that holds it there.
    let depth = members
        .iter()
        .map(|a| common_prefix(&a.context, &last.context))
        .min()
        .unwrap_or(0);
    let at = if last.context.len() == depth {
        last.end + 1
    } else {
        let bracket = last.context[depth];
        classification
            .closes
            .get(&bracket)
            .copied()
            .unwrap_or(list.commands.len() - 1)
            + 1
    };
    let bounds = region.bounds();

    // Hard edges in the region — text, line art, a transparent object
    // with a hard edge — want the line-art resolution; a soft effect
    // (shadow, glow, feather, a layer effect) is drawn at the smooth one,
    // as InDesign draws effects at the document's raster-effects
    // resolution, whatever else the region holds (a blur's cost grows
    // with the square of the resolution).
    let soft = members.iter().any(|a| a.cause.is_some_and(|c| c.soft()));
    let hard = !soft && members.iter().any(|a| a.cause.is_some_and(|c| !c.soft()))
        || !soft
            && atoms.iter().any(|a| {
                a.cause.is_none()
                    && a.start < at
                    && a.extent.is_some_and(|e| {
                        region.footprints.iter().any(|f| overlaps(e, *f)) && !covers(e, bounds)
                    })
                    && !matches!(
                        list.commands[a.start],
                        C::Image { .. } | C::MeshShade { .. }
                    )
            });
    let mut ppi = if hard {
        preset.line_art_ppi()
    } else {
        preset.smooth_ppi()
    };
    let pixels = |ppi: f32| {
        let k = f64::from(ppi) / 72.0;
        (f64::from(bounds.w) * k).ceil() * (f64::from(bounds.h) * k).ceil()
    };
    if pixels(ppi) > MAX_REGION_PIXELS {
        ppi = (f64::from(ppi) * (MAX_REGION_PIXELS / pixels(ppi)).sqrt()).floor() as f32;
    }
    let raster = super::cmyk::rasterize(list, at, bounds, ppi, device, inks).ok_or_else(|| {
        ExportError::FlattenIncomplete {
            page_index,
            what: format!(
                "a region at {:.0}, {:.0} pt could not be drawn",
                bounds.x, bounds.y
            ),
        }
    })?;
    let reason = region
        .atoms
        .iter()
        .find_map(|k| reasons.get(k).copied())
        .unwrap_or(match last.cause {
            Some(c) if c.soft() => "soft edges",
            _ => "the raster flattener",
        });

    // What the image covers and nothing after it overlaps, drawn again.
    let mut lifted: Vec<(Vec<usize>, Range<usize>)> = Vec::new();
    for (k, x) in atoms.iter().enumerate() {
        if x.cause.is_some() || x.start < first || x.end >= at {
            continue;
        }
        let Some(ex) = x.extent else { continue };
        if !region.footprints.iter().any(|f| overlaps(ex, *f)) {
            continue;
        }
        let covered_later = atoms[k + 1..]
            .iter()
            .take_while(|y| y.start < at)
            .any(|y| y.extent.is_some_and(|ey| overlaps(ex, ey)));
        if covered_later {
            continue;
        }
        let clips: Vec<usize> = x.context[depth.min(x.context.len())..]
            .iter()
            .copied()
            .filter(|&c| matches!(list.commands[c], C::PushClip { .. }))
            .collect();
        match lifted.last_mut() {
            Some((c, r)) if *c == clips && r.end == x.start => r.end = x.end + 1,
            _ => lifted.push((clips, x.start..x.end + 1)),
        }
    }
    Ok(Placed {
        at,
        raster,
        ppi,
        reason,
        replays: lifted
            .into_iter()
            .map(|(clips, range)| FlatOp::Replay { clips, range })
            .collect(),
    })
}

fn common_prefix(a: &[usize], b: &[usize]) -> usize {
    a.iter().zip(b).take_while(|(x, y)| x == y).count()
}

/// `outer` covers `inner` entirely.
fn covers(outer: Rect, inner: Rect) -> bool {
    outer.x <= inner.x
        && outer.y <= inner.y
        && outer.x + outer.w >= inner.x + inner.w
        && outer.y + outer.h >= inner.y + inner.h
}

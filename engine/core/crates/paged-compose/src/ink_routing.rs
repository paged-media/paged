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

//! Engine ADR 1391 — the Ink Manager's output routing, one rule for every
//! reader of plates.
//!
//! A spot ink's swatch never changes when the Ink Manager converts it to
//! process or aliases it to another ink (Concept 2, AC-8): the decision
//! takes effect where plates are made. The PDF export, the separations
//! plate view and the ink-coverage reading all ask [`InkRouting`] which
//! plate a spot ink lands on, so the three cannot disagree.

use crate::display_list::{DisplayList, Paint, SpotInk, SpotInkId};

/// Where a spot ink's colour goes on output.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum InkDestination<'a> {
    /// Separated as process: its CMYK alternate, on the four process
    /// plates.
    Process,
    /// On the plate of the spot ink of this name (its own, or the end of
    /// its alias chain).
    Spot(&'a str),
}

/// The Ink Manager's output settings, keyed by the spot ink's name (the
/// IDML `<Color Self>` id the display list's [`SpotInk::name`] carries).
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct InkRouting {
    /// Spot inks separated as process.
    pub convert_to_process: Vec<String>,
    /// Spot ink → the spot ink whose plate it prints on.
    pub aliases: Vec<(String, String)>,
}

/// The longest alias chain followed; a longer one (or a cycle, which the
/// Ink Manager refuses) stops at the ink reached.
const MAX_ALIAS_HOPS: usize = 16;

impl InkRouting {
    /// No conversion and no alias: every ink on its own plate.
    pub fn is_identity(&self) -> bool {
        self.convert_to_process.is_empty() && self.aliases.is_empty()
    }

    fn converts(&self, name: &str) -> bool {
        self.convert_to_process.iter().any(|n| n == name)
    }

    fn alias_of(&self, name: &str) -> Option<&str> {
        self.aliases
            .iter()
            .find(|(from, _)| from == name)
            .map(|(_, to)| to.as_str())
    }

    /// The plate the spot ink `name` prints on: process when it (or the
    /// ink its alias chain ends at) converts to process, else the last
    /// ink of its alias chain, else its own.
    pub fn destination<'a>(&'a self, name: &'a str) -> InkDestination<'a> {
        let mut at = name;
        for _ in 0..MAX_ALIAS_HOPS {
            if self.converts(at) {
                return InkDestination::Process;
            }
            match self.alias_of(at) {
                Some(next) if next != at => at = next,
                _ => break,
            }
        }
        if self.converts(at) {
            InkDestination::Process
        } else {
            InkDestination::Spot(at)
        }
    }

    /// The output plate names of `spots` after routing, in first-seen
    /// order, each once: what a separation of a page using them shows
    /// besides the four process plates.
    pub fn plates_of<'a>(&'a self, spots: impl IntoIterator<Item = &'a str>) -> Vec<&'a str> {
        let mut out: Vec<&str> = Vec::new();
        for name in spots {
            if let InkDestination::Spot(p) = self.destination(name) {
                if !out.contains(&p) {
                    out.push(p);
                }
            }
        }
        out
    }
}

impl SpotInk {
    /// How much of this ink a paint of it carries, 0..=1: the heaviest
    /// channel of the paint (the alternate × the use's tint) over the
    /// heaviest channel of the alternate at full strength. 0 for an ink
    /// whose alternate is paper.
    pub fn tint_of(&self, paint_cmyk: [f32; 4]) -> f32 {
        let alt_max = self
            .cmyk_alternate
            .iter()
            .map(|v| *v as f32 / 255.0)
            .fold(0.0_f32, f32::max);
        if alt_max <= f32::EPSILON {
            return 0.0;
        }
        let [c, m, y, k] = paint_cmyk;
        (c.max(m).max(y).max(k) / alt_max).clamp(0.0, 1.0)
    }
}

/// The inks a [`Paint::Cmyk`] puts down once routed: the four process
/// channels (0..=1) and at most one spot plate with its tint.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct RoutedInks<'a> {
    pub process: [f32; 4],
    pub spot: Option<(&'a str, f32)>,
}

impl<'a> RoutedInks<'a> {
    /// The ink `paint` puts down after `routing`; `None` for a paint with
    /// no ink decomposition (an RGB or Lab colour, a gradient, a pattern).
    /// A spot id the list does not hold falls back to the process channels,
    /// as the rasterizer's plane state does.
    pub fn of(list: &'a DisplayList, routing: &'a InkRouting, paint: &Paint) -> Option<Self> {
        let Paint::Cmyk {
            c, m, y, k, spot, ..
        } = *paint
        else {
            return None;
        };
        let process = [c, m, y, k].map(|v| v.clamp(0.0, 1.0));
        let ink = spot.and_then(|SpotInkId(id)| list.spot_ink(SpotInkId(id)));
        Some(match ink {
            Some(ink) => match routing.destination(&ink.name) {
                InkDestination::Process => RoutedInks {
                    process,
                    spot: None,
                },
                InkDestination::Spot(plate) => RoutedInks {
                    process: [0.0; 4],
                    spot: Some((plate, ink.tint_of(process))),
                },
            },
            None => RoutedInks {
                process,
                spot: None,
            },
        })
    }
}

/// Where one routed spot ink's paints go: the new spot (`None`: process
/// CMYK) and, for an alias, the channel scale.
type SpotRoute = (Option<SpotInkId>, Option<[f32; 4]>);

impl InkRouting {
    /// `list` with every spot paint moved to the plate it routes to: a
    /// converted ink becomes plain process CMYK (its alternate × its
    /// tint, the channels it already carries), an aliased one a paint of
    /// the target ink at the same tint (the target's alternate taken from
    /// `alternates` by name, else from the list, else the ink's own). A
    /// list nothing in which is routed is borrowed. What a separation of
    /// the page reads (the plane state of `paged-gpu`'s CPU lane).
    pub fn route_list<'l>(
        &self,
        list: &'l DisplayList,
        alternates: &[(String, [u8; 4])],
    ) -> std::borrow::Cow<'l, DisplayList> {
        let routed =
            |name: &str| !matches!(self.destination(name), InkDestination::Spot(p) if p == name);
        if self.is_identity() || !list.spot_inks.iter().any(|s| routed(&s.name)) {
            return std::borrow::Cow::Borrowed(list);
        }
        let mut out = list.clone();
        // Old spot id → the paint's new spot (None: process) and the
        // channel scale for an alias.
        let mut map: Vec<Option<SpotRoute>> = vec![None; list.spot_inks.len()];
        for (i, ink) in list.spot_inks.iter().enumerate() {
            if !routed(&ink.name) {
                continue;
            }
            map[i] = Some(match self.destination(&ink.name) {
                InkDestination::Process => (None, None),
                InkDestination::Spot(target) => {
                    let alt = alternates
                        .iter()
                        .find(|(n, _)| n == target)
                        .map(|(_, a)| *a)
                        .or_else(|| {
                            list.spot_inks
                                .iter()
                                .find(|s| s.name == target)
                                .map(|s| s.cmyk_alternate)
                        })
                        .unwrap_or(ink.cmyk_alternate);
                    let id = out.push_spot_ink(SpotInk::cmyk(target, alt));
                    (Some(id), Some(alt.map(|v| v as f32 / 255.0)))
                }
            });
        }
        let reroute = |paint: &mut Paint| {
            if let Paint::Cmyk {
                c, m, y, k, spot, ..
            } = paint
            {
                let Some(SpotInkId(id)) = *spot else {
                    return;
                };
                let Some(Some((new_spot, scale))) = map.get(id as usize) else {
                    return;
                };
                if let Some(alt) = scale {
                    let t = list.spot_inks[id as usize].tint_of([*c, *m, *y, *k]);
                    [*c, *m, *y, *k] = alt.map(|v| v * t);
                }
                *spot = *new_spot;
            }
        };
        for cmd in out.commands.iter_mut() {
            match cmd {
                crate::DisplayCommand::FillPath { paint, .. }
                | crate::DisplayCommand::FillPathBlend { paint, .. }
                | crate::DisplayCommand::FillPathOverprint { paint, .. }
                | crate::DisplayCommand::StrokePath { paint, .. }
                | crate::DisplayCommand::StrokePathOverprint { paint, .. } => reroute(paint),
                _ => {}
            }
        }
        std::borrow::Cow::Owned(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn routing(convert: &[&str], aliases: &[(&str, &str)]) -> InkRouting {
        InkRouting {
            convert_to_process: convert.iter().map(|s| s.to_string()).collect(),
            aliases: aliases
                .iter()
                .map(|(a, b)| (a.to_string(), b.to_string()))
                .collect(),
        }
    }

    #[test]
    fn an_ink_keeps_its_plate_unless_routed() {
        let r = InkRouting::default();
        assert!(r.is_identity());
        assert_eq!(
            r.destination("Color/Red"),
            InkDestination::Spot("Color/Red")
        );
    }

    #[test]
    fn convert_and_alias_route_the_plate() {
        let r = routing(&["Color/Gold"], &[("Color/Red 2", "Color/Red")]);
        assert_eq!(r.destination("Color/Gold"), InkDestination::Process);
        assert_eq!(
            r.destination("Color/Red 2"),
            InkDestination::Spot("Color/Red")
        );
        assert_eq!(
            r.plates_of(["Color/Red", "Color/Red 2", "Color/Gold"]),
            vec!["Color/Red"]
        );
    }

    #[test]
    fn an_alias_chain_ends_at_its_last_ink_and_a_cycle_stops() {
        let r = routing(
            &["Color/C"],
            &[("Color/A", "Color/B"), ("Color/B", "Color/C")],
        );
        assert_eq!(r.destination("Color/A"), InkDestination::Process);
        let cyc = routing(&[], &[("Color/A", "Color/B"), ("Color/B", "Color/A")]);
        assert!(matches!(
            cyc.destination("Color/A"),
            InkDestination::Spot(_)
        ));
    }

    #[test]
    fn routing_a_list_moves_its_spot_paints() {
        let mut list = DisplayList::new();
        let red = list.push_spot_ink(SpotInk::cmyk("Color/Red", [0, 255, 204, 0]));
        let red2 = list.push_spot_ink(SpotInk::cmyk("Color/Red 2", [0, 255, 255, 0]));
        let gold = list.push_spot_ink(SpotInk::cmyk("Color/Gold", [0, 51, 204, 0]));
        let paint = |spot, cmyk: [f32; 4]| Paint::Cmyk {
            c: cmyk[0],
            m: cmyk[1],
            y: cmyk[2],
            k: cmyk[3],
            rgb: crate::Color::BLACK,
            spot: Some(spot),
        };
        let r = crate::Rect {
            x: 0.0,
            y: 0.0,
            w: 1.0,
            h: 1.0,
        };
        crate::emit_rect(r, paint(red, [0.0, 1.0, 0.8, 0.0]), &mut list);
        crate::emit_rect(r, paint(red2, [0.0, 0.5, 0.5, 0.0]), &mut list);
        crate::emit_rect(r, paint(gold, [0.0, 0.2, 0.8, 0.0]), &mut list);
        assert!(matches!(
            InkRouting::default().route_list(&list, &[]),
            std::borrow::Cow::Borrowed(_)
        ));
        let routing = routing(&["Color/Gold"], &[("Color/Red 2", "Color/Red")]);
        let out = routing.route_list(&list, &[]);
        let paints: Vec<Paint> = out
            .commands
            .iter()
            .filter_map(|c| match c {
                crate::DisplayCommand::FillPath { paint, .. } => Some(*paint),
                _ => None,
            })
            .collect();
        // Red unchanged; Red 2 at half strength on Red's plate; Gold process.
        assert_eq!(paints[0], paint(red, [0.0, 1.0, 0.8, 0.0]));
        let Paint::Cmyk { m, y, spot, .. } = paints[1] else {
            panic!()
        };
        assert_eq!(spot, Some(red));
        assert!((m - 0.5).abs() < 1e-3 && (y - 0.4).abs() < 1e-3, "{m} {y}");
        let Paint::Cmyk { m, y, spot, .. } = paints[2] else {
            panic!()
        };
        assert_eq!(spot, None);
        assert!((m - 0.2).abs() < 1e-6 && (y - 0.8).abs() < 1e-6);
    }

    #[test]
    fn a_spot_tint_is_its_heaviest_channel_over_the_alternate() {
        let ink = SpotInk::cmyk("Color/Red", [0, 255, 204, 0]);
        assert!((ink.tint_of([0.0, 0.5, 0.4, 0.0]) - 0.5).abs() < 1e-6);
        assert_eq!(SpotInk::cmyk("Color/P", [0; 4]).tint_of([0.5; 4]), 0.0);
    }
}

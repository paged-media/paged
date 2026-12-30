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

//! New colours for artwork: the rules of a colour wheel, fewer colours, and
//! the nearest of a set. Likeness is distance in Lab; a wheel is hue,
//! saturation and brightness. The same colours in always give the same out.

use crate::lab::srgb_to_lab_d50;
use crate::math::{hsb_to_rgb, rgb_to_hsb};

/// Red, green and blue, 0 to 255.
pub type Rgb = [u8; 3];

/// Which colours go with a base colour.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Rule {
    Complementary,
    Analogous,
    Triadic,
    SplitComplementary,
    Tetradic,
    Monochromatic,
    Shades,
    Tints,
}

impl Rule {
    pub fn named(name: &str) -> Option<Self> {
        Some(match name {
            "complementary" => Self::Complementary,
            "analogous" => Self::Analogous,
            "triadic" => Self::Triadic,
            "splitComplementary" => Self::SplitComplementary,
            "tetradic" => Self::Tetradic,
            "monochromatic" => Self::Monochromatic,
            "shades" => Self::Shades,
            "tints" => Self::Tints,
            _ => return None,
        })
    }
}

/// A colour of some artwork and how often it is used.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Used {
    pub rgb: Rgb,
    pub weight: f64,
}

/// Hue in turns, saturation and brightness from 0 to 1.
type Hsb = [f64; 3];

fn hsb(c: Rgb) -> Hsb {
    rgb_to_hsb(c.map(|v| f64::from(v) / 255.0))
}

fn rgb([h, s, b]: Hsb) -> Rgb {
    hsb_to_rgb(h.rem_euclid(1.0), s, b).map(|v| (v * 255.0).round() as u8)
}

fn distance(a: Rgb, b: Rgb) -> f64 {
    apart(lab(a), lab(b))
}

fn lab(c: Rgb) -> [f64; 3] {
    srgb_to_lab_d50(c.map(|v| f32::from(v) / 255.0)).map(f64::from)
}

fn apart(a: [f64; 3], b: [f64; 3]) -> f64 {
    let [l, x, y] = [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
    (l * l + x * x + y * y).sqrt()
}

/// The colours that go with `base`, which is the first of them.
pub fn harmony(base: Rgb, rule: Rule) -> Vec<Rgb> {
    let [h, s, b] = hsb(base);
    let hues = |by: &[f64]| by.iter().map(|d| rgb([h + d / 360.0, s, b])).collect();
    let others: Vec<Rgb> = match rule {
        Rule::Complementary => hues(&[180.0]),
        Rule::Analogous => hues(&[-30.0, 30.0]),
        Rule::Triadic => hues(&[120.0, 240.0]),
        Rule::SplitComplementary => hues(&[150.0, 210.0]),
        Rule::Tetradic => hues(&[90.0, 180.0, 270.0]),
        Rule::Shades => [0.8, 0.6, 0.4, 0.2].map(|f| rgb([h, s, b * f])).to_vec(),
        Rule::Tints => [0.75, 0.5, 0.3, 0.15]
            .map(|f| rgb([h, s * f, b + (1.0 - b) * (1.0 - f)]))
            .to_vec(),
        Rule::Monochromatic => [[1.0, 0.7], [0.6, 1.0], [1.0, 0.45], [0.3, 1.0]]
            .map(|[fs, fb]| rgb([h, s * fs, b * fb]))
            .to_vec(),
    };
    std::iter::once(base).chain(others).collect()
}

/// `colors` with every hue turned by `degrees`; a grey stays.
pub fn turned(colors: &[Rgb], degrees: f64) -> Vec<Rgb> {
    let turn = |c: &Rgb| match hsb(*c) {
        [_, 0.0, _] => *c,
        _ if degrees == 0.0 => *c,
        [h, s, b] => rgb([h + degrees / 360.0, s, b]),
    };
    colors.iter().map(turn).collect()
}

/// The colour a harmony of `colors` starts from: the one used most that is no
/// grey, else the one used most.
pub fn base_of(colors: &[Used]) -> Option<Rgb> {
    let most = |a: Used, b: Used| if b.weight > a.weight { b } else { a };
    let colorful = colors.iter().copied().filter(|c| !is_neutral(c.rgb));
    let base = colorful.reduce(most);
    base.or_else(|| colors.iter().copied().reduce(most))
        .map(|c| c.rgb)
}

/// Whether a colour is as good as black, white or grey.
pub fn is_neutral(c: Rgb) -> bool {
    let [_, s, b] = hsb(c);
    s < 0.08 || b < 0.08
}

/// Which of `library` is most like `c`.
pub fn nearest(c: Rgb, library: &[Rgb]) -> Option<usize> {
    let near = library.iter().map(|l| distance(c, *l)).enumerate();
    near.min_by(|a, b| a.1.total_cmp(&b.1)).map(|(i, _)| i)
}

/// `colors` in at most `count` groups of alike ones: the group of each, and
/// how many there are. The first group starts at the colour used most, every
/// other one at the colour least like the starts before it.
fn grouped(colors: &[Used], count: usize) -> (Vec<usize>, usize) {
    let labs: Vec<_> = colors.iter().map(|c| lab(c.rgb)).collect();
    let heaviest = |i: usize, j: usize| match colors[j].weight > colors[i].weight {
        true => j,
        false => i,
    };
    let Some(first) = (0..colors.len()).reduce(heaviest).filter(|_| count > 0) else {
        return (Vec::new(), 0);
    };
    let mut centres = vec![labs[first]];
    while centres.len() < count {
        let from = |l: &[f64; 3]| {
            let to = centres.iter().map(|c| apart(*l, *c));
            to.fold(f64::INFINITY, f64::min)
        };
        let farther = |a: (usize, f64), b: (usize, f64)| if b.1 > a.1 { b } else { a };
        let far = labs.iter().map(from).enumerate().reduce(farther);
        match far {
            Some((i, d)) if d > 1e-9 => centres.push(labs[i]),
            _ => break,
        }
    }
    let assign = |centres: &[[f64; 3]]| -> Vec<usize> {
        let nearest = |l: &[f64; 3]| {
            let to = centres.iter().map(|c| apart(*l, *c)).enumerate();
            to.min_by(|a, b| a.1.total_cmp(&b.1)).map_or(0, |(i, _)| i)
        };
        labs.iter().map(nearest).collect()
    };
    let mut of = assign(&centres);
    for _ in 0..24 {
        let mut sums = vec![[0.0; 4]; centres.len()];
        for ((l, c), g) in labs.iter().zip(colors).zip(&of) {
            let w = if c.weight > 0.0 { c.weight } else { 1e-6 };
            let sum = &mut sums[*g];
            *sum = [
                sum[0] + l[0] * w,
                sum[1] + l[1] * w,
                sum[2] + l[2] * w,
                sum[3] + w,
            ];
        }
        for (centre, [l, a, b, w]) in centres.iter_mut().zip(sums) {
            if w > 0.0 {
                *centre = [l / w, a / w, b / w];
            }
        }
        let next = assign(&centres);
        if next == of {
            break;
        }
        of = next;
    }
    (of, centres.len())
}

/// The colour used most in every group.
fn leads(colors: &[Used], of: &[usize], groups: usize) -> Vec<Option<usize>> {
    let mut lead: Vec<Option<usize>> = vec![None; groups];
    for (i, g) in of.iter().enumerate() {
        if lead[*g].is_none_or(|l| colors[i].weight > colors[l].weight) {
            lead[*g] = Some(i);
        }
    }
    lead
}

/// `colors` as at most `count` of them: which one each becomes.
pub fn reduced(colors: &[Used], count: usize) -> Vec<usize> {
    let (of, groups) = grouped(colors, count);
    let lead = leads(colors, &of, groups);
    let own = of.iter().enumerate();
    own.map(|(i, g)| lead[*g].unwrap_or(i)).collect()
}

/// `colors` in the colours of `harmony`: groups of alike ones take its
/// colours, the one used most the first, and inside a group every colour keeps
/// how it differs from the one used most, so light stays light. Greys stay,
/// unless `neutrals`.
pub fn harmonized(colors: &[Used], harmony: &[Rgb], neutrals: bool) -> Vec<Rgb> {
    let mut out: Vec<Rgb> = colors.iter().map(|c| c.rgb).collect();
    let moving: Vec<usize> = (0..colors.len())
        .filter(|i| neutrals || !is_neutral(colors[*i].rgb))
        .collect();
    let own: Vec<Used> = moving.iter().map(|i| colors[*i]).collect();
    let (of, groups) = grouped(&own, harmony.len());
    let lead = leads(&own, &of, groups);
    let weight = |g: usize| -> f64 {
        let in_it = own.iter().zip(&of).filter(|(_, h)| **h == g);
        in_it.map(|(c, _)| c.weight).sum()
    };
    let mut rank: Vec<usize> = (0..groups).collect();
    rank.sort_by(|a, b| weight(*b).total_cmp(&weight(*a)));
    for (j, g) in of.iter().enumerate() {
        let place = rank.iter().position(|r| r == g).unwrap_or(0);
        let to = hsb(harmony[place % harmony.len()]);
        let from = hsb(own[lead[*g].unwrap_or(j)].rgb);
        let c = hsb(own[j].rgb);
        out[moving[j]] = rgb([
            to[0] + c[0] - from[0],
            (to[1] + c[1] - from[1]).clamp(0.0, 1.0),
            (to[2] + c[2] - from[2]).clamp(0.0, 1.0),
        ]);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn used(rgb: Rgb, weight: f64) -> Used {
        Used { rgb, weight }
    }

    #[test]
    fn a_rule_turns_the_hue_and_a_turn_turns_them_all() {
        let red = [255, 0, 0];
        assert_eq!(harmony(red, Rule::Complementary), [red, [0, 255, 255]]);
        assert_eq!(harmony(red, Rule::Triadic), [red, [0, 255, 0], [0, 0, 255]]);
        assert_eq!(turned(&[red, [9, 9, 9]], 120.0), [[0, 255, 0], [9, 9, 9]]);
        for rule in [Rule::Shades, Rule::Tints, Rule::Monochromatic] {
            assert_eq!(harmony(red, rule).len(), 5);
        }
    }

    #[test]
    fn a_harmony_starts_from_the_colour_used_most_that_is_no_grey() {
        let grey = used([90, 90, 90], 9.0);
        let colors = [grey, used([200, 0, 0], 2.0), used([0, 0, 200], 2.0)];
        assert_eq!(base_of(&colors), Some([200, 0, 0]));
        assert_eq!(base_of(&[grey]), Some(grey.rgb));
        assert_eq!(base_of(&[]), None);
        assert_eq!(
            Rule::named("splitComplementary"),
            Some(Rule::SplitComplementary)
        );
        assert_eq!(Rule::named("clash"), None);
    }

    #[test]
    fn fewer_colours_are_the_ones_used_most() {
        let colors = [
            used([200, 0, 0], 5.0),
            used([210, 10, 10], 1.0),
            used([0, 0, 200], 2.0),
            used([0, 10, 210], 3.0),
        ];
        assert_eq!(reduced(&colors, 2), [0, 0, 3, 3]);
        assert_eq!(reduced(&colors, 1), [0, 0, 0, 0]);
        assert_eq!(reduced(&colors, 9), [0, 1, 2, 3]);
        assert!(reduced(&[], 2).is_empty());
    }

    #[test]
    fn a_harmony_keeps_light_and_dark_and_greys() {
        let colors = [
            used([200, 0, 0], 5.0),
            used([100, 0, 0], 1.0),
            used([128, 128, 128], 9.0),
        ];
        let to = harmonized(&colors, &[[0, 0, 200]], false);
        assert_eq!(to, [[0, 0, 200], [0, 0, 100], [128, 128, 128]]);
        assert_ne!(harmonized(&colors, &[[0, 0, 200]], true)[2], [128; 3]);
        assert_eq!(harmonized(&colors, &[], false)[0], [200, 0, 0]);
    }

    #[test]
    fn the_nearest_is_the_one_that_looks_like_it() {
        let library = [[0, 0, 0], [250, 10, 10], [0, 200, 0]];
        assert_eq!(nearest([255, 0, 0], &library), Some(1));
        assert_eq!(nearest([255, 0, 0], &[]), None);
    }
}

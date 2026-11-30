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

//! tintbox against lcms2 through `cms::Transform`: every intent, with and
//! without black-point compensation, over dense grids, 8-bit and float.
//! The 8-bit results must be the same bytes; float results are reported.
//! The 8-bit grids repeat every third pixel, so the one-pixel cache of
//! both CMMs answers part of each run.
//!
//! Profiles: the built-in sRGB and gray (always), the corpus CMYK profile
//! (`scripts/fetch-profiles.sh`; reported unavailable without it), and any
//! ICC files listed in `PAGED_TINTBOX_PROFILES` (separated by the
//! platform's path separator). The engine's tintbox is the fork in
//! `vendor/tintbox`; these tests are what hold its changes to lcms2.

#![cfg(all(feature = "tintbox", not(target_arch = "wasm32")))]

use std::path::PathBuf;

use paged_color::cms::{Backend, Intent, Layout, ProfileRef, Rendering, Space, Transform};
use paged_test_resources::{unavailable, Resource};

const INTENTS: [Intent; 4] = [
    Intent::Perceptual,
    Intent::RelativeColorimetric,
    Intent::Saturation,
    Intent::AbsoluteColorimetric,
];

/// The colour space an ICC profile's header names (bytes 16..20).
fn space_of(bytes: &[u8]) -> Option<Space> {
    match bytes.get(16..20)? {
        b"RGB " => Some(Space::Rgb),
        b"CMYK" => Some(Space::Cmyk),
        b"GRAY" => Some(Space::Gray),
        _ => None,
    }
}

fn grid(space: Space) -> Vec<u8> {
    let mut v = Vec::new();
    match space {
        Space::Gray => v.extend(0..=255u8),
        Space::Rgb => {
            for r in (0..=255u16).step_by(5) {
                for g in (0..=255u16).step_by(5) {
                    for b in (0..=255u16).step_by(5) {
                        v.extend([r as u8, g as u8, b as u8]);
                    }
                }
            }
        }
        Space::Cmyk => {
            for c in (0..=255u16).step_by(17) {
                for m in (0..=255u16).step_by(17) {
                    for y in (0..=255u16).step_by(17) {
                        for k in (0..=255u16).step_by(17) {
                            v.extend([c as u8, m as u8, y as u8, k as u8]);
                        }
                    }
                }
            }
        }
        Space::Lab => unreachable!("no Lab source grid"),
    }
    v
}

/// `grid` with every third pixel twice in a row.
fn with_repeats(grid: &[u8], channels: usize) -> Vec<u8> {
    let mut v = Vec::with_capacity(grid.len() * 4 / 3 + channels);
    for (i, px) in grid.chunks_exact(channels).enumerate() {
        v.extend_from_slice(px);
        if i % 3 == 0 {
            v.extend_from_slice(px);
        }
    }
    v
}

struct Named {
    name: String,
    bytes: Option<Vec<u8>>,
    space: Space,
}

impl Named {
    fn profile(&self) -> ProfileRef<'_> {
        match &self.bytes {
            Some(b) => ProfileRef::Icc(b),
            None if self.space == Space::Gray => ProfileRef::Gray(2.2),
            None => ProfileRef::Srgb,
        }
    }
}

fn built_ins() -> Vec<Named> {
    vec![
        Named {
            name: "built-in sRGB".into(),
            bytes: None,
            space: Space::Rgb,
        },
        Named {
            name: "built-in gray 2.2".into(),
            bytes: None,
            space: Space::Gray,
        },
    ]
}

/// The ICC files: the corpus CMYK profile (or its report as unavailable)
/// and `PAGED_TINTBOX_PROFILES`.
fn files() -> Vec<Named> {
    let mut paths: Vec<PathBuf> = Vec::new();
    match paged_color::test_profiles::find_cmyk_profile(env!("CARGO_MANIFEST_DIR")) {
        Some(found) => paths.push(found.path().to_path_buf()),
        None => unavailable(Resource::Icc, paged_color::test_profiles::NO_PROFILE_HINT),
    }
    if let Some(list) = std::env::var_os("PAGED_TINTBOX_PROFILES") {
        paths.extend(std::env::split_paths(&list));
    }
    let mut out = Vec::new();
    for path in paths {
        let bytes = std::fs::read(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()));
        let space = space_of(&bytes)
            .unwrap_or_else(|| panic!("{}: not a gray, RGB or CMYK profile", path.display()));
        let name = path
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default();
        out.push(Named {
            name,
            bytes: Some(bytes),
            space,
        });
    }
    out
}

fn transform(backend: Backend, s: &Named, d: &Named, r: Rendering) -> Option<Transform> {
    Transform::new(
        backend,
        s.profile(),
        Layout::new(s.space, false),
        d.profile(),
        Layout::new(d.space, false),
        r,
    )
    .ok()
}

/// What a set of conversions compared, and where tintbox and lcms2 parted.
#[derive(Default)]
struct Tally {
    conversions: usize,
    samples: usize,
    max_float: f32,
    failures: Vec<String>,
}

impl Tally {
    /// Both CMMs from `s` to `d` under every intent, BPC off and on.
    fn compare(&mut self, s: &Named, d: &Named) {
        let plain = grid(s.space);
        let input = with_repeats(&plain, s.space.channels());
        let n = input.len() / s.space.channels();
        let nf = plain.len() / s.space.channels();
        let input_f: Vec<f32> = plain.iter().map(|&v| f32::from(v) / 255.0).collect();
        for intent in INTENTS {
            for bpc in [false, true] {
                let r = Rendering::new(intent, bpc);
                let (lc, tb) = match (
                    transform(Backend::Lcms2, s, d, r),
                    transform(Backend::Tintbox, s, d, r),
                ) {
                    (Some(a), Some(b)) => (a, b),
                    (None, None) => continue,
                    (a, b) => {
                        self.failures.push(format!(
                            "{} -> {} {intent:?} bpc={bpc}: lcms2 built={}, tintbox built={}",
                            s.name,
                            d.name,
                            a.is_some(),
                            b.is_some()
                        ));
                        continue;
                    }
                };
                let mut a = vec![0u8; n * d.space.channels()];
                let mut b = vec![0u8; n * d.space.channels()];
                lc.apply_u8(&input, &mut a);
                tb.apply_u8(&input, &mut b);
                let differing = a.iter().zip(&b).filter(|(x, y)| x != y).count();
                let max = a
                    .iter()
                    .zip(&b)
                    .map(|(x, y)| x.abs_diff(*y))
                    .max()
                    .unwrap_or(0);
                let mut af = vec![0f32; nf * d.space.channels()];
                let mut bf = vec![0f32; nf * d.space.channels()];
                lc.apply_f32(&input_f, &mut af);
                tb.apply_f32(&input_f, &mut bf);
                let max_f = af
                    .iter()
                    .zip(&bf)
                    .map(|(x, y)| (x - y).abs())
                    .fold(0f32, f32::max);
                self.conversions += 1;
                self.samples += a.len();
                self.max_float = self.max_float.max(max_f);
                eprintln!(
                    "{:>24} -> {:<24} {:<22} bpc={:<5} 8-bit: {differing} of {} differ (max {max}); float max {max_f:.2e}",
                    s.name,
                    d.name,
                    format!("{intent:?}"),
                    bpc,
                    a.len()
                );
                if differing != 0 {
                    self.failures.push(format!(
                        "{} -> {} {intent:?} bpc={bpc}: {differing} samples differ, max {max}",
                        s.name, d.name
                    ));
                }
            }
        }
    }

    fn check(self, what: &str) {
        eprintln!(
            "{what}: {} conversions, {} 8-bit samples compared, {} conversions differ; float max {:.2e}",
            self.conversions,
            self.samples,
            self.failures.len(),
            self.max_float
        );
        assert!(self.samples > 0, "{what}: nothing was compared");
        assert!(self.failures.is_empty(), "{}", self.failures.join("\n"));
    }
}

#[test]
fn the_built_in_profiles_convert_to_the_same_bytes_as_lcms2() {
    let all = built_ins();
    let mut tally = Tally::default();
    for s in &all {
        for d in &all {
            if !std::ptr::eq(s, d) {
                tally.compare(s, d);
            }
        }
    }
    tally.check("built-in profiles");
}

#[test]
fn icc_profiles_convert_to_the_same_bytes_as_lcms2() {
    let files = files();
    if files.is_empty() {
        return;
    }
    let all: Vec<Named> = built_ins().into_iter().chain(files).collect();
    let mut tally = Tally::default();
    for s in &all {
        for d in &all {
            if !std::ptr::eq(s, d) && (s.bytes.is_some() || d.bytes.is_some()) {
                tally.compare(s, d);
            }
        }
    }
    tally.check("ICC profiles");
}

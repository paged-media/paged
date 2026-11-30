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
//!
//! Profiles: the built-in sRGB and gray, the corpus CMYK profile when
//! present (`scripts/fetch-profiles.sh`), and any ICC files listed in
//! `PAGED_TINTBOX_PROFILES` (separated by the platform's path separator).

#![cfg(all(feature = "tintbox", not(target_arch = "wasm32")))]

use std::path::PathBuf;

use paged_color::cms::{Backend, Intent, Layout, ProfileRef, Rendering, Space, Transform};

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

fn profiles() -> Vec<Named> {
    let mut out = vec![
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
    ];
    let mut files: Vec<PathBuf> = Vec::new();
    if let Some(found) = paged_color::test_profiles::find_cmyk_profile(env!("CARGO_MANIFEST_DIR")) {
        files.push(found.path().to_path_buf());
    }
    if let Some(list) = std::env::var_os("PAGED_TINTBOX_PROFILES") {
        files.extend(std::env::split_paths(&list));
    }
    for path in files {
        let Ok(bytes) = std::fs::read(&path) else {
            continue;
        };
        let Some(space) = space_of(&bytes) else {
            continue;
        };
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

#[test]
fn tintbox_converts_to_the_same_bytes_as_lcms2() {
    let all = profiles();
    let mut compared = 0usize;
    let mut failures: Vec<String> = Vec::new();
    for s in &all {
        for d in &all {
            if std::ptr::eq(s, d) {
                continue;
            }
            let input = grid(s.space);
            let n = input.len() / s.space.channels();
            let input_f: Vec<f32> = input.iter().map(|&v| f32::from(v) / 255.0).collect();
            for intent in INTENTS {
                for bpc in [false, true] {
                    let r = Rendering::new(intent, bpc);
                    let lc = transform(Backend::Lcms2, s, d, r);
                    let tb = transform(Backend::Tintbox, s, d, r);
                    let (lc, tb) = match (lc, tb) {
                        (Some(a), Some(b)) => (a, b),
                        (None, None) => continue,
                        (a, b) => {
                            failures.push(format!(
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
                    let max = a.iter().zip(&b).map(|(x, y)| x.abs_diff(*y)).max().unwrap_or(0);
                    let mut af = vec![0f32; n * d.space.channels()];
                    let mut bf = vec![0f32; n * d.space.channels()];
                    lc.apply_f32(&input_f, &mut af);
                    tb.apply_f32(&input_f, &mut bf);
                    let max_f = af
                        .iter()
                        .zip(&bf)
                        .map(|(x, y)| (x - y).abs())
                        .fold(0f32, f32::max);
                    compared += a.len();
                    eprintln!(
                        "{:>24} -> {:<24} {:<22} bpc={:<5} 8-bit: {differing} of {} differ (max {max}); float max {max_f:.2e}",
                        s.name,
                        d.name,
                        format!("{intent:?}"),
                        bpc,
                        a.len()
                    );
                    if differing != 0 {
                        failures.push(format!(
                            "{} -> {} {intent:?} bpc={bpc}: {differing} samples differ, max {max}",
                            s.name, d.name
                        ));
                    }
                }
            }
        }
    }
    eprintln!("compared {compared} 8-bit samples");
    assert!(compared > 0, "nothing was compared");
    assert!(failures.is_empty(), "{}", failures.join("\n"));
}

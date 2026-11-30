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

//! The speed of the engine's CMM (`paged_color::cms`, tintbox) against
//! Little CMS, the C library it reimplements (natively; the dev-dependency
//! the parity tests use): transform construction and conversion of a
//! 4.2-megapixel image (8-bit; float on a quarter of it), printed as a table
//! with each time against lcms2's. Both convert the whole buffer, each
//! built as `cms::Transform` builds its conversions (lcms2's default
//! optimizer chain for 8-bit pixels, its float pipeline for float ones).
//!
//! ```sh
//! cargo run --release -p paged-color --example cms_speed
//! cargo run --release -p paged-color --example cms_speed -- \
//!     --profile some.icc --only tintbox --case "CMYK -> sRGB" --repeat 20
//! ```
//!
//! The CMYK profile is `--profile`, else the one the tests find
//! (`PAGED_CMYK_PROFILE`, then `corpus/profiles/`, `scripts/fetch-profiles.sh`).
//! `--input` picks the pixels, none of which repeats its neighbour, so a
//! CMM's one-pixel cache never hits:
//!
//! - `pattern` (the default): `i * 7919 mod 251` per sample, which repeats
//!   every 251 pixels, so a branch predictor learns part of which
//!   tetrahedron of a CLUT cell each pixel falls in;
//! - `photo`: smooth gradients with a few levels of noise, like a
//!   photograph's neighbouring pixels; the noise alone makes that choice
//!   unpredictable;
//! - `noise`: uniform random samples.
//!
//! Each transform is built, and each conversion run, `--repeat` times
//! (default 3), and the fastest is reported; `--only` (`tintbox` or
//! `lcms2`) and `--case` (a substring of the conversion) narrow the table,
//! which with a large `--repeat` makes a run to profile. On wasm32 (a
//! `wasm32-wasip1` build under a WASI host, say) only tintbox runs.

use std::time::{Duration, Instant};

use paged_color::cms::{Intent, Layout, ProfileRef, Rendering, Transform};

const WIDTH: usize = 2048;
const HEIGHT: usize = 2048;

#[derive(Clone, Copy)]
enum End {
    Srgb,
    Gray,
    Cmyk,
}

impl End {
    fn name(self) -> &'static str {
        match self {
            End::Srgb => "sRGB",
            End::Gray => "gray 2.2",
            End::Cmyk => "CMYK",
        }
    }

    fn layout(self) -> Layout {
        match self {
            End::Srgb => Layout::RGB,
            End::Gray => Layout::GRAY,
            End::Cmyk => Layout::CMYK,
        }
    }

    fn profile(self, cmyk: &[u8]) -> ProfileRef<'_> {
        match self {
            End::Srgb => ProfileRef::Srgb,
            End::Gray => ProfileRef::Gray(2.2),
            End::Cmyk => ProfileRef::Icc(cmyk),
        }
    }
}

/// The same conversions through Little CMS, the C library.
#[cfg(not(target_arch = "wasm32"))]
mod lcms {
    use lcms2::{CIExyY, Flags, Intent as LIntent, PixelFormat, Profile, ToneCurve, Transform};
    use paged_color::cms::Intent;

    use super::End;

    fn profile(end: End, cmyk: &[u8]) -> Profile {
        match end {
            End::Srgb => Profile::new_srgb(),
            End::Gray => Profile::new_gray(
                &CIExyY {
                    x: 0.3457,
                    y: 0.3585,
                    Y: 1.0,
                },
                &ToneCurve::new(f64::from(2.2f32)),
            )
            .expect("gray"),
            End::Cmyk => Profile::new_icc(cmyk).expect("lcms2 opens the profile"),
        }
    }

    fn format(end: End, float: bool) -> PixelFormat {
        match (end, float) {
            (End::Srgb, false) => PixelFormat::RGB_8,
            (End::Gray, false) => PixelFormat::GRAY_8,
            (End::Cmyk, false) => PixelFormat::CMYK_8,
            (End::Srgb, true) => PixelFormat::RGB_FLT,
            (End::Gray, true) => PixelFormat::GRAY_FLT,
            (End::Cmyk, true) => PixelFormat::CMYK_FLT,
        }
    }

    pub fn build(
        src: End,
        dst: End,
        cmyk: &[u8],
        intent: Intent,
        bpc: bool,
        float: bool,
    ) -> Transform<u8, u8> {
        let i = match intent {
            Intent::Perceptual => LIntent::Perceptual,
            Intent::RelativeColorimetric => LIntent::RelativeColorimetric,
            Intent::Saturation => LIntent::Saturation,
            Intent::AbsoluteColorimetric => LIntent::AbsoluteColorimetric,
        };
        let flags = if bpc {
            Flags::BLACKPOINT_COMPENSATION
        } else {
            Flags::default()
        };
        Transform::new_flags(
            &profile(src, cmyk),
            format(src, float),
            &profile(dst, cmyk),
            format(dst, float),
            i,
            flags,
        )
        .expect("lcms2 transform")
    }
}

struct Case {
    src: End,
    dst: End,
    intent: Intent,
    float: bool,
}

impl Case {
    fn name(&self) -> String {
        let intent = match self.intent {
            Intent::Perceptual => "perceptual",
            Intent::RelativeColorimetric => "relative + BPC",
            Intent::Saturation => "saturation",
            Intent::AbsoluteColorimetric => "absolute",
        };
        let depth = if self.float { "float" } else { "8-bit" };
        format!(
            "{} -> {} {depth}, {intent}",
            self.src.name(),
            self.dst.name()
        )
    }

    fn pixels(&self) -> usize {
        if self.float {
            WIDTH * HEIGHT / 4
        } else {
            WIDTH * HEIGHT
        }
    }
}

const fn case(src: End, dst: End, intent: Intent, float: bool) -> Case {
    Case {
        src,
        dst,
        intent,
        float,
    }
}

const CASES: [Case; 9] = {
    use End::*;
    use Intent::*;
    [
        case(Srgb, Cmyk, RelativeColorimetric, false),
        case(Srgb, Cmyk, Perceptual, false),
        case(Cmyk, Srgb, RelativeColorimetric, false),
        case(Cmyk, Srgb, Perceptual, false),
        case(Cmyk, Cmyk, RelativeColorimetric, false),
        case(Srgb, Gray, RelativeColorimetric, false),
        case(Gray, Srgb, RelativeColorimetric, false),
        case(Srgb, Cmyk, RelativeColorimetric, true),
        case(Cmyk, Srgb, RelativeColorimetric, true),
    ]
};

#[derive(Clone, Copy, PartialEq)]
enum Input {
    Pattern,
    Photo,
    Noise,
}

struct Args {
    profile: Option<String>,
    only: Option<String>,
    case: Option<String>,
    input: Input,
    repeat: usize,
}

fn args() -> Args {
    let mut out = Args {
        profile: None,
        only: None,
        case: None,
        input: Input::Pattern,
        repeat: 3,
    };
    let mut it = std::env::args().skip(1);
    while let Some(flag) = it.next() {
        let mut value = || it.next().unwrap_or_else(|| panic!("{flag} needs a value"));
        match flag.as_str() {
            "--profile" => out.profile = Some(value()),
            "--only" => out.only = Some(value()),
            "--case" => out.case = Some(value()),
            "--input" => {
                out.input = match value().as_str() {
                    "pattern" => Input::Pattern,
                    "photo" => Input::Photo,
                    "noise" => Input::Noise,
                    other => panic!("--input is pattern, photo or noise, not {other}"),
                }
            }
            "--repeat" => out.repeat = value().parse().expect("--repeat takes a count"),
            other => panic!("unknown argument {other} (see the example's header)"),
        }
    }
    out.repeat = out.repeat.max(1);
    out
}

/// `n` pixels of `channels` samples (see the header), none equal to the one
/// before it.
fn samples(input: Input, n: usize, channels: usize) -> Vec<u8> {
    let mut state: u64 = 0x9E37_79B9_7F4A_7C15;
    let mut random = move || {
        state ^= state << 13;
        state ^= state >> 7;
        state ^= state << 17;
        (state >> 24) as u8
    };
    let mut out: Vec<u8> = match input {
        Input::Pattern => (0..n * channels)
            .map(|i| (i as u64 * 7919 % 251) as u8)
            .collect(),
        Input::Noise => (0..n * channels).map(|_| random()).collect(),
        Input::Photo => (0..n)
            .flat_map(|p| {
                let (x, y) = ((p % WIDTH) as f64, (p / WIDTH) as f64);
                (0..channels)
                    .map(|c| {
                        let c = c as f64;
                        let wave = (x * 0.003 * (c + 1.0) + y * 0.002 * (c + 2.0) + c).sin();
                        let noise = f64::from(random() % 7) - 3.0;
                        (127.5 + 110.0 * wave + noise).clamp(0.0, 255.0) as u8
                    })
                    .collect::<Vec<_>>()
            })
            .collect(),
    };
    for p in 1..n {
        let (prev, this) = out.split_at_mut(p * channels);
        if prev[prev.len() - channels..] == this[..channels] {
            this[0] = this[0].wrapping_add(1);
        }
    }
    out
}

fn ms(d: Duration) -> f64 {
    d.as_secs_f64() * 1e3
}

fn main() {
    let args = args();
    let path = match &args.profile {
        Some(p) => std::path::PathBuf::from(p),
        None => match paged_color::test_profiles::find_cmyk_profile(env!("CARGO_MANIFEST_DIR")) {
            Some(found) => found.path().to_path_buf(),
            None => {
                eprintln!("{}", paged_color::test_profiles::NO_PROFILE_HINT);
                std::process::exit(2);
            }
        },
    };
    let cmyk = std::fs::read(&path).unwrap_or_else(|e| panic!("read {}: {e}", path.display()));
    let profile_name = path.file_name().unwrap_or_default().to_string_lossy();
    let input = match args.input {
        Input::Pattern => "pattern",
        Input::Photo => "photo",
        Input::Noise => "noise",
    };
    println!(
        "CMYK profile {profile_name}; {WIDTH}x{HEIGHT} {input} pixels (float: a quarter), \
         best of {} runs",
        args.repeat
    );
    println!();
    println!(
        "| {:<38} | {:<8} | {:>9} | {:>11} | {:>7} | {:>9} |",
        "conversion", "CMM", "build ms", "convert ms", "Mpx/s", "x lcms2"
    );
    println!(
        "|{:-<40}|{:-<10}|{:->11}|{:->13}|{:->9}|{:->11}|",
        "", "", "", "", "", ""
    );

    for case in &CASES {
        let name = case.name();
        if args
            .case
            .as_ref()
            .is_some_and(|c| !name.contains(c.as_str()))
        {
            continue;
        }
        let n = case.pixels();
        let input = samples(args.input, n, case.src.layout().channels());
        let input_f: Vec<f32> = input.iter().map(|&v| f32::from(v) / 255.0).collect();
        let bpc = case.intent == Intent::RelativeColorimetric;
        let channels = case.dst.layout().channels();
        let selected = |name: &str| args.only.as_ref().is_none_or(|o| o == name);
        let row = |cmm: &str, build: Duration, best: Duration, lcms2: Option<f64>| {
            let ratio = lcms2.map_or("-".to_string(), |l| format!("{:.2}", ms(best) / l));
            println!(
                "| {name:<38} | {cmm:<8} | {:>9.1} | {:>11.1} | {:>7.1} | {:>9} |",
                ms(build),
                ms(best),
                n as f64 / best.as_secs_f64() / 1e6,
                ratio
            );
        };

        #[allow(unused_mut)]
        let mut lcms2_ms: Option<f64> = None;
        #[cfg(not(target_arch = "wasm32"))]
        if selected("lcms2") {
            let mut build = Duration::MAX;
            let mut built = None;
            for _ in 0..args.repeat {
                let t0 = Instant::now();
                built = Some(lcms::build(
                    case.src,
                    case.dst,
                    &cmyk,
                    case.intent,
                    bpc,
                    case.float,
                ));
                build = build.min(t0.elapsed());
            }
            let t = built.expect("built");
            let mut best = Duration::MAX;
            if case.float {
                let scale = |e: End| {
                    if matches!(e, End::Cmyk) {
                        100.0f32
                    } else {
                        1.0
                    }
                };
                let bytes: Vec<u8> = input_f
                    .iter()
                    .flat_map(|v| (v * scale(case.src)).to_ne_bytes())
                    .collect();
                let mut out = vec![0u8; n * channels * 4];
                for _ in 0..args.repeat {
                    let t1 = Instant::now();
                    t.transform_pixels(&bytes, &mut out);
                    best = best.min(t1.elapsed());
                }
            } else {
                let mut out = vec![0u8; n * channels];
                for _ in 0..args.repeat {
                    let t1 = Instant::now();
                    t.transform_pixels(&input, &mut out);
                    best = best.min(t1.elapsed());
                }
            }
            lcms2_ms = Some(ms(best));
            row("lcms2", build, best, None);
        }

        if selected("tintbox") {
            let mut build = Duration::MAX;
            let mut built = None;
            for _ in 0..args.repeat {
                let t0 = Instant::now();
                let t = Transform::new(
                    case.src.profile(&cmyk),
                    case.src.layout(),
                    case.dst.profile(&cmyk),
                    case.dst.layout(),
                    Rendering::new(case.intent, bpc),
                );
                build = build.min(t0.elapsed());
                built = Some(t);
            }
            let t = built.expect("built").expect("transform");
            let mut best = Duration::MAX;
            if case.float {
                let mut out = vec![0f32; n * channels];
                for _ in 0..args.repeat {
                    let t1 = Instant::now();
                    t.apply_f32(&input_f, &mut out);
                    best = best.min(t1.elapsed());
                }
            } else {
                let mut out = vec![0u8; n * channels];
                for _ in 0..args.repeat {
                    let t1 = Instant::now();
                    t.apply_u8(&input, &mut out);
                    best = best.min(t1.elapsed());
                }
            }
            row("tintbox", build, best, lcms2_ms);
        }
    }
}

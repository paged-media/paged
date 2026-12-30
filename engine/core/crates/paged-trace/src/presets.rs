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

//! The named starting points: whole sets of options, any of which a caller
//! may set otherwise.

use crate::{PathMode, TraceMode, TraceOptions};

/// The names, in Illustrator's order.
pub const PRESETS: [&str; 12] = [
    "default",
    "highFidelityPhoto",
    "lowFidelityPhoto",
    "colors3",
    "colors6",
    "colors16",
    "shadesOfGray",
    "blackAndWhiteLogo",
    "sketchedArt",
    "silhouettes",
    "lineArt",
    "technicalDrawing",
];

/// The options of the preset `name`.
pub fn preset(name: &str) -> Option<TraceOptions> {
    let or = TraceOptions::default();
    let few = TraceOptions {
        color_precision: 8,
        layer_difference: 1,
        ignore_white: false,
        ..or
    };
    let ink = TraceOptions {
        mode: TraceMode::Bw,
        ..or
    };
    let line = TraceOptions {
        mode: TraceMode::Centerline,
        ..or
    };
    Some(match name {
        "default" => or,
        "highFidelityPhoto" => TraceOptions {
            color_precision: 8,
            layer_difference: 6,
            filter_speckle: 2,
            segment_length: 3.0,
            max_regions: 4000,
            ignore_white: false,
            ..or
        },
        "lowFidelityPhoto" => TraceOptions {
            color_precision: 5,
            layer_difference: 28,
            filter_speckle: 16,
            segment_length: 6.0,
            max_regions: 800,
            ignore_white: false,
            ..or
        },
        "colors3" => TraceOptions {
            max_colors: 3,
            filter_speckle: 8,
            ..few
        },
        "colors6" => TraceOptions {
            max_colors: 6,
            filter_speckle: 6,
            ..few
        },
        "colors16" => TraceOptions {
            max_colors: 16,
            filter_speckle: 4,
            max_regions: 1500,
            ..few
        },
        "shadesOfGray" => TraceOptions {
            grayscale: true,
            max_colors: 8,
            filter_speckle: 6,
            ..few
        },
        "blackAndWhiteLogo" => TraceOptions {
            filter_speckle: 8,
            corner_threshold_deg: 45.0,
            ..ink
        },
        "sketchedArt" => TraceOptions {
            bw_threshold: 160,
            filter_speckle: 24,
            segment_length: 6.0,
            ..ink
        },
        // Everything that is not paper.
        "silhouettes" => TraceOptions {
            bw_threshold: 230,
            filter_speckle: 32,
            segment_length: 6.0,
            ..ink
        },
        "lineArt" => TraceOptions {
            filter_speckle: 6,
            ..line
        },
        "technicalDrawing" => TraceOptions {
            path_mode: PathMode::Polygon,
            corner_threshold_deg: 30.0,
            segment_length: 2.0,
            ..line
        },
        _ => return None,
    })
}

/// The preset that has exactly these options.
pub fn preset_of(options: &TraceOptions) -> Option<&'static str> {
    let same = |name: &&str| preset(name).as_ref() == Some(options);
    PRESETS.into_iter().find(same)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_preset_is_its_own() {
        for name in PRESETS {
            let options = preset(name).unwrap();
            assert_eq!(preset_of(&options), Some(name));
            assert_eq!(options.sanitized(), options, "{name} is within the ranges");
        }
        assert!(preset("sepia").is_none());
        let mut own = TraceOptions::default();
        own.filter_speckle += 1;
        assert_eq!(preset_of(&own), None);
    }
}

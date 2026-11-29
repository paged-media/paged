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

use image_psd::PsdFile;
#[test]
#[ignore = "tool: dumps the named layer of one PSD: PAGED_FILE=<file.psd> PAGED_LAYER=<name> cargo nextest run -p image-conformance --run-ignored only zz_layerdump::layerdump --no-capture"]
fn layerdump() {
    let path = std::env::var("PAGED_FILE").unwrap();
    let want = std::env::var("PAGED_LAYER").unwrap();
    let psd = PsdFile::parse(&std::fs::read(&path).unwrap()).unwrap();
    for l in &psd.layer_mask.layers {
        if !l.name().contains(&want) {
            continue;
        }
        let keys: Vec<String> = l
            .addl
            .iter()
            .map(|a| {
                format!(
                    "{}({})",
                    String::from_utf8_lossy(&a.key),
                    a.raw_block.as_ref().map_or(0, |b| b.len())
                )
            })
            .collect();
        eprintln!(
            "{:?} blend={} op={} flags={:#x} clip={} ch={:?} mask={:?} ranges={:?} keys={:?}",
            l.name(),
            String::from_utf8_lossy(&l.blend_key),
            l.opacity,
            l.flags,
            l.clipping,
            l.channels.iter().map(|c| c.id).collect::<Vec<_>>(),
            l.mask.as_ref().map(|m| (m.flags, m.parameters())),
            l.blend_ranges.raw.iter().take(16).collect::<Vec<_>>(),
            keys
        );
        for a in &l.addl {
            if &a.key == b"lfx2" {
                if let Ok(fx) = image_psd::effects::Effects::parse_lfx2(
                    a.raw_block
                        .as_deref()
                        .and_then(|b| b.get(12..))
                        .unwrap_or(&[]),
                ) {
                    eprintln!("   fx {:?}", fx);
                }
            }
        }
    }
}

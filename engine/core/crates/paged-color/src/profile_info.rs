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
//! What an ICC profile says of itself: its description, the name every
//! colour dialog shows (`PSO Coated v3`).

/// The profile's description (its `desc` tag): the ASCII text of a version 2
/// profile, the first (English where there is one) of a version 4 one.
/// `None` when the bytes are no profile or the tag does not read.
pub fn profile_description(profile: &[u8]) -> Option<String> {
    let tag = tag(profile, b"desc")?;
    let text = match tag.get(..4)? {
        b"desc" => {
            let len = u32_at(tag, 8)? as usize;
            let text = tag.get(12..)?;
            let text = &text[..len.min(text.len())];
            String::from_utf8_lossy(text).into_owned()
        }
        b"mluc" => {
            let count = (u32_at(tag, 8)? as usize).min(1024);
            let size = u32_at(tag, 12)? as usize;
            let record = |i: usize| tag.get(16usize.checked_add(i.checked_mul(size)?)?..);
            let chosen = (0..count)
                .find(|i| record(*i).is_some_and(|r| r.starts_with(b"en")))
                .unwrap_or(0);
            let r = record(chosen)?;
            let (len, at) = (u32_at(r, 4)? as usize, u32_at(r, 8)? as usize);
            let utf16: Vec<u16> = tag
                .get(at..at.checked_add(len)?)?
                .as_chunks::<2>()
                .0
                .iter()
                .map(|b| u16::from_be_bytes(*b))
                .collect();
            String::from_utf16_lossy(&utf16)
        }
        _ => return None,
    };
    let text = text.trim_matches(|c: char| c == '\0' || c.is_whitespace());
    (!text.is_empty()).then(|| text.to_string())
}

fn u32_at(b: &[u8], at: usize) -> Option<u32> {
    let b = b.get(at..at.checked_add(4)?)?;
    Some(u32::from_be_bytes(b.try_into().ok()?))
}

/// The data of the tag `signature`.
fn tag<'a>(profile: &'a [u8], signature: &[u8; 4]) -> Option<&'a [u8]> {
    if profile.get(36..40)? != b"acsp" {
        return None;
    }
    let count = (u32_at(profile, 128)? as usize).min(1024);
    let entry = (0..count)
        .map(|i| 132 + i * 12)
        .find(|at| profile.get(*at..at + 4) == Some(signature))?;
    let (at, len) = (
        u32_at(profile, entry + 4)? as usize,
        u32_at(profile, entry + 8)? as usize,
    );
    profile.get(at..at.checked_add(len)?)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn profile(desc: &[u8]) -> Vec<u8> {
        let mut p = vec![0u8; 128];
        p[36..40].copy_from_slice(b"acsp");
        p.extend(1u32.to_be_bytes());
        p.extend(b"desc");
        p.extend(144u32.to_be_bytes());
        p.extend((desc.len() as u32).to_be_bytes());
        p.extend(desc);
        p
    }

    #[test]
    fn a_version_2_description_reads() {
        let mut d = b"desc\0\0\0\0".to_vec();
        d.extend(14u32.to_be_bytes());
        d.extend(b"PSO Coated v3\0trailing");
        assert_eq!(
            profile_description(&profile(&d)).as_deref(),
            Some("PSO Coated v3")
        );
    }

    #[test]
    fn a_version_4_description_reads_in_english() {
        let utf16 = |s: &str| -> Vec<u8> { s.encode_utf16().flat_map(u16::to_be_bytes).collect() };
        let (de, en) = (utf16("Gestrichen"), utf16("Coated"));
        let mut d = b"mluc\0\0\0\0".to_vec();
        d.extend(2u32.to_be_bytes());
        d.extend(12u32.to_be_bytes());
        for (lang, len, at) in [(b"deDE", de.len(), 40), (b"enUS", en.len(), 40 + de.len())] {
            d.extend(lang);
            d.extend((len as u32).to_be_bytes());
            d.extend((at as u32).to_be_bytes());
        }
        d.extend(de);
        d.extend(en);
        assert_eq!(profile_description(&profile(&d)).as_deref(), Some("Coated"));
    }

    #[test]
    fn what_is_no_profile_has_no_description() {
        assert_eq!(profile_description(b""), None);
        assert_eq!(profile_description(&[0xFF; 200]), None);
        // A tag table that points past the end, and lengths that overflow.
        let mut p = profile(b"");
        p[136..144].copy_from_slice(&[0xFF; 8]);
        assert_eq!(profile_description(&p), None);
    }
}

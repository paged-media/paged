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

//! What the API needs to know of a profile before the CMM opens it: its
//! colour space and version, read from the header (ICC.1:2022 §7.2).

use super::{CmsError, ProfileRef, Space};

#[derive(Debug, Clone, Copy)]
pub(crate) struct Facts {
    /// Major version (2 or 4).
    pub major: u8,
    pub space: Space,
}

fn sig(bytes: &[u8], at: usize) -> Option<[u8; 4]> {
    bytes.get(at..at + 4)?.try_into().ok()
}

impl Facts {
    pub fn parse(bytes: &[u8]) -> Result<Facts, CmsError> {
        let bad = |what: &str| CmsError::BadProfile(format!("ICC header: {what}"));
        if bytes.len() < 132 || sig(bytes, 36) != Some(*b"acsp") {
            return Err(bad("no 'acsp' signature"));
        }
        let space = match &sig(bytes, 16).ok_or_else(|| bad("color space"))? {
            b"GRAY" => Space::Gray,
            b"RGB " => Space::Rgb,
            b"CMYK" => Space::Cmyk,
            b"Lab " => Space::Lab,
            other => {
                return Err(CmsError::Unsupported(format!(
                    "profile color space {:?}",
                    String::from_utf8_lossy(other)
                )))
            }
        };
        Ok(Facts {
            major: bytes[8],
            space,
        })
    }

    pub fn of(profile: ProfileRef<'_>) -> Result<Facts, CmsError> {
        let builtin = |space| Facts { major: 4, space };
        match profile {
            ProfileRef::Icc(bytes) => Facts::parse(bytes),
            ProfileRef::Srgb => Ok(builtin(Space::Rgb)),
            ProfileRef::Gray(_) => Ok(builtin(Space::Gray)),
            ProfileRef::Lab => Ok(builtin(Space::Lab)),
        }
    }

    pub fn is_v4(&self) -> bool {
        self.major >= 4
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A minimal header.
    fn header(space: &[u8; 4], major: u8) -> Vec<u8> {
        let mut b = vec![0u8; 132];
        b[8] = major;
        b[12..16].copy_from_slice(b"prtr");
        b[16..20].copy_from_slice(space);
        b[36..40].copy_from_slice(b"acsp");
        b
    }

    #[test]
    fn reads_space_and_version() {
        let f = Facts::parse(&header(b"CMYK", 2)).expect("parses");
        assert_eq!(f.space, Space::Cmyk);
        assert!(!f.is_v4());
        let f = Facts::parse(&header(b"RGB ", 4)).expect("parses");
        assert_eq!(f.space, Space::Rgb);
        assert!(f.is_v4());
    }

    #[test]
    fn junk_is_refused() {
        assert!(Facts::parse(&[0u8; 200]).is_err());
        assert!(Facts::parse(b"short").is_err());
    }
}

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

//! A delimited file's bytes as text.

use paged_fmt::charset::windows_1252;

/// The text of a CSV or TSV file, and how it was read.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct Decoded {
    pub text: String,
    /// The encoding the bytes were read as.
    pub encoding: &'static str,
    /// What was assumed or replaced, when the text is not exactly the
    /// file's.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
}

/// Read `bytes` as text without losing one in silence. A byte-order mark
/// names the encoding (UTF-8, UTF-16LE, UTF-16BE) and is dropped. Without
/// one the file is UTF-8 when it is valid UTF-8, else Windows-1252, what a
/// spreadsheet's CSV export writes on most systems, and `note` says so. A
/// UTF-16 file with a broken pair keeps U+FFFD there, and `note` counts them.
pub fn decode(bytes: &[u8]) -> Decoded {
    let utf16 = |rest: &[u8], encoding, unit: fn([u8; 2]) -> u16| {
        let units = rest.chunks(2).map(|c| match c {
            [a, b] => unit([*a, *b]),
            // Half a unit: unreadable, as a broken pair is.
            _ => 0xD800,
        });
        let mut replaced = 0;
        let text = char::decode_utf16(units)
            .map(|c| {
                c.unwrap_or_else(|_| {
                    replaced += 1;
                    char::REPLACEMENT_CHARACTER
                })
            })
            .collect();
        Decoded {
            text,
            encoding,
            note: (replaced > 0).then(|| {
                let s = if replaced == 1 { "" } else { "s" };
                format!(
                    "the file is not valid UTF-16: {replaced} character{s} could not be read \
                     and show as \u{fffd}"
                )
            }),
        }
    };
    match bytes {
        [0xff, 0xfe, rest @ ..] => utf16(rest, "utf-16le", u16::from_le_bytes),
        [0xfe, 0xff, rest @ ..] => utf16(rest, "utf-16be", u16::from_be_bytes),
        _ => {
            let bare = bytes.strip_prefix(b"\xef\xbb\xbf").unwrap_or(bytes);
            match std::str::from_utf8(bare) {
                Ok(text) => Decoded {
                    text: text.to_string(),
                    encoding: "utf-8",
                    note: None,
                },
                Err(_) => Decoded {
                    text: bytes.iter().map(|b| windows_1252(*b)).collect(),
                    encoding: "windows-1252",
                    note: Some(
                        "the file is not UTF-8 and has no byte-order mark: it was read as \
                         Windows-1252 — save it as UTF-8 if characters are wrong"
                            .into(),
                    ),
                },
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::decode;

    #[test]
    fn a_mark_names_the_encoding() {
        let le = decode(&[0xff, 0xfe, b'a', 0, 0xfc, 0]);
        assert_eq!(
            (le.text.as_str(), le.encoding, le.note),
            ("aü", "utf-16le", None)
        );
        let be = decode(&[0xfe, 0xff, 0, b'a', 0, 0xfc]);
        assert_eq!((be.text.as_str(), be.encoding), ("aü", "utf-16be"));
        let utf8 = decode("\u{feff}aü".as_bytes());
        assert_eq!((utf8.text.as_str(), utf8.encoding), ("aü", "utf-8"));
    }

    #[test]
    fn what_was_assumed_or_replaced_is_said() {
        let d = decode(b"Gr\xf6\xdfe \x80");
        assert_eq!((d.text.as_str(), d.encoding), ("Größe €", "windows-1252"));
        assert!(d.note.unwrap().contains("Windows-1252"));
        let broken = decode(&[0xff, 0xfe, 0, 0xd8, b'a', 0]);
        assert_eq!(broken.text, "\u{fffd}a");
        assert!(broken.note.unwrap().contains("1 character could"));
    }
}

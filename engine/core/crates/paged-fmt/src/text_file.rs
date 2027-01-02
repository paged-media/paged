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

//! The bytes of a text file (CSV, TSV) as text, and the text as bytes again:
//! a file is written in the encoding it was found in.

use crate::charset::{windows_1252, windows_1252_byte};

/// The byte-order mark of UTF-8.
pub const UTF8_MARK: &[u8] = b"\xef\xbb\xbf";

/// How a text file holds its characters.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
#[cfg_attr(feature = "serde", derive(serde::Serialize, serde::Deserialize))]
#[cfg_attr(feature = "serde", serde(rename_all = "kebab-case"))]
pub enum Encoding {
    #[default]
    Utf8,
    Utf16Le,
    Utf16Be,
    Windows1252,
}

impl Encoding {
    /// Its name as people write it.
    pub fn name(self) -> &'static str {
        match self {
            Encoding::Utf8 => "UTF-8",
            Encoding::Utf16Le | Encoding::Utf16Be => "UTF-16",
            Encoding::Windows1252 => "Windows-1252",
        }
    }
}

/// A text file as it was read.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct TextFile {
    /// Without the byte-order mark.
    pub text: String,
    pub encoding: Encoding,
    /// Whether a byte-order mark leads it.
    pub mark: bool,
    /// How many characters could not be read and are U+FFFD in `text`.
    pub unreadable: u32,
}

/// Whether `bytes` may be a text file: text holds no zero byte but in UTF-16,
/// which its byte-order mark tells.
pub fn is_text(bytes: &[u8]) -> bool {
    matches!(bytes, [0xff, 0xfe, ..] | [0xfe, 0xff, ..]) || !bytes.contains(&0)
}

/// Read `bytes`. A byte-order mark names the encoding (UTF-8, UTF-16LE,
/// UTF-16BE). Without one the file is UTF-8 when it is valid UTF-8, else
/// Windows-1252, what a spreadsheet's CSV export writes on most systems.
pub fn decode(bytes: &[u8]) -> TextFile {
    let utf16 = |rest: &[u8], encoding, unit: fn([u8; 2]) -> u16| {
        let units = rest.chunks(2).map(|c| match c {
            [a, b] => unit([*a, *b]),
            // Half a unit: unreadable, as a broken pair is.
            _ => 0xD800,
        });
        let mut unreadable = 0;
        let text = char::decode_utf16(units)
            .map(|c| {
                c.unwrap_or_else(|_| {
                    unreadable += 1;
                    char::REPLACEMENT_CHARACTER
                })
            })
            .collect();
        TextFile {
            text,
            encoding,
            mark: true,
            unreadable,
        }
    };
    match bytes {
        [0xff, 0xfe, rest @ ..] => utf16(rest, Encoding::Utf16Le, u16::from_le_bytes),
        [0xfe, 0xff, rest @ ..] => utf16(rest, Encoding::Utf16Be, u16::from_be_bytes),
        _ => {
            let bare = bytes.strip_prefix(UTF8_MARK);
            match std::str::from_utf8(bare.unwrap_or(bytes)) {
                Ok(text) => TextFile {
                    text: text.to_string(),
                    mark: bare.is_some(),
                    ..TextFile::default()
                },
                Err(_) => TextFile {
                    text: bytes.iter().map(|b| windows_1252(*b)).collect(),
                    encoding: Encoding::Windows1252,
                    ..TextFile::default()
                },
            }
        }
    }
}

/// Write `text` in `encoding`, a byte-order mark before it when `mark`. The
/// characters the encoding does not have are the error, each once.
pub fn encode(text: &str, encoding: Encoding, mark: bool) -> Result<Vec<u8>, String> {
    let utf16 = |unit: fn(u16) -> [u8; 2]| {
        let mark = mark.then_some(0xFEFF);
        let units = mark.into_iter().chain(text.encode_utf16());
        units.flat_map(unit).collect()
    };
    Ok(match encoding {
        Encoding::Utf8 if mark => [UTF8_MARK, text.as_bytes()].concat(),
        Encoding::Utf8 => text.as_bytes().to_vec(),
        Encoding::Utf16Le => utf16(u16::to_le_bytes),
        Encoding::Utf16Be => utf16(u16::to_be_bytes),
        Encoding::Windows1252 => {
            let mut missing = String::new();
            let mut bytes = Vec::with_capacity(text.len());
            for c in text.chars() {
                match windows_1252_byte(c).or_else(|| undefined_byte(c)) {
                    Some(b) => bytes.push(b),
                    None if missing.contains(c) => {}
                    None => missing.push(c),
                }
            }
            if !missing.is_empty() {
                return Err(missing);
            }
            bytes
        }
    })
}

/// The byte of a control character that one of the five bytes Windows-1252
/// leaves undefined was read as.
fn undefined_byte(c: char) -> Option<u8> {
    let byte = u8::try_from(u32::from(c)).ok()?;
    (windows_1252(byte) == c).then_some(byte)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_file_is_written_in_the_encoding_it_was_found_in() {
        let every_byte: Vec<u8> = (0..=0xFF).collect();
        let files: [(&[u8], &str, Encoding, bool); 7] = [
            ("aü".as_bytes(), "aü", Encoding::Utf8, false),
            ("\u{feff}aü".as_bytes(), "aü", Encoding::Utf8, true),
            (b"a\xfc \x80", "aü €", Encoding::Windows1252, false),
            (
                &[0xff, 0xfe, b'a', 0, 0xfc, 0],
                "aü",
                Encoding::Utf16Le,
                true,
            ),
            (
                &[0xfe, 0xff, 0, b'a', 0xd8, 0x3d, 0xde, 0],
                "a😀",
                Encoding::Utf16Be,
                true,
            ),
            (b"", "", Encoding::Utf8, false),
            (b"\xef\xbb\xbf", "", Encoding::Utf8, true),
        ];
        for (bytes, text, encoding, mark) in files {
            let file = decode(bytes);
            assert_eq!(
                (file.text.as_str(), file.encoding, file.mark),
                (text, encoding, mark)
            );
            assert_eq!(file.unreadable, 0);
            assert_eq!(encode(&file.text, encoding, mark).unwrap(), bytes);
        }
        let all = decode(&every_byte);
        assert_eq!(all.encoding, Encoding::Windows1252);
        assert_eq!(
            encode(&all.text, all.encoding, all.mark).unwrap(),
            every_byte
        );
    }

    #[test]
    fn what_an_encoding_does_not_have_is_named() {
        let missing = encode("Ωa€Ω\u{2212}", Encoding::Windows1252, false);
        assert_eq!(missing, Err("Ω\u{2212}".to_string()));
    }

    #[test]
    fn a_broken_pair_is_counted() {
        let file = decode(&[0xff, 0xfe, 0, 0xd8, b'a', 0, b'b']);
        assert_eq!(
            (file.text.as_str(), file.unreadable),
            ("\u{fffd}a\u{fffd}", 2)
        );
    }

    #[test]
    fn text_has_no_zero_byte_but_in_utf16() {
        assert!(is_text(b"a;b") && is_text(&[0xff, 0xfe, b'a', 0]));
        assert!(!is_text(&[b'P', b'K', 3, 4, 0]));
    }
}

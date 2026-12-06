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

//! The encodings of a `File`: what `encoding` accepts, and text read and
//! written through it as ExtendScript reads and writes it.
//!
//! - `BINARY` maps each byte to the character of its code and back (a
//!   character above 255 keeps its low byte); line breaks are not touched.
//! - Text encodings: `UTF-8`, `UTF-16` (little-endian, also `UCS-2`, and
//!   the `LE`/`BE` spellings), `ASCII`, `ISO-8859-1` (`latin1`), and every
//!   single-byte encoding `encoding_rs` knows by a WHATWG label
//!   (`MACINTOSH`, `CP1252`, `windows-1250`, `ISO-8859-2`, …). Reading
//!   turns CR LF and CR into LF; writing turns each line break into the
//!   file's `lineFeed`. A character the encoding cannot hold fails the whole
//!   write, as ExtendScript's does.
//! - A name `encoding` does not know reads back as `MACINTOSH`, the
//!   encoding ExtendScript falls back to.

use encoding_rs::Encoding;

/// The encoding a name selects.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Codec {
    Binary,
    Utf8,
    Utf16Le,
    Utf16Be,
    Ascii,
    Latin1,
    Single(&'static Encoding),
}

/// The fallback for a name `encoding` does not know, and the default of a
/// file written without one.
pub(crate) const FALLBACK: &str = "MACINTOSH";

/// The codec `name` selects, or `None` for a name no codec has.
pub(crate) fn codec(name: &str) -> Option<Codec> {
    let lower = name.trim().to_ascii_lowercase();
    Some(match lower.as_str() {
        "binary" => Codec::Binary,
        "utf-8" | "utf8" => Codec::Utf8,
        "utf-16" | "utf16" | "ucs-2" | "ucs2" | "utf-16le" | "ucs-2le" | "unicode" => {
            Codec::Utf16Le
        }
        "utf-16be" | "ucs-2be" => Codec::Utf16Be,
        "ascii" | "us-ascii" => Codec::Ascii,
        "iso-8859-1" | "latin1" | "iso_8859-1" | "l1" => Codec::Latin1,
        "mac" | "macroman" => Codec::Single(encoding_rs::MACINTOSH),
        _ => {
            let enc = Encoding::for_label(lower.as_bytes())?;
            if !enc.is_single_byte() || enc == encoding_rs::REPLACEMENT {
                return None;
            }
            Codec::Single(enc)
        }
    })
}

/// The character of byte `b` in a single-byte encoding.
fn single(enc: &'static Encoding, b: u8) -> char {
    if b < 0x80 {
        return b as char;
    }
    let byte = [b];
    let (text, _) = enc.decode_without_bom_handling(&byte);
    text.chars().next().unwrap_or('\u{fffd}')
}

/// The next character of `buf` at `pos` and its length in bytes; a byte
/// sequence the codec cannot read is U+FFFD.
pub(crate) fn next(codec: Codec, buf: &[u8], pos: usize) -> Option<(char, usize)> {
    let b = *buf.get(pos)?;
    let bad = '\u{fffd}';
    Some(match codec {
        Codec::Binary | Codec::Latin1 => (char::from(b), 1),
        Codec::Ascii => (if b < 0x80 { char::from(b) } else { bad }, 1),
        Codec::Single(enc) => (single(enc, b), 1),
        Codec::Utf16Le | Codec::Utf16Be => {
            let unit = |at: usize| -> Option<u16> {
                let pair = [*buf.get(at)?, *buf.get(at + 1)?];
                Some(if codec == Codec::Utf16Le {
                    u16::from_le_bytes(pair)
                } else {
                    u16::from_be_bytes(pair)
                })
            };
            let Some(first) = unit(pos) else {
                return Some((bad, 1));
            };
            match char::decode_utf16([first, unit(pos + 2).unwrap_or(0)])
                .next()
                .and_then(Result::ok)
            {
                Some(c) if c.len_utf16() == 2 => (c, 4),
                Some(c) => (c, 2),
                None => (bad, 2),
            }
        }
        Codec::Utf8 => {
            let len = match b {
                0x00..=0x7f => 1,
                0xc0..=0xdf => 2,
                0xe0..=0xef => 3,
                0xf0..=0xf7 => 4,
                _ => return Some((bad, 1)),
            };
            match buf
                .get(pos..pos + len)
                .and_then(|s| std::str::from_utf8(s).ok())
                .and_then(|s| s.chars().next())
            {
                Some(c) => (c, len),
                None => (bad, 1),
            }
        }
    })
}

/// Read up to `max` characters (all with `None`) from `pos`, stopping
/// after a line break when `line` is set (the break not returned). Text
/// codecs turn CR LF and CR into LF. Returns the text, as UTF-16, and the
/// new position.
pub(crate) fn read(
    codec: Codec,
    buf: &[u8],
    mut pos: usize,
    max: Option<usize>,
    line: bool,
) -> (Vec<u16>, usize) {
    let mut out: Vec<u16> = Vec::new();
    let mut count = 0usize;
    while max.is_none_or(|m| count < m) {
        let Some((mut c, len)) = next(codec, buf, pos) else {
            break;
        };
        pos += len;
        if codec != Codec::Binary && c == '\r' {
            if let Some(('\n', n)) = next(codec, buf, pos) {
                pos += n;
            }
            c = '\n';
        }
        if line && c == '\n' {
            break;
        }
        let mut units = [0u16; 2];
        out.extend_from_slice(c.encode_utf16(&mut units));
        count += 1;
    }
    (out, pos)
}

/// The line break a `lineFeed` value writes.
pub(crate) fn line_break(line_feed: &str) -> &'static str {
    match line_feed {
        "windows" => "\r\n",
        "unix" => "\n",
        _ => "\r",
    }
}

/// `text` as bytes in `codec`, its line breaks as `line_feed` (text
/// codecs), or `None` when a character does not fit the encoding.
pub(crate) fn encode(codec: Codec, text: &[u16], line_feed: &str) -> Option<Vec<u8>> {
    if codec == Codec::Binary {
        return Some(text.iter().map(|&u| (u & 0xff) as u8).collect());
    }
    let s = String::from_utf16_lossy(text);
    let lf = line_break(line_feed);
    let s = s.replace("\r\n", "\n").replace('\r', "\n");
    let s = if lf == "\n" { s } else { s.replace('\n', lf) };
    match codec {
        Codec::Binary => unreachable!(),
        Codec::Utf8 => Some(s.into_bytes()),
        Codec::Utf16Le => Some(s.encode_utf16().flat_map(u16::to_le_bytes).collect()),
        Codec::Utf16Be => Some(s.encode_utf16().flat_map(u16::to_be_bytes).collect()),
        Codec::Ascii => s
            .chars()
            .map(|c| u8::try_from(c).ok().filter(u8::is_ascii))
            .collect(),
        Codec::Latin1 => s.chars().map(|c| u8::try_from(c).ok()).collect(),
        Codec::Single(enc) => {
            let (bytes, _, unmappable) = enc.encode(&s);
            (!unmappable).then(|| bytes.into_owned())
        }
    }
}

/// The encoding ExtendScript gives a file opened for reading without
/// one: a byte-order mark's, `UTF-8` for text that is valid UTF-8 beyond
/// ASCII, else [`FALLBACK`]. Also the mark's length.
pub(crate) fn detect(buf: &[u8]) -> (&'static str, usize) {
    if buf.starts_with(&[0xEF, 0xBB, 0xBF]) {
        ("UTF8", 3)
    } else if buf.starts_with(&[0xFF, 0xFE]) {
        ("UCS-2LE", 2)
    } else if buf.starts_with(&[0xFE, 0xFF]) {
        ("UCS-2BE", 2)
    } else if !buf.is_ascii() && std::str::from_utf8(buf).is_ok() {
        ("UTF-8", 0)
    } else {
        (FALLBACK, 0)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn units(s: &str) -> Vec<u16> {
        s.encode_utf16().collect()
    }

    #[test]
    fn names_select_codecs() {
        assert_eq!(codec("UTF-8"), Some(Codec::Utf8));
        assert_eq!(codec("binary"), Some(Codec::Binary));
        assert_eq!(codec("UCS-2"), Some(Codec::Utf16Le));
        assert_eq!(
            codec("MACINTOSH"),
            Some(Codec::Single(encoding_rs::MACINTOSH))
        );
        assert_eq!(
            codec("X-MAC-ROMAN"),
            Some(Codec::Single(encoding_rs::MACINTOSH))
        );
        assert_eq!(
            codec("CP1252"),
            Some(Codec::Single(encoding_rs::WINDOWS_1252))
        );
        assert_eq!(codec("latin1"), Some(Codec::Latin1));
        assert_eq!(codec("Shift_JIS"), None);
        assert_eq!(codec("x-nonsense"), None);
    }

    #[test]
    fn writing_follows_the_encoding_and_the_line_feed() {
        assert_eq!(
            encode(Codec::Utf8, &units("a\u{e4}\u{20ac}"), "unix"),
            Some(vec![97, 195, 164, 226, 130, 172])
        );
        let mac = Codec::Single(encoding_rs::MACINTOSH);
        assert_eq!(
            encode(mac, &units("a\u{e4}\u{20ac}"), "unix"),
            Some(vec![97, 138, 219])
        );
        let cp = Codec::Single(encoding_rs::WINDOWS_1252);
        assert_eq!(
            encode(cp, &units("\u{e4}\u{20ac}"), "unix"),
            Some(vec![228, 128])
        );
        assert_eq!(
            encode(Codec::Latin1, &units("\u{e4}\u{20ac}"), "unix"),
            None
        );
        assert_eq!(encode(Codec::Ascii, &units("a\u{e4}"), "unix"), None);
        assert_eq!(
            encode(Codec::Utf16Le, &units("A"), "unix"),
            Some(vec![65, 0])
        );
        assert_eq!(
            encode(Codec::Binary, &units("a\u{101}"), "unix"),
            Some(vec![97, 1])
        );
        assert_eq!(
            encode(Codec::Utf8, &units("a\nb\rc\r\nd"), "windows"),
            Some(b"a\r\nb\r\nc\r\nd".to_vec())
        );
        assert_eq!(
            encode(Codec::Utf8, &units("a\n"), "macintosh"),
            Some(b"a\r".to_vec())
        );
    }

    #[test]
    fn reading_turns_line_breaks_into_lf() {
        let buf = b"a\r\nb\rc\nd";
        let (text, pos) = read(Codec::Utf8, buf, 0, None, false);
        assert_eq!(String::from_utf16_lossy(&text), "a\nb\nc\nd");
        assert_eq!(pos, buf.len());
        let (line, pos) = read(Codec::Utf8, buf, 0, None, true);
        assert_eq!((String::from_utf16_lossy(&line).as_str(), pos), ("a", 3));
        let (bin, _) = read(Codec::Binary, buf, 0, None, false);
        assert_eq!(bin.len(), buf.len());
        let (two, pos) = read(Codec::Utf8, "\u{e4}bc".as_bytes(), 0, Some(1), false);
        assert_eq!(
            (String::from_utf16_lossy(&two).as_str(), pos),
            ("\u{e4}", 2)
        );
        let (emoji, _) = read(Codec::Utf8, "\u{1F600}x".as_bytes(), 0, None, false);
        assert_eq!(String::from_utf16_lossy(&emoji), "\u{1F600}x");
    }

    #[test]
    fn the_encoding_of_a_file_read_without_one_is_detected() {
        assert_eq!(detect(&[0xEF, 0xBB, 0xBF, b'h']), ("UTF8", 3));
        assert_eq!(detect(&[0xFF, 0xFE, b'h', 0]), ("UCS-2LE", 2));
        assert_eq!(detect("a\u{e4}".as_bytes()), ("UTF-8", 0));
        assert_eq!(detect(b"ab"), ("MACINTOSH", 0));
        assert_eq!(detect(&[97, 228, 98]), ("MACINTOSH", 0));
    }
}

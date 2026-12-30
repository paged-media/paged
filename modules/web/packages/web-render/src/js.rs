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

//! JavaScript's reading of text, for the rules the bundle's panels and a
//! native host share: a source written in the editor reads the same here.

/// White space as a JavaScript `\s` and `trim()` take it.
pub fn is_space(c: char) -> bool {
    matches!(
        c,
        '\t' | '\n' | '\u{b}' | '\u{c}' | '\r' | ' ' | '\u{a0}' | '\u{1680}' | '\u{2000}'
            ..='\u{200a}'
                | '\u{2028}'
                | '\u{2029}'
                | '\u{202f}'
                | '\u{205f}'
                | '\u{3000}'
                | '\u{feff}'
    )
}

/// `text.trim()`.
pub fn trim(text: &str) -> &str {
    text.trim_matches(is_space)
}

/// The byte length of the white space character at `at`, if one is there.
pub fn space_at(text: &str, at: usize) -> Option<usize> {
    let b = *text.as_bytes().get(at)?;
    if b < 0x80 {
        return is_space(b as char).then_some(1);
    }
    let c = text.get(at..)?.chars().next()?;
    is_space(c).then(|| c.len_utf8())
}

/// Past the white space at `at` (`\s*`).
pub fn skip_space(text: &str, mut at: usize) -> usize {
    while let Some(n) = space_at(text, at) {
        at += n;
    }
    at
}

/// A character of a JavaScript `\w`.
pub fn is_word(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'_'
}

/// A JavaScript `\b` at `at`.
pub fn boundary(text: &str, at: usize) -> bool {
    let b = text.as_bytes();
    let before = at > 0 && b.get(at - 1).copied().is_some_and(is_word);
    let after = b.get(at).copied().is_some_and(is_word);
    before != after
}

/// Whether `text` holds `needle` at `at`, ASCII case ignored.
pub fn starts_with_ci(text: &str, at: usize, needle: &str) -> bool {
    text.as_bytes()
        .get(at..at + needle.len())
        .is_some_and(|s| s.eq_ignore_ascii_case(needle.as_bytes()))
}

/// Where `needle` next stands at or after `from`, ASCII case ignored.
/// `needle` is lower case and not empty.
pub fn find_ci(text: &str, needle: &str, from: usize) -> Option<usize> {
    let (b, n) = (text.as_bytes(), needle.as_bytes());
    let last = b.len().checked_sub(n.len())?;
    let (lo, up) = (n[0], n[0].to_ascii_uppercase());
    (from..=last).find(|&i| (b[i] == lo || b[i] == up) && b[i..i + n.len()].eq_ignore_ascii_case(n))
}

/// `String(value)` of a finite number.
pub fn number_text(v: f64) -> String {
    if v == 0.0 {
        return "0".to_string();
    }
    let abs = v.abs();
    if (1e-6..1e21).contains(&abs) {
        return format!("{v}");
    }
    // `1.5e-7`, `1e+21`: Rust writes the exponent without its plus.
    let text = format!("{v:e}");
    match text.split_once('e') {
        Some((m, e)) if !e.starts_with('-') => format!("{m}e+{e}"),
        _ => text,
    }
}

/// `Number(text)`, `None` for what is not a number.
pub fn number(text: &str) -> Option<f64> {
    let t = trim(text);
    if t.is_empty() {
        return Some(0.0);
    }
    for (prefix, radix) in [("0x", 16), ("0o", 8), ("0b", 2)] {
        if starts_with_ci(t, 0, prefix) {
            let digits = &t[2..];
            if digits.is_empty() || !digits.chars().all(|c| c.is_digit(radix)) {
                return None;
            }
            return Some(digits.chars().fold(0.0, |n, c| {
                n * f64::from(radix) + f64::from(c.to_digit(radix).unwrap_or(0))
            }));
        }
    }
    // Rust also reads `inf` and `nan`, which JavaScript does not.
    if !t
        .bytes()
        .all(|b| b.is_ascii_digit() || matches!(b, b'.' | b'e' | b'E' | b'+' | b'-'))
    {
        return match t {
            "Infinity" | "+Infinity" => Some(f64::INFINITY),
            "-Infinity" => Some(f64::NEG_INFINITY),
            _ => None,
        };
    }
    t.parse().ok()
}

/// `parseFloat(text)`: the number `text` starts with.
pub fn parse_float(text: &str) -> Option<f64> {
    let t = text.trim_start_matches(is_space);
    let b = t.as_bytes();
    let digits = |mut i: usize| {
        while b.get(i).is_some_and(u8::is_ascii_digit) {
            i += 1;
        }
        i
    };
    let sign = usize::from(matches!(b.first(), Some(b'+' | b'-')));
    let int = digits(sign);
    let mut end = int;
    if b.get(int) == Some(&b'.') {
        end = digits(int + 1);
        if end == int + 1 && int == sign {
            return None;
        }
    } else if int == sign {
        return None;
    }
    if matches!(b.get(end), Some(b'e' | b'E')) {
        let from = end + 1 + usize::from(matches!(b.get(end + 1), Some(b'+' | b'-')));
        let to = digits(from);
        if to > from {
            end = to;
        }
    }
    t[..end].parse().ok()
}

/// `value.toFixed(decimals)` of a number that is not negative.
pub fn to_fixed(v: f64, decimals: usize) -> String {
    if v >= 1e21 {
        return number_text(v);
    }
    let text = format!("{v:.decimals$}");
    // Of two results as near, JavaScript takes the larger, Rust the even
    // one. Only an exact half is one: its digits end after one more place.
    let exact = format!("{v:.1074}");
    let at = exact.find('.').unwrap_or(exact.len()) + 1 + decimals;
    let half = exact.as_bytes().get(at) == Some(&b'5')
        && exact.as_bytes()[at + 1..].iter().all(|&b| b == b'0');
    if !half {
        return text;
    }
    let mut digits: Vec<u8> = exact.as_bytes()[..at].to_vec();
    let mut i = digits.len();
    let mut carry = true;
    while carry && i > 0 {
        i -= 1;
        match digits[i] {
            b'.' => {}
            b'9' => digits[i] = b'0',
            _ => {
                digits[i] += 1;
                carry = false;
            }
        }
    }
    let mut out = String::from_utf8(digits).unwrap_or_default();
    if carry {
        out.insert(0, '1');
    }
    out.trim_end_matches('.').to_string()
}

/// `Math.round(value)`.
pub fn round(v: f64) -> f64 {
    let floor = v.floor();
    if v - floor >= 0.5 {
        floor + 1.0
    } else {
        floor
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn numbers_are_written_as_javascript_writes_them() {
        for (v, text) in [
            (0.0, "0"),
            (-0.0, "0"),
            (3.0, "3"),
            (0.1, "0.1"),
            (123456789012345680000.0, "123456789012345680000"),
            (1e21, "1e+21"),
            (1.5e-7, "1.5e-7"),
            (0.000001, "0.000001"),
        ] {
            assert_eq!(number_text(v), text);
        }
        for (v, d, text) in [
            (0.5, 0, "1"),
            (2.5, 0, "3"),
            (1.005, 2, "1.00"),
            (1.45, 1, "1.4"),
            (8.345, 2, "8.35"),
            (9.5, 0, "10"),
            (0.125, 2, "0.13"),
            (1234.0, 2, "1234.00"),
        ] {
            assert_eq!(to_fixed(v, d), text, "{v} {d}");
        }
    }

    #[test]
    fn text_is_read_as_a_number_as_javascript_reads_it() {
        for (text, v) in [
            ("", Some(0.0)),
            (" 12 ", Some(12.0)),
            ("0x1F", Some(31.0)),
            ("0b101", Some(5.0)),
            ("1e3", Some(1000.0)),
            (".5", Some(0.5)),
            ("5.", Some(5.0)),
            ("+5", Some(5.0)),
            ("inf", None),
            ("nan", None),
            ("1,000", None),
            ("--1", None),
            (".", None),
            ("Infinity", Some(f64::INFINITY)),
        ] {
            assert_eq!(number(text), v, "{text:?}");
        }
    }
}

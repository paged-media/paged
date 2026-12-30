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

//! A number as JavaScript writes it (`String(n)`, `JSON.stringify(n)`), for
//! text both languages hash or compare, and JSON in ASCII.

/// JSON text with DEL and every character beyond ASCII as a `\uXXXX` escape,
/// as TypeScript's `asciiEscape` writes it: labels
/// travel through InDesign as XML attribute text, and only an ASCII one comes
/// back byte for byte.
pub fn ascii(json: &str) -> String {
    let mut out = String::with_capacity(json.len());
    for c in json.chars() {
        if c < '\u{7f}' {
            out.push(c);
            continue;
        }
        for unit in c.encode_utf16(&mut [0; 2]) {
            out.push_str(&format!("\\u{unit:04x}"));
        }
    }
    out
}

/// `v` in JavaScript's own spelling: `1` for `1.0`, `1e+21`, `1.5e-7`;
/// `null` for a value JSON has no number for.
pub fn js_number(v: f64) -> String {
    if !v.is_finite() {
        return "null".into();
    }
    if v == 0.0 {
        return "0".into();
    }
    let s = even_tie(v);
    if (1e-6..1e21).contains(&v.abs()) {
        return match &s {
            Some(s) => positional(s),
            None => format!("{v}"),
        };
    }
    let s = s.unwrap_or_else(|| format!("{v:e}"));
    let (m, e) = s.split_once('e').unwrap_or((&s, "0"));
    match e.strip_prefix('-') {
        Some(e) => format!("{m}e-{e}"),
        None => format!("{m}e+{e}"),
    }
}

/// `v` in scientific notation where the shortest text of it is not unique:
/// two of the same length lie equally far from it, and JavaScript writes the
/// one with the even last digit, Rust the larger one. None otherwise.
fn even_tie(v: f64) -> Option<String> {
    let s = format!("{v:e}");
    let (m, e) = s.split_once('e')?;
    let (head, last) = m.split_at(m.len() - 1);
    let digits = m.bytes().filter(u8::is_ascii_digit).count();
    // Written one digit longer, a tie ends in the 5 that was rounded up, and
    // is then all there is of the number.
    let longer = format!("{v:.digits$e}");
    let (longer, _) = longer.split_once('e')?;
    let last: u8 = last.parse().ok()?;
    if last.is_multiple_of(2) || !longer.ends_with('5') || !longer.starts_with(head) {
        return None;
    }
    let exact = format!("{v:.1100e}");
    let (exact, _) = exact.split_once('e')?;
    (exact.trim_end_matches('0') == longer).then(|| format!("{head}{}e{e}", last - 1))
}

/// `1.25e2` as `125`.
fn positional(scientific: &str) -> String {
    let (m, e) = scientific.split_once('e').unwrap_or((scientific, "0"));
    let (sign, m) = m.strip_prefix('-').map_or(("", m), |m| ("-", m));
    let digits = m.replace('.', "");
    let point = 1 + e.parse::<i32>().unwrap_or(0);
    let n = digits.len() as i32;
    if point <= 0 {
        format!("{sign}0.{}{digits}", "0".repeat(-point as usize))
    } else if point >= n {
        format!("{sign}{digits}{}", "0".repeat((point - n) as usize))
    } else {
        let (whole, part) = digits.split_at(point as usize);
        format!("{sign}{whole}.{part}")
    }
}

#[cfg(test)]
mod tests {
    use super::{ascii, js_number};

    #[test]
    fn json_beyond_ascii_is_escaped() {
        assert_eq!(ascii("\"Größe 𝄞\""), "\"Gr\\u00f6\\u00dfe \\ud834\\udd1e\"");
        assert_eq!(ascii("{\"a\":1}"), "{\"a\":1}");
    }

    // The tie is the case: its digits are the number.
    #[allow(clippy::excessive_precision)]
    #[test]
    fn numbers_as_javascript_writes_them() {
        for (v, s) in [
            (0.0, "0"),
            (-0.0, "0"),
            (15.0, "15"),
            (-2.5, "-2.5"),
            (0.1f32 as f64, "0.10000000149011612"),
            (1e20, "100000000000000000000"),
            (1e21, "1e+21"),
            (0.000001, "0.000001"),
            (1.5e-7, "1.5e-7"),
            (-1e-7, "-1e-7"),
            (f64::NAN, "null"),
            // Exactly between two texts of the same length: the even one.
            (194.461_578_369_140_625, "194.46157836914062"),
            (-194.461_578_369_140_625, "-194.46157836914062"),
            (0.5, "0.5"),
            (123.48506927490234, "123.48506927490234"),
        ] {
            assert_eq!(js_number(v), s);
        }
    }
}

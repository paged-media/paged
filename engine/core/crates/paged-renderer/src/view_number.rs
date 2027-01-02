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

//! A number in a box it is too wide for, as a spreadsheet shortens it.
//!
//! Decimals go first, rounded half up. A number whose whole part does not fit
//! takes an exponent, with as many of its digits as fit; so does one below 1
//! whose first digit is past the decimals that fit. When an exponent does not
//! fit either, a number below 1 shows rounded, as `0` say.

type Width<'a> = dyn FnMut(&str) -> f32 + 'a;

/// `number` as short as `room` asks, where `width` measures a text. `None`
/// when nothing fits or `number` is not written as a decimal number.
pub fn fit_number(number: &str, room: f32, width: &mut Width<'_>) -> Option<String> {
    let n = Decimal::parse(number)?;
    let plain = most(n.decimals(), &|d| n.plain(d), room, width);
    let short = match plain {
        Some(d) if d >= n.first_decimal() => None,
        _ => {
            let show = |d| n.exponent(d);
            most(n.digits.len() - 1, &show, room, width).map(show)
        }
    };
    let shown = short.or_else(|| plain.map(|d| n.plain(d)))?;
    Some(trim(&shown, n.separator))
}

/// How many of `digits` digits there is room for, `show` writing the number
/// with so many.
fn most(
    digits: usize,
    show: &dyn Fn(usize) -> String,
    room: f32,
    width: &mut Width<'_>,
) -> Option<usize> {
    // As many go as the whole is too wide by, or one more or less.
    let over = (width(&show(digits)) - room).max(0.0) / width("0").max(0.01);
    let mut at = digits.saturating_sub(over.ceil() as usize);
    while at < digits && width(&show(at + 1)) <= room {
        at += 1;
    }
    while width(&show(at)) > room {
        at = at.checked_sub(1)?;
    }
    Some(at)
}

/// A number's significant digits and where its decimal separator is.
struct Decimal {
    negative: bool,
    /// Without leading zeros; one zero for 0.
    digits: Vec<u8>,
    /// How many of the digits are before the separator: below 0 for zeros
    /// between it and the first digit.
    point: i32,
    separator: char,
}

impl Decimal {
    fn parse(text: &str) -> Option<Self> {
        let (negative, rest) = match text.strip_prefix(['-', '\u{2212}']) {
            Some(rest) => (true, rest),
            None => (false, text),
        };
        let (mantissa, exponent) = match rest.split_once(['E', 'e']) {
            Some((m, e)) => (m, e.parse::<i32>().ok()?),
            None => (rest, 0),
        };
        let (mut digits, mut separator, mut whole) = (Vec::new(), '.', None);
        for ch in mantissa.chars() {
            match ch {
                '0'..='9' => digits.push(ch as u8 - b'0'),
                '.' | ',' | '\u{66B}' if whole.is_none() => {
                    (separator, whole) = (ch, Some(digits.len()));
                }
                _ => return None,
            }
        }
        if digits.is_empty() || digits.len() > 64 || exponent.abs() > 400 {
            return None;
        }
        let whole = whole.unwrap_or(digits.len()) as i32;
        let zeros = digits.iter().take_while(|d| **d == 0).count();
        let zeros = zeros.min(digits.len() - 1);
        digits.drain(..zeros);
        Some(Self {
            negative,
            point: whole - zeros as i32 + exponent,
            digits,
            separator,
        })
    }

    /// How many decimals it has, written out.
    fn decimals(&self) -> usize {
        (self.digits.len() as i32 - self.point).max(0) as usize
    }

    /// The decimal its first digit is at; 0 when that is before the separator.
    fn first_decimal(&self) -> usize {
        (1 - self.point).max(0) as usize
    }

    /// Its first `n` digits, rounded, and whether rounding added one in front.
    fn rounded(&self, n: i32) -> (Vec<u8>, bool) {
        let Ok(n) = usize::try_from(n) else {
            return (Vec::new(), false);
        };
        let mut out: Vec<u8> = self.digits.iter().take(n).copied().collect();
        if self.digits.get(n).is_none_or(|next| *next < 5) {
            return (out, false);
        }
        for d in out.iter_mut().rev() {
            *d += 1;
            if *d < 10 {
                return (out, false);
            }
            *d = 0;
        }
        out.insert(0, 1);
        (out, true)
    }

    /// Written out with `decimals` decimals.
    fn plain(&self, decimals: usize) -> String {
        let (digits, more) = self.rounded(self.point + decimals as i32);
        let point = self.point + i32::from(more);
        let digit = |at: i32| -> char {
            let d = usize::try_from(at).ok().and_then(|i| digits.get(i));
            char::from(b'0' + d.copied().unwrap_or(0))
        };
        let mut out = self.sign();
        match point > 0 {
            true => out.extend((0..point).map(digit)),
            false => out.push('0'),
        }
        if decimals > 0 {
            out.push(self.separator);
            out.extend((point..point + decimals as i32).map(digit));
        }
        out
    }

    /// With one digit before the separator, `decimals` after it, and an
    /// exponent.
    fn exponent(&self, decimals: usize) -> String {
        let (digits, more) = self.rounded(1 + decimals as i32);
        let exponent = self.point - 1 + i32::from(more);
        let mut digits = digits.iter().map(|d| char::from(b'0' + d));
        let mut out = self.sign();
        out.extend(digits.next());
        if decimals > 0 {
            out.push(self.separator);
            out.extend(digits.take(decimals));
        }
        let sign = if exponent < 0 { '-' } else { '+' };
        out.push_str(&format!("E{sign}{:02}", exponent.abs()));
        out
    }

    fn sign(&self) -> String {
        match self.negative {
            true => "-".to_string(),
            false => String::new(),
        }
    }
}

/// `number` without the zeros its decimals end with.
fn trim(number: &str, separator: char) -> String {
    let (mantissa, exponent) = match number.find('E') {
        Some(at) => number.split_at(at),
        None => (number, ""),
    };
    let mantissa = match mantissa.contains(separator) {
        true => mantissa.trim_end_matches('0').trim_end_matches(separator),
        false => mantissa,
    };
    format!("{mantissa}{exponent}")
}

#[cfg(test)]
mod tests {
    use super::*;

    /// In a face whose characters are all as wide as each other.
    fn narrow(number: &str, room: usize) -> String {
        let fitted = fit_number(number, room as f32, &mut |s| s.chars().count() as f32);
        fitted.unwrap_or_else(|| "#".repeat(room))
    }

    /// What Excel shows in columns of 1 to 11 characters.
    #[test]
    fn numbers_give_way_as_a_spreadsheet_has_them() {
        let cases: [(&str, &[&str]); 11] = [
            (
                "1234.5678",
                &[
                    "#",
                    "##",
                    "###",
                    "1235",
                    "1235",
                    "1234.6",
                    "1234.57",
                    "1234.568",
                    "1234.5678",
                ],
            ),
            (
                "123456789.1",
                &[
                    "#",
                    "##",
                    "###",
                    "####",
                    "1E+08",
                    "1E+08",
                    "1.2E+08",
                    "1.23E+08",
                    "123456789",
                    "123456789",
                    "123456789.1",
                ],
            ),
            (
                "0.123456789",
                &[
                    "0",
                    "0",
                    "0.1",
                    "0.12",
                    "0.123",
                    "0.1235",
                    "0.12346",
                    "0.123457",
                    "0.1234568",
                    "0.12345679",
                    "0.123456789",
                ],
            ),
            (
                "0.00012345",
                &[
                    "0",
                    "0",
                    "0",
                    "0",
                    "1E-04",
                    "0.0001",
                    "0.00012",
                    "0.000123",
                    "0.0001235",
                ],
            ),
            (
                "-1234.5678",
                &[
                    "#", "##", "###", "####", "-1235", "-1235", "-1234.6", "-1234.57",
                ],
            ),
            (
                "12345678901",
                &[
                    "#",
                    "##",
                    "###",
                    "####",
                    "1E+10",
                    "1E+10",
                    "1.2E+10",
                    "1.23E+10",
                    "1.235E+10",
                    "1.2346E+10",
                ],
            ),
            (
                "1.5E+20",
                &["#", "##", "###", "####", "2E+20", "2E+20", "1.5E+20"],
            ),
            ("99.99", &["#", "##", "100", "100", "99.99"]),
            ("-0.05", &["#", "-0", "-0", "-0.1", "-0.05"]),
            (
                "0.0009996",
                &[
                    "0",
                    "0",
                    "0",
                    "0",
                    "1E-03",
                    "0.001",
                    "0.001",
                    "0.001",
                    "0.0009996",
                ],
            ),
            (
                "99999000000",
                &[
                    "#",
                    "##",
                    "###",
                    "####",
                    "1E+11",
                    "1E+11",
                    "1E+11",
                    "1E+11",
                    "1E+11",
                    "9.9999E+10",
                ],
            ),
        ];
        for (number, shown) in cases {
            for (i, shown) in shown.iter().enumerate() {
                assert_eq!(narrow(number, i + 1), *shown, "{number} in {}", i + 1);
            }
        }
    }

    #[test]
    fn the_separator_is_the_one_the_number_has() {
        assert_eq!(narrow("1234,5678", 6), "1234,6");
        assert_eq!(narrow("123456789,1", 7), "1,2E+08");
        assert_eq!(narrow("-0,05", 4), "-0,1");
    }

    #[test]
    fn what_is_no_decimal_number_is_not_shortened() {
        for text in ["", "-", "1.234,5", "12:30", "TRUE", "1E+", "1E+999999"] {
            assert_eq!(
                fit_number(text, 3.0, &mut |s| s.len() as f32),
                None,
                "{text}"
            );
        }
        assert_eq!(narrow("0", 1), "0");
    }
}

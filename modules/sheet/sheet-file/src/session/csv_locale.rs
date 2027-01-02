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

//! The language the numbers and dates of a delimited file are written in, as
//! the file shows it. A file is the same file for everyone who opens it, so
//! the language of the person's interface decides nothing here.

use paged_fmt::delimited::{lines, unquoted};
use sheet_core::Locale;

/// What the fields of a file show.
#[derive(Default)]
struct Seen {
    /// Numbers that only a decimal comma explains (`1,5`, `1.234,50`).
    commas: u32,
    /// Numbers that only a decimal point explains (`1.5`, `1,234.50`).
    points: u32,
    /// Numbers grouped with spaces (`1 234,5`).
    spaced: u32,
    /// Dates like `31.12.2026`, and like `31/12/2026`.
    dotted: u32,
    slashed: u32,
}

/// The language of the numbers and dates in `text`: with a decimal point
/// unless the file shows decimal commas. In a file that semicolons part, any
/// number that needs one shows them; in another one they must outnumber the
/// decimal points. Dates like `31.12.2026` show them where no number tells.
pub(super) fn of_text(text: &str, separator: char) -> Locale {
    let mut seen = Seen::default();
    for line in lines(text, separator) {
        for field in line.fields {
            seen.field(unquoted(field).trim());
        }
    }
    let commas = match separator {
        ';' => seen.commas > 0,
        _ => seen.commas > seen.points,
    };
    if !commas && (seen.dotted == 0 || seen.points > 0) {
        return Locale::EnUs;
    }
    if seen.dotted > 0 && seen.dotted >= seen.slashed {
        Locale::DeDe
    } else if seen.spaced > 0 {
        Locale::FrFr
    } else if seen.slashed > 0 {
        Locale::ItIt
    } else {
        Locale::DeDe
    }
}

impl Seen {
    fn field(&mut self, text: &str) {
        if !text.contains(|c: char| c.is_ascii_digit()) {
            return;
        }
        if let Some(sign) = date_sign(text) {
            match sign {
                '.' => self.dotted += 1,
                _ => self.slashed += 1,
            }
            return;
        }
        let space = |c: char| matches!(c, ' ' | '\u{a0}' | '\u{202f}');
        let amount = text
            .trim_start_matches(|c: char| "+-€$£".contains(c) || space(c))
            .trim_end_matches(|c: char| "%€$£".contains(c) || space(c));
        let mut groups = amount.split(space);
        let first = groups.next().unwrap_or_default();
        let rest: Vec<&str> = groups.collect();
        let whole = |g: &str| g.split(['.', ',']).next().map_or(0, str::len) == 3;
        if !rest.iter().all(|g| whole(g)) {
            return;
        }
        let digits = [first].into_iter().chain(rest.iter().copied()).collect();
        let Some(sign) = decimal_sign(digits) else {
            return;
        };
        self.spaced += u32::from(!rest.is_empty());
        match sign {
            ',' => self.commas += 1,
            _ => self.points += 1,
        }
    }
}

/// The sign of a date of day, month and year, `.` or `/`.
fn date_sign(text: &str) -> Option<char> {
    let sign = text.chars().find(|c| !c.is_ascii_digit())?;
    if !matches!(sign, '.' | '/') {
        return None;
    }
    let parts: Vec<&str> = text.split(sign).collect();
    let [first, second, year] = parts[..] else {
        return None;
    };
    let up_to = |part: &str, most: u32| part.parse::<u32>().is_ok_and(|n| (1..=most).contains(&n));
    let digits = text.chars().all(|c| c.is_ascii_digit() || c == sign);
    // The day comes first, or with slashes the month may.
    let day_month = up_to(first, 31) && up_to(second, 12);
    let month_day = sign == '/' && up_to(first, 12) && up_to(second, 31);
    (digits && year.len() == 4 && (day_month || month_day)).then_some(sign)
}

/// The decimal sign of a number, where nothing but one explains it: `1,234`
/// may be a thousand or a little more than one and says nothing.
fn decimal_sign(number: String) -> Option<char> {
    let sign = |c: char| c == '.' || c == ',';
    if !number.chars().all(|c| c.is_ascii_digit() || sign(c)) {
        return None;
    }
    let (whole, decimals) = number.rsplit_once(sign)?;
    let last = number[whole.len()..].chars().next()?;
    if whole.is_empty() || decimals.is_empty() {
        return None;
    }
    let mut groups = whole.split(sign);
    let first = groups.next()?;
    let rest: Vec<&str> = groups.collect();
    if rest.is_empty() {
        let grouped = decimals.len() == 3 && first.len() <= 3 && first != "0";
        // `01.05` is a day of May, not a number.
        let padded = first.len() > 1 && first.starts_with('0');
        return (!grouped && !padded).then_some(last);
    }
    let other = if last == '.' { ',' } else { '.' };
    let grouped = first.len() <= 3
        && rest.iter().all(|g| g.len() == 3)
        && !whole.contains(last)
        && whole.contains(other);
    grouped.then_some(last)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_number_shows_its_decimal_sign_or_nothing() {
        let sign = |s: &str| decimal_sign(s.into());
        for comma in ["1,5", "0,125", "1234,567", "1.234,50", "1.234.567,8"] {
            assert_eq!(sign(comma), Some(','), "{comma}");
        }
        for point in ["1.5", "0.125", "1234.567", "1,234.50", "1,234,567.8"] {
            assert_eq!(sign(point), Some('.'), "{point}");
        }
        for neither in [
            "12",
            "1,234",
            "1.234",
            "1.2.3",
            "1.234.567",
            "01.05",
            ".5",
            "5.",
            "a1,5",
        ] {
            assert_eq!(sign(neither), None, "{neither}");
        }
    }

    #[test]
    fn the_language_is_the_files() {
        for (text, separator, locale) in [
            // A point, unless the file shows otherwise.
            ("a,1.5\n", ',', Locale::EnUs),
            ("a;1.5\nb;7\n", ';', Locale::EnUs),
            ("Müller;1\n", ';', Locale::EnUs),
            ("1.234;x\n", ';', Locale::EnUs),
            ("2026-01-02,3/4/2026\n", ',', Locale::EnUs),
            // Decimal commas between semicolons, between tabs and in quotes.
            ("a;1,5\nb;1.5\n", ';', Locale::DeDe),
            ("a;-1.234,50 €\n", ';', Locale::DeDe),
            ("1,5\t2,5\n", '\t', Locale::DeDe),
            ("\"1,5\",\"2,5\"\n", ',', Locale::DeDe),
            ("\"1,5\",2.5,3.5\n", ',', Locale::EnUs),
            // The dates, and the sign between a number's groups.
            ("31.12.2026,7\n", ',', Locale::DeDe),
            ("31.12.2026,7.5\n", ',', Locale::EnUs),
            ("31/12/2026;7,5\n", ';', Locale::ItIt),
            ("31/12/2026;1 234,5\n", ';', Locale::FrFr),
            ("12 345,5;x\n", ';', Locale::FrFr),
        ] {
            assert_eq!(of_text(text, separator), locale, "{text:?}");
        }
    }
}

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
//! the file shows it. A file that shows one is the same file for everyone who
//! opens it; the language of the person who does only decides what it leaves
//! open (`1.234`, `03/04/2026`).

use paged_fmt::delimited::{lines, unquoted};
use sheet_core::Locale;

/// How the numbers of a file are written, and its dates in digits
/// (`3/4/2026`), which may have the day first beside decimal points.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct FieldLanguage {
    pub numbers: Locale,
    pub dates: Locale,
}

impl From<Locale> for FieldLanguage {
    fn from(locale: Locale) -> Self {
        FieldLanguage {
            numbers: locale,
            dates: locale,
        }
    }
}

impl FieldLanguage {
    fn new(numbers: Locale, day_first: bool) -> Self {
        let dates = match (day_first, numbers) {
            (false, _) => Locale::EnUs,
            (true, Locale::EnUs) => Locale::ItIt,
            (true, _) => numbers,
        };
        FieldLanguage { numbers, dates }
    }

    /// Of a language tag: `en-GB` has decimal points and the day first.
    pub fn of_tag(tag: &str) -> Self {
        let numbers = locale_from_tag(tag);
        let mut parts = tag.split(['-', '_']);
        let english = parts.next().is_some_and(|l| l.eq_ignore_ascii_case("en"));
        let region = parts.next_back().unwrap_or("US").to_ascii_uppercase();
        let day_first = english && !matches!(region.as_str(), "US" | "CA" | "PH");
        FieldLanguage::new(numbers, day_first || numbers != Locale::EnUs)
    }

    /// The one `text` is read in: the dates have their own sign.
    pub(super) fn of_field(&self, text: &str) -> Locale {
        match numeric_date(text) {
            Some(_) => self.dates,
            None => self.numbers,
        }
    }
}

/// Map a BCP-47-ish host language tag to the display locale (`de-AT` → de).
pub fn locale_from_tag(tag: &str) -> Locale {
    let lang = tag.split(['-', '_']).next().unwrap_or("");
    match lang.to_ascii_lowercase().as_str() {
        "de" => Locale::DeDe,
        "fr" => Locale::FrFr,
        "es" => Locale::EsEs,
        "it" => Locale::ItIt,
        _ => Locale::EnUs,
    }
}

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
    /// Dates in which only the day can be the first part, or the second.
    day_first: u32,
    month_first: u32,
}

/// The language of the numbers and dates in `text`. The numbers are written
/// as most of them are that show it, in a tie as the separator suggests; where
/// none does, dates like `31.12.2026` show decimal commas. A date with a part
/// above 12 shows the order of all. `reader` is the language, as a tag, of who
/// opens the file, for what it does not show.
pub(super) fn of_text(text: &str, separator: char, reader: Option<&str>) -> FieldLanguage {
    let mut seen = Seen::default();
    for line in lines(text, separator) {
        for field in line.fields {
            seen.field(unquoted(field).trim());
        }
    }
    let reader = reader.map_or(Locale::EnUs.into(), FieldLanguage::of_tag);
    let commas = match separator {
        ';' => seen.commas >= seen.points,
        _ => seen.commas > seen.points,
    };
    let shown = seen.commas + seen.points > 0;
    let numbers = if shown && !commas {
        Locale::EnUs
    } else if !shown && seen.dotted == 0 {
        reader.numbers
    } else if seen.dotted > 0 && seen.dotted >= seen.slashed {
        Locale::DeDe
    } else if seen.spaced > 0 {
        Locale::FrFr
    } else if seen.slashed > 0 {
        Locale::ItIt
    } else {
        Locale::DeDe
    };
    let day_first = match seen.day_first.cmp(&seen.month_first) {
        std::cmp::Ordering::Greater => true,
        std::cmp::Ordering::Less => false,
        // The reader's order, if the numbers are the reader's too.
        _ if reader.numbers == numbers => reader.dates != Locale::EnUs,
        _ => numbers != Locale::EnUs,
    };
    FieldLanguage::new(numbers, day_first)
}

impl Seen {
    fn field(&mut self, text: &str) {
        if !text.contains(|c: char| c.is_ascii_digit()) {
            return;
        }
        if let Some(parts) = numeric_date(text) {
            if let [first, second, year] = parts[..] {
                let days = |part: u32| (13..=31).contains(&part);
                let months = |part: u32| (1..=12).contains(&part);
                // `2026-01-02` says nothing.
                let dated = year >= if text.contains('/') { 0 } else { 1900 };
                if dated && (days(first) || months(first)) {
                    self.day_first += u32::from(days(first) && months(second));
                    self.month_first += u32::from(months(first) && days(second));
                    self.slashed += u32::from(text.contains('/'));
                }
            }
            return;
        }
        if is_dotted_date(text) {
            self.dotted += 1;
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

/// The numbers of a date in digits and `/` or `-`, two or three of them
/// (`3/4`, `3/4/2026`, `2026-04-03 09:30`).
fn numeric_date(text: &str) -> Option<Vec<u32>> {
    let (date, time) = text.trim().split_once(' ').unwrap_or((text.trim(), ""));
    let sign = date.chars().find(|c| !c.is_ascii_digit())?;
    let is_time = |c: char| c.is_ascii_digit() || ":., apmAPM".contains(c);
    if !matches!(sign, '/' | '-') || !time.chars().all(is_time) {
        return None;
    }
    let number = |part: &str| match part.len() {
        1..=4 if part.bytes().all(|b| b.is_ascii_digit()) => part.parse().ok(),
        _ => None,
    };
    let parts: Vec<u32> = date.split(sign).map(number).collect::<Option<_>>()?;
    (2..=3).contains(&parts.len()).then_some(parts)
}

/// `31.12.2026`, with or without a time.
fn is_dotted_date(text: &str) -> bool {
    let date = text.split(' ').next().unwrap_or_default();
    let parts: Vec<&str> = date.split('.').collect();
    let [day, month, year] = parts[..] else {
        return false;
    };
    let up_to = |part: &str, most: u32| part.parse::<u32>().is_ok_and(|n| (1..=most).contains(&n));
    year.len() == 4 && up_to(year, 9999) && up_to(day, 31) && up_to(month, 12)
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
        use Locale::*;
        let same = |locale| (locale, locale);
        for (text, separator, expected) in [
            // A point, unless the file shows otherwise.
            ("a,1.5\n", ',', same(EnUs)),
            ("a;1.5\nb;7\n", ';', same(EnUs)),
            ("Müller;1\n", ';', same(EnUs)),
            ("2026-01-02,3/4/2026\n", ',', same(EnUs)),
            // Decimal commas between semicolons, between tabs and in quotes.
            ("a;1,5\nb;1.5\n", ';', same(DeDe)),
            ("a;-1.234,50 €\n", ';', same(DeDe)),
            ("1,5\t2,5\n", '\t', same(DeDe)),
            ("\"1,5\",\"2,5\"\n", ',', same(DeDe)),
            ("\"1,5\",2.5,3.5\n", ',', same(EnUs)),
            // Most of the numbers, whatever parts the fields.
            ("a;1,5\nb;12.50\nc;9.99\n", ';', same(EnUs)),
            ("a;1,5\nb;12,50\nc;9.99\n", ';', same(DeDe)),
            // The dates, and the sign between a number's groups.
            ("31.12.2026,7\n", ',', same(DeDe)),
            ("31.12.2026 09:30,7\n", ',', same(DeDe)),
            ("31.12.2026,7.5\n", ',', same(EnUs)),
            ("31/12/2026;7,5\n", ';', same(ItIt)),
            ("31/12/2026;1 234,5\n", ';', same(FrFr)),
            ("12 345,5;x\n", ';', same(FrFr)),
            // A day above 12 shows the order of every date.
            ("03/04/2026,15/04/2026\n", ',', (EnUs, ItIt)),
            ("03/04/26 9:30 PM,15/04/26 10:00 AM\n", ',', (EnUs, ItIt)),
            ("03-04-2026,15-04-2026,1.5\n", ',', (EnUs, ItIt)),
            ("03/04/2026,04/15/2026\n", ',', same(EnUs)),
            ("04/15/2026;7,5\n", ';', (ItIt, EnUs)),
        ] {
            let read = of_text(text, separator, None);
            assert_eq!((read.numbers, read.dates), expected, "{text:?}");
        }
    }

    #[test]
    fn what_a_file_does_not_show_is_in_its_readers_language() {
        use Locale::*;
        for (text, reader, numbers, dates) in [
            ("Umsatz;1.234\n", "de-AT", DeDe, DeDe),
            ("Umsatz;1.234\n", "en-US", EnUs, EnUs),
            ("Umsatz;1.234\n", "", EnUs, EnUs),
            ("3/4/2026;1\n", "fr-FR", FrFr, FrFr),
            ("3/4/2026;1\n", "en-GB", EnUs, ItIt),
            // What it shows is the same for everyone.
            ("3/4/2026;1.5\n", "de-DE", EnUs, EnUs),
            ("3/4/2026;1,5\n", "en-US", ItIt, ItIt),
            ("15/4/2026;1.5\n", "en-US", EnUs, ItIt),
        ] {
            let read = of_text(text, ';', Some(reader));
            assert_eq!(read, FieldLanguage { numbers, dates }, "{text:?} {reader}");
        }
    }
}

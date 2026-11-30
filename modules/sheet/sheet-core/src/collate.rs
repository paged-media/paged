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

//! Excel's text order and the equality that goes with it (sheet ADR 533,
//! amendment of 2026-11-30): the text folded as the comparison operators
//! fold it ([`crate::casefold::full`]: `ß` is `ss`, case, width and kana type
//! aside), then compared by the root collation of the Unicode Collation
//! Algorithm (CLDR, through ICU4X's compiled root data) to the secondary
//! level: accents count, case does not; punctuation and spaces are letters
//! that sort before the digits, the digits before the letters; a composed
//! and a decomposed accent are one letter, a compatibility character is its
//! plain form (`²` is `2`, `ﬁ` is `fi`), and the ignorable characters (a soft
//! hyphen, a zero-width joiner) count for nothing.
//!
//! Measured against Excel for Mac 2026-11-30 (the `collate` cases of the text
//! corpus): every one of 240 seeded random pairs over an alphabet of accented,
//! Nordic, Turkish and German letters, digits, a hyphen, an apostrophe and a
//! space orders as here, as do the sort orders of eight word lists. Excel
//! differs where it is not an order at all: it puts `straße` after `strassf`
//! although `straße` = `strasse` < `strassf`, and `ﬁb` before `fia`.
//!
//! The order is a total preorder: two texts can be equal and different
//! (`"a"` and `"A"`, `"ß"` and `"ss"`). Callers that need a total order break
//! the tie themselves; Excel's own sorts keep equal texts in their first
//! order (a stable sort).

use std::cmp::Ordering;
use std::sync::OnceLock;

use icu_collator::options::{CollatorOptions, Strength};
use icu_collator::CollatorBorrowed;

const fn options() -> CollatorOptions {
    let mut o = CollatorOptions::default();
    o.strength = Some(Strength::Secondary);
    o
}

/// The root collator, compared to the secondary level (the compiled root
/// data only: no locale tailoring is linked).
static ROOT: CollatorBorrowed<'static> = CollatorBorrowed::new_root(options());

/// Whether `s` is printable ASCII only (space to tilde), the fast path.
fn printable(s: &str) -> bool {
    s.bytes().all(|b| (0x20..0x7f).contains(&b))
}

/// The collation rank of each printable ASCII byte (a letter and its capital
/// share one), derived once from the collator itself, so the fast path is
/// the collation by construction: in the root collation a printable ASCII
/// character is one primary weight and no two of them contract.
fn ascii_ranks() -> &'static [u8; 128] {
    static RANKS: OnceLock<[u8; 128]> = OnceLock::new();
    RANKS.get_or_init(|| {
        let mut chars: Vec<u8> = (0x20u8..0x7f).collect();
        let text = |b: u8| char::from(b).to_string();
        chars.sort_by(|&a, &b| ROOT.compare(&text(a), &text(b)));
        let mut ranks = [0u8; 128];
        let mut rank = 0u8;
        for (i, &c) in chars.iter().enumerate() {
            if i == 0 || ROOT.compare(&text(chars[i - 1]), &text(c)) != Ordering::Equal {
                rank += 1;
            }
            ranks[usize::from(c)] = rank;
        }
        ranks
    })
}

/// Printable ASCII has no accents, so equal ranks are equal texts.
fn ascii_cmp(a: &str, b: &str) -> Ordering {
    let r = ascii_ranks();
    a.bytes()
        .map(|c| r[usize::from(c)])
        .cmp(b.bytes().map(|c| r[usize::from(c)]))
}

/// The order of `a` and `b` (see the module doc); `Equal` exactly when [`eq`].
pub fn cmp(a: &str, b: &str) -> Ordering {
    if printable(a) && printable(b) {
        return ascii_cmp(a, b);
    }
    ROOT.compare(
        &crate::casefold::full::key(a),
        &crate::casefold::full::key(b),
    )
}

/// Whether `a` and `b` are the same text to Excel's comparison operators,
/// criteria, `XLOOKUP`/`XMATCH`, `UNIQUE` and `SWITCH`.
pub fn eq(a: &str, b: &str) -> bool {
    if printable(a) && printable(b) {
        return a.eq_ignore_ascii_case(b);
    }
    cmp(a, b) == Ordering::Equal
}

/// A key under which two texts are equal exactly when [`eq`] says so (for a
/// map or a set): the collation's sort key, one character per byte.
pub fn key(s: &str) -> String {
    let mut bytes: Vec<u8> = Vec::new();
    let Ok(()) = ROOT.write_sort_key_to(&crate::casefold::full::key(s), &mut bytes);
    bytes.into_iter().map(char::from).collect()
}

#[cfg(test)]
#[allow(non_snake_case)]
mod tests {
    use super::*;
    use Ordering::*;

    #[test]
    fn excel_measured_orders__feat__sheet_calc_model() {
        // Excel for Mac, 2026-11-30 (and sheet ADR 533).
        for (a, b, want) in [
            ("ä", "b", Less),
            ("a", "ä", Less),
            ("ä", "ae", Less),
            ("ä", "az", Less),
            ("é", "f", Less),
            ("ß", "ss", Equal),
            ("ß", "st", Less),
            ("ß", "sr", Greater),
            ("straße", "strasse", Equal),
            ("straße", "strasze", Less),
            ("æ", "ae", Greater),
            ("æ", "af", Less),
            ("ﬁ", "fi", Equal),
            ("ĳ", "ij", Equal),
            ("å", "b", Less),
            ("ø", "p", Less),
            ("þ", "z", Greater),
            ("ı", "i", Greater),
            ("ı", "j", Less),
            ("İ", "i", Greater),
            ("ş", "t", Less),
            ("coté", "côte", Less),
            ("co-op", "coo", Less),
            ("-a", "a", Less),
            (" b", "a", Less),
            ("1", "a", Less),
            ("a2", "a10", Greater),
            ("²", "2", Equal),
            ("a", "A", Equal),
            ("a", "ａ", Equal),
            ("あ", "ア", Equal),
            ("é", "e\u{301}", Equal),
            ("a\u{ad}b", "ab", Equal),
            ("€", "$", Greater),
            ("@", "#", Less),
            ("", "a", Less),
            ("α", "z", Greater),
        ] {
            assert_eq!(cmp(a, b), want, "{a:?} {b:?}");
            assert_eq!(eq(a, b), want == Equal, "{a:?} {b:?}");
            assert_eq!(key(a) == key(b), want == Equal, "{a:?} {b:?}");
            assert_eq!(key(a).cmp(&key(b)), want, "{a:?} {b:?}");
        }
    }

    #[test]
    fn ascii_fast_path_is_the_collation__feat__sheet_calc_model() {
        // A seeded walk over printable ASCII pairs: the rank table orders
        // every pair as the collator does.
        let mut x: u64 = 0x2545_f491_4f6c_dd1d;
        let mut next = || {
            x ^= x << 13;
            x ^= x >> 7;
            x ^= x << 17;
            x
        };
        let mut word = || -> String {
            let n = next() % 5;
            (0..n)
                .map(|_| char::from(0x20 + (next() % 95) as u8))
                .collect()
        };
        for _ in 0..4000 {
            let (a, b) = (word(), word());
            let slow = ROOT.compare(
                &crate::casefold::full::key(&a),
                &crate::casefold::full::key(&b),
            );
            assert_eq!(ascii_cmp(&a, &b), slow, "{a:?} {b:?}");
            assert_eq!(eq(&a, &b), slow == Equal, "{a:?} {b:?}");
        }
    }
}

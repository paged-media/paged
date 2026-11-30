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

//! Case-insensitive text, the one way the engine does it.
//!
//! Excel does not compare text one way. Measured (sheet ADR 533), it has
//! three rules, and this module is those three, each built on the one before:
//!
//! 1. **Names** (this module's top level): sheet, table, column and defined
//!    names, `LET` locals, and the text functions' case-insensitive mode
//!    (`TEXTBEFORE`, `TEXTSPLIT`). Each character maps to its counterpart of
//!    the other case, one for one: `"Ä" = "ä"` and `"Σ" = "σ" = "ς"`, but
//!    `"ß" <> "SS"`, since no single character is the capital of `ß`.
//! 2. **[`wide`]**: what `MATCH`, `VLOOKUP`, `HLOOKUP`, `SEARCH` and every
//!    wildcard pattern do. Still one character for one, and width and kana
//!    type are ignored as well: full-width `Ａ` is `a`, half-width `ｱ` is
//!    `ア`, hiragana `あ` is `ア`, small `ァ` is `ア`.
//! 3. **[`full`]**: the fold under the comparison operators, criteria
//!    without wildcards, `XLOOKUP`/`XMATCH`, `UNIQUE`, `SWITCH` and sorting.
//!    A character may fold to several: `ß` is `ss`, `ﬁ` is `fi`, `ŉ` is
//!    `ʼn`, `İ` is `i̇`, and a half-width kana with its voicing mark is the
//!    one voiced kana. Those callers compare the folded text by Excel's
//!    collation, [`crate::collate`] (since 2026-11-30, sheet ADR 533).
//!
//! The order of each `cmp` here is the code-point order of the folded text,
//! not a collation (`"ä"` after `"z"`); Excel's order is
//! [`crate::collate::cmp`].

use std::cmp::Ordering;

/// The case-folded form of one character: its one-character capital mapped
/// back to lower case. A character whose capital is several characters
/// (`ß` → `SS`) has no one-character capital and stays itself.
///
/// The dotless `ı` stays itself too: its capital is `I`, but Excel does not
/// take the two for one letter (`MATCH("I", …)` misses `ı`, `"I"="ı"` is
/// `FALSE`).
#[inline]
pub fn fold_char(c: char) -> char {
    if c.is_ascii() {
        return c.to_ascii_lowercase();
    }
    if c == 'ı' {
        return c;
    }
    let upper = single(c.to_uppercase()).unwrap_or(c);
    single(upper.to_lowercase()).unwrap_or(upper)
}

/// The one character of a case mapping, or `None` when it maps to several.
fn single(mut mapped: impl Iterator<Item = char>) -> Option<char> {
    let first = mapped.next()?;
    mapped.next().is_none().then_some(first)
}

/// The folded characters of `s`.
pub fn chars(s: &str) -> impl Iterator<Item = char> + Clone + '_ {
    s.chars().map(fold_char)
}

/// `s` folded: a key under which two texts are equal exactly when [`eq`]
/// says so (for a map or a set).
pub fn key(s: &str) -> String {
    if s.is_ascii() {
        s.to_ascii_lowercase()
    } else {
        chars(s).collect()
    }
}

/// Whether `a` and `b` are the same text, case aside.
pub fn eq(a: &str, b: &str) -> bool {
    if a.is_ascii() && b.is_ascii() {
        return a.eq_ignore_ascii_case(b);
    }
    chars(a).eq(chars(b))
}

/// Whether two characters are the same, case aside.
#[inline]
pub fn eq_char(a: char, b: char) -> bool {
    a == b || fold_char(a) == fold_char(b)
}

/// The order of `a` and `b`, case aside: the code-point order of the folded
/// texts. `Equal` exactly when [`eq`].
pub fn cmp(a: &str, b: &str) -> Ordering {
    chars(a).cmp(chars(b))
}

/// Whether `s` starts with `prefix`, case aside.
pub fn starts_with(s: &str, prefix: &str) -> bool {
    let mut s = chars(s);
    chars(prefix).all(|p| s.next() == Some(p))
}

/// Whether `haystack` contains `needle`, case aside.
pub fn contains(haystack: &str, needle: &str) -> bool {
    key(haystack).contains(key(needle).as_str())
}

/// The half-width forms `U+FF61..=U+FF9F` at full width, in code-point order.
const HALF_KATAKANA: &str =
    "。「」、・ヲァィゥェォャュョッーアイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワン゛゜";

/// `c` at its normal width: a full-width Latin form as the Latin character,
/// a half-width kana, Hangul letter or symbol as the full-width one, the
/// ideographic space as a space.
fn unwidth(c: char) -> char {
    let at = |base: u32, from: u32| char::from_u32(base + (c as u32 - from)).unwrap_or(c);
    match c {
        '\u{3000}' => ' ',
        '\u{FF01}'..='\u{FF5E}' => at(0x21, 0xFF01),
        '\u{FF61}'..='\u{FF9F}' => HALF_KATAKANA.chars().nth(c as usize - 0xFF61).unwrap_or(c),
        '\u{FFA0}' => '\u{3164}',
        '\u{FFA1}'..='\u{FFBE}' => at(0x3131, 0xFFA1),
        '\u{FFC2}'..='\u{FFC7}' => at(0x314F, 0xFFC2),
        '\u{FFCA}'..='\u{FFCF}' => at(0x3155, 0xFFCA),
        '\u{FFD2}'..='\u{FFD7}' => at(0x315B, 0xFFD2),
        '\u{FFDA}'..='\u{FFDC}' => at(0x3161, 0xFFDA),
        '\u{FFE0}' => '¢',
        '\u{FFE1}' => '£',
        '\u{FFE2}' => '¬',
        '\u{FFE3}' => '¯',
        '\u{FFE4}' => '¦',
        '\u{FFE5}' => '¥',
        '\u{FFE6}' => '₩',
        '\u{FFE8}' => '│',
        '\u{FFE9}' => '←',
        '\u{FFEA}' => '↑',
        '\u{FFEB}' => '→',
        '\u{FFEC}' => '↓',
        '\u{FFED}' => '■',
        '\u{FFEE}' => '○',
        _ => c,
    }
}

/// A kana as the large katakana: hiragana as katakana, a small kana as the
/// large one. The iteration marks (`ゝ`, `ヽ`) stay apart, as in Excel.
fn unkana(c: char) -> char {
    let c = match c {
        '\u{3041}'..='\u{3096}' => char::from_u32(c as u32 + 0x60).unwrap_or(c),
        _ => c,
    };
    match c {
        'ァ' | 'ィ' | 'ゥ' | 'ェ' | 'ォ' | 'ッ' | 'ャ' | 'ュ' | 'ョ' | 'ヮ' => {
            char::from_u32(c as u32 + 1).unwrap_or(c)
        }
        'ヵ' => 'カ',
        'ヶ' => 'ケ',
        _ => c,
    }
}

/// The one-to-one fold that also ignores width and kana type: the rule of
/// `MATCH`, `VLOOKUP`, `HLOOKUP`, `SEARCH` and of wildcard patterns.
///
/// One character stays one character, so `ß` is not `ss` here and a
/// half-width kana followed by its voicing mark (two characters) is not the
/// voiced kana (one).
pub mod wide {
    use std::cmp::Ordering;

    /// The folded form of one character.
    #[inline]
    pub fn fold_char(c: char) -> char {
        if c.is_ascii() {
            return c.to_ascii_lowercase();
        }
        super::fold_char(super::unkana(super::unwidth(c)))
    }

    /// The folded characters of `s`, one for each of its characters.
    pub fn chars(s: &str) -> impl Iterator<Item = char> + Clone + '_ {
        s.chars().map(fold_char)
    }

    /// `s` folded: a key under which two texts are equal exactly when
    /// [`eq`] says so.
    pub fn key(s: &str) -> String {
        if s.is_ascii() {
            s.to_ascii_lowercase()
        } else {
            chars(s).collect()
        }
    }

    /// Whether `a` and `b` are the same text under this fold.
    pub fn eq(a: &str, b: &str) -> bool {
        if a.is_ascii() && b.is_ascii() {
            return a.eq_ignore_ascii_case(b);
        }
        chars(a).eq(chars(b))
    }

    /// The code-point order of the folded texts. `Equal` exactly when [`eq`].
    pub fn cmp(a: &str, b: &str) -> Ordering {
        chars(a).cmp(chars(b))
    }
}

/// The fold of the comparison operators, of criteria without wildcards, of
/// `XLOOKUP`/`XMATCH`, `UNIQUE`, `SWITCH` and of sorting: [`wide`], and a
/// character may fold to several.
///
/// `ß` and `ẞ` are `ss`, a ligature is its letters (`ﬁ` is `fi`), `ŉ` is
/// `ʼn`, `İ` is `i` and a combining dot, and a kana followed by a voicing
/// mark is the voiced kana. Not folded, as measured in Excel: `ı` (not `i`),
/// the Greek letters with an iota subscript (`ᾳ` is not `αι`; `ᾼ` is `ᾳ`),
/// `Æ` (not `AE`), and accents (`é` is not `e`).
///
/// What Excel's comparison also does and this does not: it takes a composed
/// and a decomposed accented letter for one, a compatibility character for
/// its plain form (`①` for `1`), and ignores a soft hyphen and a zero-width
/// joiner (sheet ADR 533).
pub mod full {
    use std::cmp::Ordering;

    /// The voiced (`semi`: semi-voiced) form of a large katakana, if it has
    /// one.
    fn voiced(c: char, semi: bool) -> Option<char> {
        let step = match (c, semi) {
            ('ハ' | 'ヒ' | 'フ' | 'ヘ' | 'ホ', true) => 2,
            (_, true) => return None,
            ('ウ', false) => return Some('ヴ'),
            ('ワ', false) => return Some('ヷ'),
            ('ヰ', false) => return Some('ヸ'),
            ('ヱ', false) => return Some('ヹ'),
            ('ヲ', false) => return Some('ヺ'),
            (
                'カ' | 'キ' | 'ク' | 'ケ' | 'コ' | 'サ' | 'シ' | 'ス' | 'セ' | 'ソ' | 'タ' | 'チ'
                | 'ツ' | 'テ' | 'ト' | 'ハ' | 'ヒ' | 'フ' | 'ヘ' | 'ホ',
                false,
            ) => 1,
            _ => return None,
        };
        char::from_u32(c as u32 + step)
    }

    /// Whether `c` is a Greek letter with an iota subscript: its capital is
    /// written with a following `Ι`, which Excel does not fold it to.
    fn iota_subscript(c: char) -> bool {
        if !('\u{1F80}'..='\u{1FFC}').contains(&c) {
            return false;
        }
        // `ᾳ` is `ΑΙ` in capitals: another letter first, the iota last. (`ΐ`
        // is an iota with marks, not a subscript.)
        let mut upper = c.to_uppercase();
        upper.next() != Some('Ι') && upper.last() == Some('Ι')
    }

    /// `s` folded: a key under which two texts are equal exactly when
    /// [`eq`] says so, and whose order is [`cmp`]'s.
    pub fn key(s: &str) -> String {
        if s.is_ascii() {
            return s.to_ascii_lowercase();
        }
        let mut out = String::with_capacity(s.len());
        for c in s.chars() {
            if c.is_ascii() {
                out.push(c.to_ascii_lowercase());
                continue;
            }
            let c = super::unkana(super::unwidth(c));
            // A voicing mark joins the kana before it.
            let semi = matches!(c, '\u{309A}' | '\u{309C}');
            if semi || matches!(c, '\u{3099}' | '\u{309B}') {
                if let Some(v) = out.chars().next_back().and_then(|p| voiced(p, semi)) {
                    out.pop();
                    out.push(v);
                    continue;
                }
            }
            for lower in c.to_lowercase() {
                if lower == 'ı' || iota_subscript(lower) {
                    out.push(super::fold_char(lower));
                    continue;
                }
                for upper in lower.to_uppercase() {
                    out.extend(upper.to_lowercase());
                }
            }
        }
        out
    }

    /// Whether `a` and `b` are the same text under this fold.
    pub fn eq(a: &str, b: &str) -> bool {
        if a.is_ascii() && b.is_ascii() {
            return a.eq_ignore_ascii_case(b);
        }
        key(a) == key(b)
    }

    /// The code-point order of the folded texts. `Equal` exactly when [`eq`].
    pub fn cmp(a: &str, b: &str) -> Ordering {
        if a.is_ascii() && b.is_ascii() {
            return super::chars(a).cmp(super::chars(b));
        }
        key(a).cmp(&key(b))
    }

    /// Whether `s` starts with `prefix` under this fold.
    pub fn starts_with(s: &str, prefix: &str) -> bool {
        key(s).starts_with(key(prefix).as_str())
    }
}

#[cfg(test)]
#[allow(non_snake_case)]
mod tests {
    use super::*;

    #[test]
    fn ascii_and_accented_letters_fold__feat__sheet_calc_model() {
        assert!(eq("Hello", "hELLO"));
        assert!(eq("Ä", "ä"));
        assert!(eq("ÜBERSICHT", "übersicht"));
        assert!(eq("Été", "ÉTÉ"));
        assert!(eq("Привет", "ПРИВЕТ"));
        assert!(!eq("a", "ä"));
    }

    #[test]
    fn sharp_s_is_not_double_s__feat__sheet_calc_model() {
        assert!(!eq("straße", "STRASSE"));
        assert!(!eq("straße", "strasse"));
        assert!(eq("straße", "STRAßE"));
        assert_eq!(fold_char('ß'), 'ß');
    }

    #[test]
    fn both_sigmas_are_one_letter__feat__sheet_calc_model() {
        assert!(eq("ΟΔΟΣ", "οδος"));
        assert!(eq("οδος", "οδοσ"));
    }

    #[test]
    fn key_and_cmp_agree_with_eq__feat__sheet_calc_model() {
        for (a, b) in [("Ärger", "ÄRGER"), ("abc", "ABD"), ("straße", "STRASSE")] {
            assert_eq!(key(a) == key(b), eq(a, b));
            assert_eq!(cmp(a, b) == Ordering::Equal, eq(a, b));
        }
        assert_eq!(cmp("apple", "Banana"), Ordering::Less);
        assert_eq!(cmp("Zebra", "apple"), Ordering::Greater);
        assert_eq!(cmp("ä", "Ö"), Ordering::Less);
    }

    #[test]
    fn prefix_and_substring__feat__sheet_calc_model() {
        assert!(starts_with("Übersicht 2026", "ÜBER"));
        assert!(!starts_with("Üb", "über"));
        assert!(contains("Die Straße", "STRAßE"));
        assert!(!contains("Die Straße", "STRASSE"));
    }

    #[test]
    fn the_dotless_i_is_its_own_letter__feat__sheet_calc_model() {
        // Excel: `"I"="ı"` FALSE, `MATCH("I", {"ı"}, 0)` #N/A, and
        // `"İ"="i"` FALSE.
        assert!(!eq("I", "ı"));
        assert!(!wide::eq("I", "ı"));
        assert!(!full::eq("I", "ı"));
        assert!(!full::eq("İ", "i"));
        assert!(!full::eq("İ", "I"));
        assert!(full::eq("İ", "i\u{307}"));
    }

    #[test]
    fn the_wide_fold_ignores_width_and_kana_type__feat__sheet_calc_model() {
        // Excel: MATCH("a", {"Ａ"}, 0), MATCH("Ａ", {"A"}, 0), SEARCH("a","Ａ"),
        // MATCH("ア", {"あ"}, 0), MATCH("ア", {"ｱ"}, 0), MATCH("ア", {"ァ"}, 0),
        // MATCH("ツ", {"ッ"}, 0) all match.
        for (a, b) in [
            ("a", "Ａ"),
            ("Ａ", "A"),
            ("ａ", "Ａ"),
            ("ア", "あ"),
            ("ア", "ｱ"),
            ("ア", "ァ"),
            ("ツ", "ッ"),
            ("Ä", "ä"),
        ] {
            assert!(wide::eq(a, b), "{a} {b}");
            assert_eq!(wide::key(a), wide::key(b), "{a} {b}");
            assert_eq!(wide::cmp(a, b), Ordering::Equal, "{a} {b}");
        }
        // One character stays one: MATCH("ss", {"ß"}, 0), MATCH("fi", {"ﬁ"}, 0)
        // and MATCH("ｶﾞ", {"ガ"}, 0) are #N/A.
        for (a, b) in [("ss", "ß"), ("fi", "ﬁ"), ("ｶﾞ", "ガ"), ("e", "é")] {
            assert!(!wide::eq(a, b), "{a} {b}");
        }
        // The names fold knows neither: a sheet `Ａ` is not the sheet `A`.
        assert!(!eq("a", "Ａ"));
    }

    #[test]
    fn the_full_fold_expands__feat__sheet_calc_model() {
        // Each pair is `=a=b` TRUE in Excel.
        for (a, b) in [
            ("ß", "ss"),
            ("ß", "SS"),
            ("ẞ", "ß"),
            ("ẞ", "ss"),
            ("straße", "STRASSE"),
            ("ﬁ", "fi"),
            ("ﬀ", "FF"),
            ("ﬃ", "ffi"),
            ("ﬅ", "st"),
            ("ﬅ", "ﬆ"),
            ("ŉ", "ʼn"),
            ("ǰ", "J\u{30C}"),
            ("և", "եւ"),
            ("ẖ", "h\u{331}"),
            ("ΐ", "\u{1FD3}"),
            ("ᾼ", "ᾳ"),
            ("ſ", "S"),
            ("K", "k"),
            ("ς", "Σ"),
            ("ǅ", "ǆ"),
            ("Ǆ", "ǆ"),
            ("Ａ", "A"),
            ("ａ", "A"),
            ("１", "1"),
            ("\u{3000}", " "),
            ("ｱ", "ア"),
            ("あ", "ア"),
            ("ア", "ァ"),
            ("ぁ", "あ"),
            ("ッ", "ツ"),
            ("ヵ", "カ"),
            ("ヶ", "ケ"),
            ("ゔ", "ヴ"),
            ("ｶﾞ", "ガ"),
            ("が", "か\u{3099}"),
            ("｡", "。"),
            ("￥", "¥"),
            ("￠", "¢"),
            ("￨", "│"),
            ("￩", "←"),
            ("ｰ", "ー"),
            ("\u{FFA0}", "\u{3164}"),
            ("\u{FFA1}", "\u{3131}"),
            ("Ꭰ", "ꭰ"),
            ("ა", "Ა"),
        ] {
            assert!(full::eq(a, b), "{a} {b}");
            assert_eq!(full::cmp(a, b), Ordering::Equal, "{a} {b}");
        }
        // Each pair is `=a=b` FALSE in Excel.
        for (a, b) in [
            ("ᾳ", "αι"),
            ("Æ", "AE"),
            ("œ", "oe"),
            ("e", "é"),
            ("a", "a\u{301}"),
            ("ー", "-"),
            ("ヽ", "ゝ"),
            ("co-op", "coop"),
            ("a b", "ab"),
        ] {
            assert!(!full::eq(a, b), "{a} {b}");
        }
    }

    #[test]
    fn the_full_order_puts_sharp_s_at_ss__feat__sheet_calc_model() {
        // Excel: "ß"<"st" TRUE, "ß"<"sr" FALSE, "ß">"s" TRUE, "ß"<"ss" FALSE,
        // "ss"<"ß" FALSE, "straße">"strassd" TRUE, "ß"<"t" TRUE. (Excel's
        // order is a collation and is not reproduced in general: it answers
        // FALSE for "straße"<"strassf", this order TRUE; sheet ADR 533.)
        assert_eq!(full::cmp("ß", "st"), Ordering::Less);
        assert_eq!(full::cmp("ß", "sr"), Ordering::Greater);
        assert_eq!(full::cmp("ß", "s"), Ordering::Greater);
        assert_eq!(full::cmp("ß", "ss"), Ordering::Equal);
        assert_eq!(full::cmp("straße", "strassd"), Ordering::Greater);
        assert_eq!(full::cmp("ß", "t"), Ordering::Less);
        assert!(full::starts_with("ßx", "SS"));
        assert!(!full::starts_with("s", "ß"));
    }
}

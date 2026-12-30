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

//! The family and the style a PDF font names. A PDF names a font by its
//! PostScript name (`Poppins-SemiBoldItalic`); its descriptor may add a
//! family (`Poppins SemiBold`), the legacy one that has the weight in it.
//! The document names a font as its own `name` table does.

use crate::vectors::ir::FontFace;

/// Families whose PostScript names end in letters their family does not.
const MONOTYPE: [&str; 3] = ["Arial", "TimesNewRoman", "CourierNew"];

/// `face`'s family and style.
pub(super) fn family_and_style(face: &FontFace) -> (String, String) {
    let ps = face.postscript_name.as_str();
    let (stem, style) = match ps.find(['-', ',']) {
        Some(i) => (&ps[..i], &ps[i + 1..]),
        None => (ps, ""),
    };
    let (family, rest) = match face.family.as_deref().map(str::trim) {
        Some(named) if !named.is_empty() => spelled_as(stem, named),
        _ => (plain_family(stem), ""),
    };
    let mut style = spell_style(if style.is_empty() { rest } else { style });
    if style.is_empty() && face.weight.is_some_and(|w| w >= 600) {
        style = "Bold".to_string();
    }
    if face.italic && !slanted(&style) {
        style = match style.as_str() {
            "" | "Regular" => "Italic".to_string(),
            s => format!("{s} Italic"),
        };
    }
    if style.is_empty() {
        style = "Regular".to_string();
    }
    (family, style)
}

fn slanted(style: &str) -> bool {
    style.contains("Italic") || style.contains("Oblique")
}

/// The family of the PostScript stem `stem` as the descriptor's `named`
/// spells it, and what the stem says past it. The words of `named` that the
/// stem has: `Poppins SemiBold` for `Poppins` is `Poppins`; a stem that says
/// something else (`FuturaBT` of `Futura Md BT`) takes the name whole.
fn spelled_as<'a>(stem: &'a str, named: &str) -> (String, &'a str) {
    let mut rest = stem;
    let mut end = 0;
    for (i, c) in named.char_indices() {
        if c.is_whitespace() || c == '-' {
            continue;
        }
        let mut left = rest.chars();
        match left.next() {
            Some(s) if s.eq_ignore_ascii_case(&c) => {
                rest = left.as_str();
                end = i + c.len_utf8();
            }
            _ => break,
        }
    }
    let after = &named[end..];
    if end == named.len() || rest.is_empty() && after.starts_with([' ', '-']) {
        let rest = rest.trim_end_matches("MT").trim_end_matches("PS");
        return (named[..end].to_string(), rest);
    }
    (named.to_string(), "")
}

fn plain_family(stem: &str) -> String {
    let bare = stem.trim_end_matches("MT").trim_end_matches("PS");
    let stem = if MONOTYPE.contains(&bare) { bare } else { stem };
    split_words(stem).join(" ")
}

/// A PostScript name's style in words: `BoldIt` is `Bold Italic`.
fn spell_style(style: &str) -> String {
    // An instance of a variable font: `Light_Bold` is its bold, and
    // `Regular_opsz200000_wght` its regular.
    let mut parts = style.split('_').filter(|p| {
        p.starts_with(|c: char| c.is_uppercase()) && !p.chars().any(|c| c.is_ascii_digit())
    });
    let style = match parts.next_back() {
        Some(part) if style.contains('_') => part,
        _ => style,
    };
    let style = style.strip_suffix("MT").unwrap_or(style);
    let mut out: Vec<String> = Vec::new();
    for word in split_words(style) {
        let word = match word.as_str() {
            "Reg" | "Rg" | "Roman" => "Regular",
            "It" | "Ital" => "Italic",
            "Obl" => "Oblique",
            "Bd" => "Bold",
            "Lt" => "Light",
            "Md" => "Medium",
            "Blk" => "Black",
            "Cn" | "Cond" => "Condensed",
            w => w,
        };
        // `SemiBold`, `ExtraLight`: one word, as the fonts write it.
        match out.last_mut() {
            Some(last) if matches!(last.as_str(), "Semi" | "Demi" | "Extra" | "Ultra") => {
                last.push_str(word);
            }
            _ => out.push(word.to_string()),
        }
    }
    out.join(" ")
}

/// The words of a name written together: `DMSansMedium` is `DM Sans Medium`.
fn split_words(s: &str) -> Vec<String> {
    let chars: Vec<char> = s.chars().collect();
    let mut words: Vec<String> = Vec::new();
    for (i, &c) in chars.iter().enumerate() {
        let after = i.checked_sub(1).map(|p| chars[p]);
        let starts = c.is_uppercase()
            && (after.is_some_and(|p| p.is_lowercase())
                || after.is_some_and(char::is_uppercase)
                    && chars.get(i + 1).is_some_and(|n| n.is_lowercase()));
        if starts || words.is_empty() {
            words.push(String::new());
        }
        if let Some(word) = words.last_mut() {
            word.push(c);
        }
    }
    words
}

#[cfg(test)]
mod tests {
    use super::*;

    fn of(ps: &str, family: Option<&str>, weight: Option<u32>) -> String {
        let (family, style) = family_and_style(&FontFace {
            postscript_name: ps.into(),
            family: family.map(str::to_string),
            weight,
            italic: false,
            serif: false,
        });
        format!("{family}/{style}")
    }

    #[test]
    fn a_font_is_named_as_its_own_name_table_names_it() {
        for (ps, family, weight, want) in [
            (
                "Poppins-SemiBoldItalic",
                Some("Poppins SemiBold"),
                600,
                "Poppins/SemiBold Italic",
            ),
            (
                "MyriadPro-Semibold",
                Some("Myriad Pro Light"),
                600,
                "Myriad Pro/Semibold",
            ),
            ("MyriadPro-It", Some("Myriad Pro"), 400, "Myriad Pro/Italic"),
            (
                "BarlowSemiCondensed-ExtraBold",
                Some("Barlow Semi Condensed ExtraBold"),
                800,
                "Barlow Semi Condensed/ExtraBold",
            ),
            (
                "OpenSans-CondensedLight",
                Some("Open Sans Condensed Light"),
                300,
                "Open Sans/Condensed Light",
            ),
            (
                "Arial-BoldItalicMT",
                Some("Arial"),
                700,
                "Arial/Bold Italic",
            ),
            ("ArialMT", Some("Arial"), 400, "Arial/Regular"),
            (
                "DMSans-Medium",
                Some("DM Sans Medium"),
                500,
                "DM Sans/Medium",
            ),
            (
                "FuturaBT-Bold",
                Some("Futura Md BT"),
                700,
                "Futura Md BT/Bold",
            ),
            (
                "HungryPizzaBold",
                Some("Hungry Pizza"),
                700,
                "Hungry Pizza/Bold",
            ),
            ("SegoeUI", Some("Segoe UI"), 400, "Segoe UI/Regular"),
            ("Baskerville", Some("Baskerville"), 700, "Baskerville/Bold"),
        ] {
            assert_eq!(of(ps, family, Some(weight)), want, "{ps}");
        }
    }

    #[test]
    fn a_font_without_a_descriptor_is_spelled_from_its_postscript_name() {
        for (ps, want) in [
            ("TimesNewRomanPS-BoldMT", "Times New Roman/Bold"),
            ("TimesNewRomanPSMT", "Times New Roman/Regular"),
            ("GillSansMT", "Gill Sans MT/Regular"),
            ("DMSans-Medium", "DM Sans/Medium"),
            ("HelveticaNeueLTStd-Lt", "Helvetica Neue LT Std/Light"),
            ("Arial,Bold", "Arial/Bold"),
            ("SpaceGrotesk-Light_Bold", "Space Grotesk/Bold"),
            ("Inter-Regular_opsz200000_wght", "Inter/Regular"),
            ("TheSeasons-Reg", "The Seasons/Regular"),
        ] {
            assert_eq!(of(ps, None, None), want, "{ps}");
        }
    }
}

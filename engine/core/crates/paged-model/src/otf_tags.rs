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

//! The OpenType tag view of a run's features (engine ADR 134, amendment
//! 2026-12-21). `characterOtfFeatures` is a space-separated list of
//! OpenType feature tags; it reads and writes the discrete model the
//! shaper and IDML use — [`OtfFeatures`] and the run's standard ligatures
//! (`CharacterRun::ligatures_on`) — and keeps no state of its own except
//! the tags that model cannot hold (`CharacterRun::otf_features`), kept
//! so a round trip reads the same.
//!
//! A value is one of three things ([`TagValue`]):
//!
//! * bare tags (`"frac ordn"`) — the whole set: every feature the model
//!   holds is on exactly when its tag is listed, the way a read reports it;
//! * signed tags (`"+frac -liga"`) — an edit: the named features go on or
//!   off and every other stays as it is (a bare tag beside a signed one
//!   counts as `+`);
//! * nothing (`""`) — the run's own OpenType settings go, ligatures
//!   included, and it takes its styles' again.
//!
//! A feature is written only where a read would otherwise differ (see
//! [`apply`]).

use crate::OtfFeatures;

/// The fields the tag view reads and writes at one level of the cascade:
/// what a run sets itself, or what its styles give it.
#[derive(Debug, Default, Clone, PartialEq)]
pub struct OtfSettings {
    /// Standard ligatures (`liga`, `Ligatures`). `None` inherits; on at
    /// the bottom of the cascade.
    pub ligatures: Option<bool>,
    /// The discrete `OTF*` toggles.
    pub otf: OtfFeatures,
}

/// The on/off features, by tag, with their value at the bottom of the
/// cascade (the shaper's, `paged_renderer::pipeline::shaping_features_from`).
/// The order is the order a read lists them in.
const FLAGS: [(&str, bool); 11] = [
    ("liga", true),
    ("calt", true),
    ("dlig", false),
    ("frac", false),
    ("ordn", false),
    ("swsh", false),
    ("salt", false),
    ("titl", false),
    ("hist", false),
    ("zero", false),
    ("palt", false),
];

/// The fields of [`FLAGS`], in its order.
fn flag_slots(s: &mut OtfSettings) -> [&mut Option<bool>; 11] {
    let o = &mut s.otf;
    [
        &mut s.ligatures,
        &mut o.contextual_alternates,
        &mut o.discretionary_ligatures,
        &mut o.fraction,
        &mut o.ordinal,
        &mut o.swash,
        &mut o.stylistic_alternate,
        &mut o.titling,
        &mut o.historical,
        &mut o.slashed_zero,
        &mut o.proportional_metrics,
    ]
}

fn flag_values(s: &OtfSettings) -> [Option<bool>; 11] {
    flag_slots(&mut s.clone()).map(|v| *v)
}

/// The figure styles the model holds (`OtfFeatures::figure_style`), by
/// their figure tag (`lnum`/`onum`) and width tag (`pnum`/`tnum`). The
/// last four are IDML's `OTFFigureStyle` values; the first four set one
/// axis only, and an IDML export writes their nearest IDML value.
pub const FIGURE_STYLES: [(&str, Option<&str>, Option<&str>); 8] = [
    ("Lining", Some("lnum"), None),
    ("OldStyle", Some("onum"), None),
    ("Tabular", None, Some("tnum")),
    ("Proportional", None, Some("pnum")),
    ("TabularLining", Some("lnum"), Some("tnum")),
    ("ProportionalLining", Some("lnum"), Some("pnum")),
    ("TabularOldstyle", Some("onum"), Some("tnum")),
    ("ProportionalOldstyle", Some("onum"), Some("pnum")),
];

/// A figure style's (figure, width) tags. `Default`, absent and unknown
/// values force neither; the other spellings the shaper reads
/// (`paged_text::FigureStyle::from_idml`) read the same here.
pub fn figure_axes(style: Option<&str>) -> (Option<&'static str>, Option<&'static str>) {
    let name = match style {
        Some("Oldstyle") => "OldStyle",
        Some("TabularOldStyle") => "TabularOldstyle",
        Some("ProportionalOldStyle") => "ProportionalOldstyle",
        Some(s) => s,
        None => return (None, None),
    };
    FIGURE_STYLES
        .iter()
        .find(|(n, _, _)| *n == name)
        .map_or((None, None), |(_, f, w)| (*f, *w))
}

/// The model's name for a pair of figure tags (`Default` for neither).
fn figure_style_name(axes: (Option<&str>, Option<&str>)) -> &'static str {
    FIGURE_STYLES
        .iter()
        .find(|(_, f, w)| (*f, *w) == axes)
        .map_or("Default", |(n, _, _)| n)
}

const FIGURE_TAGS: [&str; 2] = ["lnum", "onum"];
const WIDTH_TAGS: [&str; 2] = ["pnum", "tnum"];

/// `ss01`..`ss20` → its bit in `OtfFeatures::stylistic_sets`.
fn stylistic_set_bit(tag: &str) -> Option<u32> {
    let n: u32 = tag.strip_prefix("ss")?.parse().ok()?;
    (tag.len() == 4 && (1..=20).contains(&n)).then(|| 1 << (n - 1))
}

fn sets_mask(v: Option<i32>) -> u32 {
    v.unwrap_or(0).max(0) as u32
}

/// Whether the model holds `tag` (else it is kept as written).
fn is_known(tag: &str) -> bool {
    FLAGS.iter().any(|(t, _)| *t == tag)
        || FIGURE_TAGS.contains(&tag)
        || WIDTH_TAGS.contains(&tag)
        || stylistic_set_bit(tag).is_some()
}

/// The tags `s` turns on, a field it leaves unset taking its value at the
/// bottom of the cascade, then `kept` (the tags the model cannot hold).
pub fn tags(s: &OtfSettings, kept: Option<&str>) -> String {
    let mut out: Vec<&str> = FLAGS
        .iter()
        .zip(flag_values(s))
        .filter(|((_, default), v)| v.unwrap_or(*default))
        .map(|((tag, _), _)| *tag)
        .collect();
    let (figure, width) = figure_axes(s.otf.figure_style.as_deref());
    out.extend(figure);
    out.extend(width);
    let sets = sets_mask(s.otf.stylistic_sets);
    let set_tags: Vec<String> = (1..=20u32)
        .filter(|n| sets & (1 << (n - 1)) != 0)
        .map(|n| format!("ss{n:02}"))
        .collect();
    out.extend(set_tags.iter().map(String::as_str));
    out.extend(kept.unwrap_or_default().split_whitespace());
    out.join(" ")
}

/// A `characterOtfFeatures` value, read.
#[derive(Debug, Clone, PartialEq)]
pub enum TagValue {
    /// `""`: the run's own settings go; it inherits.
    Clear,
    /// Bare tags: the whole set.
    Set(Vec<String>),
    /// Signed tags: each `(tag, on)`, in order.
    Edit(Vec<(String, bool)>),
}

/// Read a value. Refused: a sign with no tag, and two figure tags (or two
/// width tags) turned on at once — the model holds one of each.
pub fn parse(value: &str) -> Result<TagValue, String> {
    let mut edits: Vec<(String, bool)> = Vec::new();
    let mut signed = false;
    for token in value.split_whitespace() {
        let (tag, on) = match token.as_bytes()[0] {
            b'+' => (&token[1..], true),
            b'-' => (&token[1..], false),
            _ => (token, true),
        };
        if tag.is_empty() {
            return Err(format!("{token:?} names no OpenType tag"));
        }
        signed |= tag.len() != token.len();
        edits.push((tag.to_string(), on));
    }
    for axis in [FIGURE_TAGS, WIDTH_TAGS] {
        let on: Vec<&str> = axis
            .into_iter()
            .filter(|t| edits.iter().any(|(e, on)| *on && e == t))
            .collect();
        if on.len() > 1 {
            return Err(format!(
                "{} and {} cannot both be on: a run has one figure style",
                on[0], on[1]
            ));
        }
    }
    Ok(match (edits.is_empty(), signed) {
        (true, _) => TagValue::Clear,
        (false, false) => TagValue::Set(edits.into_iter().map(|(t, _)| t).collect()),
        (false, true) => TagValue::Edit(edits),
    })
}

/// Settle one field: leave it when both reads already answer `wanted` —
/// the run's own value over the cascade's bottom (`default`, what the
/// snapshot shows) and over its styles (`inherited`, what the text is set
/// with); clear it when the styles and the bottom both give `wanted`;
/// else set it. Returns whether it changed.
fn settle<T: Clone + PartialEq>(own: &mut Option<T>, inherited: T, default: T, wanted: T) -> bool {
    let effective = own.clone().unwrap_or_else(|| inherited.clone());
    let shown = own.clone().unwrap_or_else(|| default.clone());
    if effective == wanted && shown == wanted {
        return false;
    }
    *own = (inherited != wanted || default != wanted).then_some(wanted);
    true
}

/// Write `value` onto a run's own settings (`own`) and kept tags (`kept`),
/// given what its styles give it (`inherited`; `OtfSettings::default()`
/// when the run has none, or none is at hand).
///
/// Every feature the value decides (a set decides them all, an edit the
/// ones it names) is [`settle`]d: a run's own field is written only where
/// a read would otherwise differ, and cleared where its styles and the
/// bottom both give the wanted value. So a chip that turns off a feature
/// a style turns on writes an explicit off and turning it on again an
/// explicit on (the run's own reading does not see the style); on a plain
/// run, on then off leaves it as it was; and a set of what an effective
/// read reported changes no rendering. An edit of the figure style or the
/// stylistic sets starts from the text's effective value.
pub fn apply(
    value: &TagValue,
    own: &mut OtfSettings,
    kept: &mut Option<String>,
    inherited: &OtfSettings,
) {
    let edits: Vec<(&str, bool)> = match value {
        TagValue::Clear => {
            *own = OtfSettings::default();
            *kept = None;
            return;
        }
        TagValue::Set(tags) => tags.iter().map(|t| (t.as_str(), true)).collect(),
        TagValue::Edit(edits) => edits.iter().map(|(t, on)| (t.as_str(), *on)).collect(),
    };
    let whole = matches!(value, TagValue::Set(_));
    let named = |tag: &str| {
        edits
            .iter()
            .rev()
            .find(|(t, _)| *t == tag)
            .map(|(_, on)| *on)
    };

    // On/off features.
    let inherited_flags = flag_values(inherited);
    for (((tag, default), slot), inh) in FLAGS.iter().zip(flag_slots(own)).zip(inherited_flags) {
        let wanted = match named(tag) {
            Some(on) => on,
            None if whole => false,
            None => continue,
        };
        settle(slot, inh.unwrap_or(*default), *default, wanted);
    }

    // Figure style: two axes, each one tag or none.
    let own_axes = own
        .otf
        .figure_style
        .as_deref()
        .map(|s| figure_axes(Some(s)));
    let inherited_axes = figure_axes(inherited.otf.figure_style.as_deref());
    let start = if whole {
        (None, None)
    } else {
        own_axes.unwrap_or(inherited_axes)
    };
    let axis = |tags: [&'static str; 2], current: Option<&'static str>| {
        tags.into_iter().fold(current, |cur, t| match named(t) {
            Some(true) => Some(t),
            Some(false) if cur == Some(t) => None,
            _ => cur,
        })
    };
    let wanted_axes = (axis(FIGURE_TAGS, start.0), axis(WIDTH_TAGS, start.1));
    let mut figure = own_axes;
    if settle(&mut figure, inherited_axes, (None, None), wanted_axes) {
        own.otf.figure_style = figure.map(|a| figure_style_name(a).to_string());
    }

    // Stylistic sets: one bit each.
    let inherited_sets = sets_mask(inherited.otf.stylistic_sets);
    let start = if whole {
        0
    } else {
        own.otf
            .stylistic_sets
            .map_or(inherited_sets, |v| sets_mask(Some(v)))
    };
    let wanted_sets = edits
        .iter()
        .fold(start, |m, (t, on)| match stylistic_set_bit(t) {
            Some(bit) if *on => m | bit,
            Some(bit) => m & !bit,
            None => m,
        });
    let mut sets = own.otf.stylistic_sets.map(|v| sets_mask(Some(v)));
    if settle(&mut sets, inherited_sets, 0, wanted_sets) {
        own.otf.stylistic_sets = sets.map(|m| m as i32);
    }

    // The tags the model cannot hold, as written.
    let mut unknown: Vec<String> = if whole {
        Vec::new()
    } else {
        kept.as_deref()
            .unwrap_or_default()
            .split_whitespace()
            .map(str::to_string)
            .collect()
    };
    for (tag, on) in edits.iter().filter(|(t, _)| !is_known(t)) {
        unknown.retain(|t| t != tag);
        if *on {
            unknown.push(tag.to_string());
        }
    }
    *kept = (!unknown.is_empty()).then(|| unknown.join(" "));
}

#[cfg(test)]
mod tests {
    use super::*;

    fn set(value: &str, own: &mut OtfSettings, kept: &mut Option<String>, inherited: &OtfSettings) {
        apply(&parse(value).unwrap(), own, kept, inherited);
    }

    #[test]
    fn a_plain_run_reads_its_default_features() {
        assert_eq!(tags(&OtfSettings::default(), None), "liga calt");
    }

    #[test]
    fn a_set_maps_every_tag_the_model_holds() {
        let (mut own, mut kept) = (OtfSettings::default(), None);
        set(
            "frac ordn onum tnum ss01 ss03 dlig swsh zero titl salt hist palt kern",
            &mut own,
            &mut kept,
            &OtfSettings::default(),
        );
        let o = &own.otf;
        assert_eq!(o.fraction, Some(true));
        assert_eq!(o.ordinal, Some(true));
        assert_eq!(o.figure_style.as_deref(), Some("TabularOldstyle"));
        assert_eq!(o.stylistic_sets, Some(0b101));
        assert_eq!(o.discretionary_ligatures, Some(true));
        assert_eq!(o.swash, Some(true));
        assert_eq!(o.slashed_zero, Some(true));
        assert_eq!(o.titling, Some(true));
        assert_eq!(o.stylistic_alternate, Some(true));
        assert_eq!(o.historical, Some(true));
        assert_eq!(o.proportional_metrics, Some(true));
        // Absent from the set: the two features on by default go off.
        assert_eq!(own.ligatures, Some(false));
        assert_eq!(o.contextual_alternates, Some(false));
        // `kern` is not the model's (KerningMethod is): kept as written.
        assert_eq!(kept.as_deref(), Some("kern"));
        assert_eq!(
            tags(&own, kept.as_deref()),
            "dlig frac ordn swsh salt titl hist zero palt onum tnum ss01 ss03 kern"
        );
    }

    #[test]
    fn an_edit_touches_only_what_it_names() {
        let (mut own, mut kept) = (OtfSettings::default(), Some("cv01".to_string()));
        set("+frac", &mut own, &mut kept, &OtfSettings::default());
        assert_eq!(tags(&own, kept.as_deref()), "liga calt frac cv01");
        set("-frac", &mut own, &mut kept, &OtfSettings::default());
        // Back to the untouched run: the field inherits again.
        assert_eq!(own, OtfSettings::default());
        set(
            "-liga +ss02 -cv01",
            &mut own,
            &mut kept,
            &OtfSettings::default(),
        );
        assert_eq!(own.ligatures, Some(false));
        assert_eq!(own.otf.stylistic_sets, Some(0b10));
        assert_eq!(kept, None);
        set("+liga", &mut own, &mut kept, &OtfSettings::default());
        assert_eq!(own.ligatures, None);
    }

    #[test]
    fn a_feature_a_style_turns_on_toggles_off_and_back() {
        let style = OtfSettings {
            otf: OtfFeatures {
                fraction: Some(true),
                ..OtfFeatures::default()
            },
            ..OtfSettings::default()
        };
        let (mut own, mut kept) = (OtfSettings::default(), None);
        set("-frac", &mut own, &mut kept, &style);
        assert_eq!(own.otf.fraction, Some(false));
        set("+frac", &mut own, &mut kept, &style);
        // On in the text and in the run's own reading.
        assert_eq!(own.otf.fraction, Some(true));
        // A set of what the effective read reports changes nothing.
        let before = own.clone();
        set("liga calt frac", &mut own, &mut kept, &style);
        assert_eq!(own, before);
    }

    #[test]
    fn an_edit_of_the_figures_starts_from_the_effective_style() {
        let style = OtfSettings {
            otf: OtfFeatures {
                figure_style: Some("TabularLining".into()),
                ..OtfFeatures::default()
            },
            ..OtfSettings::default()
        };
        let (mut own, mut kept) = (OtfSettings::default(), None);
        set("+onum", &mut own, &mut kept, &style);
        assert_eq!(own.otf.figure_style.as_deref(), Some("TabularOldstyle"));
        set("-onum", &mut own, &mut kept, &style);
        assert_eq!(own.otf.figure_style.as_deref(), Some("Tabular"));
        // The style's figures again, spelled on the run so its own
        // reading (which does not see the style) shows them too.
        set("+lnum", &mut own, &mut kept, &style);
        assert_eq!(own.otf.figure_style.as_deref(), Some("TabularLining"));
        set("-lnum -tnum", &mut own, &mut kept, &style);
        assert_eq!(own.otf.figure_style.as_deref(), Some("Default"));
    }

    #[test]
    fn nothing_clears_the_runs_own_settings() {
        let (mut own, mut kept) = (OtfSettings::default(), None);
        set("frac x123", &mut own, &mut kept, &OtfSettings::default());
        set("", &mut own, &mut kept, &OtfSettings::default());
        assert_eq!(own, OtfSettings::default());
        assert_eq!(kept, None);
    }

    #[test]
    fn contradictions_and_bare_signs_are_refused() {
        assert!(parse("lnum onum").is_err());
        assert!(parse("+pnum +tnum").is_err());
        assert!(parse("frac -").is_err());
        assert_eq!(
            parse("+onum -lnum").unwrap(),
            TagValue::Edit(vec![("onum".into(), true), ("lnum".into(), false),])
        );
    }

    #[test]
    fn every_figure_style_reads_back_as_written() {
        for (name, figure, width) in FIGURE_STYLES {
            assert_eq!(figure_axes(Some(name)), (figure, width));
            assert_eq!(figure_style_name((figure, width)), name);
        }
        assert_eq!(
            figure_axes(Some("ProportionalOldStyle")),
            (Some("onum"), Some("pnum"))
        );
        assert_eq!(figure_axes(Some("Default")), (None, None));
    }
}

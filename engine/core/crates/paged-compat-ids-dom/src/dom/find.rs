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

//! InDesign's find and change (engine ADR 1349) onto paged's `find` and
//! `findChange` in `pattern` mode (engine ADR 1346).
//!
//! The preferences (`app.findGrepPreferences`, `changeGrepPreferences`,
//! `findTextPreferences`, `changeTextPreferences`, `findChangeGrepOptions`,
//! `findChangeTextOptions`) are kept for the session like every
//! application preference; `NothingEnum.NOTHING` resets one. A find runs
//! paged's on its receiver's scope (every document, a document, a story,
//! the text a frame shows, a text): GREP through the dialect's translation
//! (`grep.rs`), a text search through InDesign's metacharacters translated
//! here; the style criteria are paged's own filters, any other criterion
//! keeps the hits whose rows read as it says. A change is paged's
//! `findChange` (one undo step, the run's), the style changes its
//! `replaceParagraphStyle` and `replaceCharacterStyle`, any other change
//! formatting written to the changed text's rows.

use std::collections::BTreeMap;

use boa_engine::object::builtins::JsArray;
use boa_engine::{Context, JsArgs, JsResult, JsValue};
use serde_json::{json, Value};

use super::text::{self, StoryText};
use super::{
    class_index, enum_object, own_object, received, unsupported, with_state, DomRef, Stored, Target,
};
use crate::description::{ClassDef, MemberDef};
use crate::error::throw;
use crate::generated::CLASSES;
use crate::model;

/// The members of a preference that are no criterion (the text itself).
const NOT_FORMATTING: &[&str] = &["findWhat", "changeTo", "isValid", "toSpecifier", "parent"];

/// `app.findGrepPreferences` and the others: the adapter's object.
pub(crate) fn preferences(ctx: &mut Context, member: &MemberDef) -> JsResult<JsValue> {
    own_object(ctx, preference_class(member))
}

/// The class of a preference member's object (`FindGrepPreference`).
fn preference_class(member: &MemberDef) -> &'static str {
    member.ty.split('|').next().unwrap_or(member.ty)
}

/// `app.findGrepPreferences = NothingEnum.NOTHING`: every preference back
/// to its default; an object: each of its properties written.
pub(crate) fn set_preferences(
    ctx: &mut Context,
    class: &ClassDef,
    member: &MemberDef,
    value: &JsValue,
) -> JsResult<()> {
    if super::enum_arg(value, "NothingEnum").is_some() {
        let prefix = format!("{}.", preference_class(member));
        with_state(ctx, |s| {
            s.session.prefs.retain(|k, _| !k.starts_with(&prefix))
        });
        return Ok(());
    }
    if let Some(src) = value
        .as_object()
        .filter(|o| super::dom_ref_of(value, ctx).is_none() && !o.is_array())
    {
        let target = own_object(ctx, preference_class(member))?;
        let target = target.as_object().expect("an object");
        for k in src.own_property_keys(ctx)? {
            let name = JsValue::from(k.clone()).to_string(ctx)?;
            let v = src.get(k, ctx)?;
            target.set(name, v, true, ctx)?;
        }
        return Ok(());
    }
    let received = received(ctx, value)?;
    Err(throw(
        ctx,
        "invalidValue",
        class.name,
        member.name,
        &format!("NothingEnum enumerator or Object, but received {received}."),
    ))
}

/// A preference set and not NothingEnum: its kept value.
fn kept(ctx: &mut Context, class: &str, member: &str) -> Option<Stored> {
    let key = format!("{class}.{member}");
    let stored = with_state(ctx, |s| s.session.prefs.get(&key).cloned())?;
    match &stored {
        Stored::Enum { e, .. } if crate::generated::ENUMS[*e].name == "NothingEnum" => None,
        Stored::Json(Value::Null) => None,
        // An empty name (a style, a font, a swatch) is no criterion.
        Stored::Json(Value::String(s)) if s.is_empty() && member != "changeTo" => None,
        _ => Some(stored),
    }
}

fn kept_text(ctx: &mut Context, class: &str, member: &str) -> String {
    match kept(ctx, class, member) {
        Some(Stored::Json(Value::String(s))) => s,
        _ => String::new(),
    }
}

fn kept_bool(ctx: &mut Context, class: &str, member: &str, default: bool) -> bool {
    match kept(ctx, class, member) {
        Some(Stored::Json(Value::Bool(b))) => b,
        _ => default,
    }
}

/// The formatting a preference object names: each set member but the text.
fn formatting(ctx: &mut Context, class: &str) -> Vec<(&'static str, Stored)> {
    let c = class_index(class);
    let mut out = Vec::new();
    for m in CLASSES[c].members {
        if NOT_FORMATTING.contains(&m.name) {
            continue;
        }
        if let Some(v) = kept(ctx, class, m.name) {
            out.push((m.name, v));
        }
    }
    out
}

/// InDesign's text-search metacharacters and their ECMAScript source
/// (`^p` a paragraph's end, `^n` a forced line break, `^9` a digit, …).
const TEXT_META: &[(char, &str)] = &[
    ('p', "\\n"),
    ('b', "\\n"),
    ('n', "\\u2028"),
    ('t', "\\t"),
    ('9', "\\p{Nd}"),
    ('$', "\\p{L}"),
    ('?', "[^\\n]"),
    ('w', "[^\\S\\n\\u2028]"),
    ('^', "\\^"),
    ('#', "[\\uE018-\\uE01A]"),
    ('N', "\\uE018"),
    ('X', "\\uE019"),
    ('V', "\\uE01A"),
    ('x', "\\uE01B"),
    ('F', "\\uE01C"),
    ('8', "\\u2022"),
    ('2', "\\u00A9"),
    ('e', "\\u2026"),
    ('7', "\\u00B6"),
    ('r', "\\u00AE"),
    ('6', "\\u00A7"),
    ('d', "\\u2122"),
    ('_', "\\u2014"),
    ('=', "\\u2013"),
    ('-', "\\u00AD"),
    ('~', "\\u2011"),
    ('m', "\\u2003"),
    ('>', "\\u2002"),
    ('3', "\\u2004"),
    ('4', "\\u2005"),
    ('%', "\\u2006"),
    ('f', "\\u2001"),
    ('|', "\\u200A"),
    ('s', "\\u00A0"),
    ('S', "\\u202F"),
    ('<', "\\u2009"),
    ('/', "\\u2007"),
    ('.', "\\u2008"),
    ('"', "\""),
    ('{', "\\u201C"),
    ('}', "\\u201D"),
    ('\'', "'"),
    ('[', "\\u2018"),
    (']', "\\u2019"),
    ('j', "\\u200B"),
    ('k', "\\u200C"),
];

/// The characters a change's text writes for InDesign's metacharacters.
fn meta_char(c: char) -> Option<&'static str> {
    Some(match c {
        'p' | 'b' => "\n",
        'n' => "\u{2028}",
        't' => "\t",
        '^' => "^",
        'N' => "\u{E018}",
        'X' => "\u{E019}",
        'V' => "\u{E01A}",
        'x' => "\u{E01B}",
        '8' => "\u{2022}",
        '2' => "\u{00A9}",
        'e' => "\u{2026}",
        '7' => "\u{00B6}",
        'r' => "\u{00AE}",
        '6' => "\u{00A7}",
        'd' => "\u{2122}",
        '_' => "\u{2014}",
        '=' => "\u{2013}",
        '-' => "\u{00AD}",
        '~' => "\u{2011}",
        'm' => "\u{2003}",
        '>' => "\u{2002}",
        '3' => "\u{2004}",
        '4' => "\u{2005}",
        '%' => "\u{2006}",
        'f' => "\u{2001}",
        '|' => "\u{200A}",
        's' => "\u{00A0}",
        'S' => "\u{202F}",
        '<' => "\u{2009}",
        '/' => "\u{2007}",
        '.' => "\u{2008}",
        '"' => "\"",
        '{' => "\u{201C}",
        '}' => "\u{201D}",
        '\'' => "'",
        '[' => "\u{2018}",
        ']' => "\u{2019}",
        'j' => "\u{200B}",
        'k' => "\u{200C}",
        _ => return None,
    })
}

/// A text search's `findWhat` as ECMAScript source: InDesign's
/// metacharacters translated, a straight quote any quote of its kind,
/// everything else literal. `None` for an unknown metacharacter.
pub(crate) fn text_pattern(find: &str) -> Option<String> {
    let mut out = String::new();
    let mut chars = find.chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            '^' => {
                let n = chars.next()?;
                out.push_str(TEXT_META.iter().find(|(m, _)| *m == n)?.1);
            }
            '"' => out.push_str("[\"\\u201C\\u201D]"),
            '\'' => out.push_str("['\\u2018\\u2019]"),
            '\r' => out.push_str("\\n"),
            '\n' => out.push_str("\\u2028"),
            c if "\\^$.|?*+()[]{}/".contains(c) => {
                out.push('\\');
                out.push(c);
            }
            c => out.push(c),
        }
    }
    Some(out)
}

/// A text change's `changeTo` as paged's pattern replacement: the
/// metacharacters as their characters, `$` literal.
pub(crate) fn text_replacement(change: &str) -> String {
    let mut out = String::new();
    let mut chars = change.chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            '^' => match chars.peek().and_then(|n| meta_char(*n)) {
                Some(s) => {
                    chars.next();
                    out.push_str(s);
                }
                None => out.push('^'),
            },
            '$' => out.push_str("$$"),
            '\r' => out.push('\n'),
            '\n' => out.push('\u{2028}'),
            c => out.push(c),
        }
    }
    out
}

/// What a find searches: a document's stories, or a story's text (a range
/// of it for a frame or a text).
struct Scope {
    doc: u32,
    text: Option<(StoryText, Option<(u32, u32)>)>,
}

/// The scopes of the object a find was called on.
fn scopes(ctx: &mut Context, r: &DomRef, member: &str) -> JsResult<Vec<Scope>> {
    Ok(match &r.target {
        Target::Own => model::documents(ctx)?
            .into_iter()
            .map(|doc| Scope { doc, text: None })
            .collect(),
        Target::Doc { doc, address } if address == "doc" => vec![Scope {
            doc: *doc,
            text: None,
        }],
        Target::Doc { address, .. } if address.starts_with("story:") => {
            match text::range_of(ctx, r, member)? {
                Some((st, ..)) => vec![Scope {
                    doc: st.doc,
                    text: Some((st, None)),
                }],
                None => Vec::new(),
            }
        }
        _ => match text::range_of(ctx, r, member)? {
            Some((st, a, b)) => vec![Scope {
                doc: st.doc,
                text: Some((st, Some((a, b)))),
            }],
            None => Vec::new(),
        },
    })
}

/// A style criterion or change as paged's find takes it: the style's id
/// (`ParagraphStyle/…`), by the object or its name.
fn style_id(ctx: &mut Context, doc: u32, family: &str, v: &Stored) -> JsResult<Option<String>> {
    let address = match v {
        Stored::Object(DomRef {
            target: Target::Doc { address, .. },
            ..
        }) => Some(address.clone()),
        Stored::Json(Value::String(name)) => {
            let class = if family == "paragraph" {
                "ParagraphStyle"
            } else {
                "CharacterStyle"
            };
            super::doc::named(ctx, doc, class, name)?
        }
        _ => None,
    };
    Ok(address.and_then(|a| {
        a.strip_prefix(&format!("style:{family}/"))
            .map(str::to_string)
    }))
}

/// Whether a text's row reads as a criterion says.
fn matches(ctx: &mut Context, read: &JsValue, want: &Stored) -> JsResult<bool> {
    Ok(match want {
        Stored::Json(Value::Number(n)) => read
            .as_number()
            .is_some_and(|r| (r - n.as_f64().unwrap_or(f64::NAN)).abs() < 1e-6),
        Stored::Json(Value::String(s)) => match read.as_object() {
            Some(o) => {
                o.get(boa_engine::js_string!("name"), ctx)?
                    .to_string(ctx)?
                    .to_std_string_escaped()
                    == *s
            }
            None => read.to_string(ctx)?.to_std_string_escaped() == *s,
        },
        Stored::Json(Value::Bool(b)) => read.as_boolean() == Some(*b),
        Stored::Enum { e, v } => {
            let obj = enum_object(ctx, *e, *v);
            read.as_object().is_some_and(|o| o == obj)
        }
        Stored::Object(r) => {
            let obj = super::dom_object(ctx, r.clone())?;
            read.as_object().is_some_and(|o| o == obj)
                || super::dom_ref_of(read, ctx).is_some_and(|x| x.target == r.target)
        }
        Stored::Json(_) => false,
    })
}

/// The kept value as a script would write it.
fn as_js(ctx: &mut Context, v: &Stored) -> JsResult<JsValue> {
    super::stored_value(ctx, v)
}

/// A hit or a change: a story and InDesign's range.
type Found = Vec<(StoryText, Vec<(u32, u32)>)>;

/// paged's hits of `source` in a scope, by story, as InDesign's ranges.
fn hits(ctx: &mut Context, scope: &Scope, source: &str, options: &Value) -> JsResult<Found> {
    let options = model::json(ctx, options);
    let raw = model::call_json(
        ctx,
        "find",
        &[JsValue::from(scope.doc), model::text(source), options],
    )?;
    let mut by_story: BTreeMap<String, Vec<(u32, u32)>> = BTreeMap::new();
    let mut order: Vec<String> = Vec::new();
    for h in raw.as_array().cloned().unwrap_or_default() {
        let Some(id) = h["storyId"].as_str() else {
            continue;
        };
        if !by_story.contains_key(id) {
            order.push(id.to_string());
        }
        let caret = (
            h["start"].as_u64().unwrap_or(0) as u32,
            h["end"].as_u64().unwrap_or(0) as u32,
        );
        by_story.entry(id.to_string()).or_default().push(caret);
    }
    let mut out = Vec::new();
    for id in order {
        let st = match &scope.text {
            Some((st, _)) if st.id == id => st.clone(),
            _ => StoryText::load(ctx, scope.doc, &id)?,
        };
        let ranges = by_story[&id]
            .iter()
            .map(|&(s, e)| (st.index_of_caret(s), st.index_of_caret(e)))
            .collect();
        out.push((st, ranges));
    }
    Ok(out)
}

/// Adjacent hits joined: what a formatting-only find answers (each run of
/// text with the formatting).
fn joined(ranges: Vec<(u32, u32)>) -> Vec<(u32, u32)> {
    let mut out: Vec<(u32, u32)> = Vec::new();
    for (a, b) in ranges {
        match out.last_mut() {
            Some(last) if last.1 == a => last.1 = b,
            _ => out.push((a, b)),
        }
    }
    out
}

/// The value a text's row reads, as a script reads it.
fn read_row(ctx: &mut Context, st: &StoryText, range: (u32, u32), name: &str) -> JsResult<JsValue> {
    let r = DomRef {
        class: class_index("Text"),
        specifier: String::new(),
        target: Target::Text {
            doc: st.doc,
            story: st.id.clone(),
            start: range.0,
            end: range.1,
        },
    };
    let obj = super::dom_object(ctx, r)?;
    obj.get(boa_engine::JsString::from(name), ctx)
}

/// Write a change formatting to a text.
fn write_row(
    ctx: &mut Context,
    st: &StoryText,
    range: (u32, u32),
    name: &str,
    value: &JsValue,
) -> JsResult<()> {
    let r = DomRef {
        class: class_index("Text"),
        specifier: String::new(),
        target: Target::Text {
            doc: st.doc,
            story: st.id.clone(),
            start: range.0,
            end: range.1,
        },
    };
    let obj = super::dom_object(ctx, r)?;
    obj.set(boa_engine::JsString::from(name), value.clone(), true, ctx)?;
    Ok(())
}

/// The options InDesign keeps that paged's find cannot honour, and their
/// defaults: a non-default one is recorded (counted) on every find.
const OPTIONS: &[(&str, bool)] = &[
    ("includeFootnotes", true),
    ("includeHiddenLayers", false),
    ("includeLockedLayersForFind", false),
    ("includeLockedStoriesForFind", false),
    ("includeMasterPages", false),
    ("kanaSensitive", true),
    ("widthSensitive", true),
];

/// `findGrep`, `changeGrep`, `findText`, `changeText` on an object.
pub(crate) fn call(
    ctx: &mut Context,
    r: &DomRef,
    class: &ClassDef,
    member: &'static MemberDef,
    resolver: &str,
    args: &[JsValue],
) -> JsResult<JsValue> {
    let grep = resolver.ends_with("grep");
    let change = resolver.starts_with("change");
    let (find_class, change_class, options_class) = if grep {
        (
            "FindGrepPreference",
            "ChangeGrepPreference",
            "FindChangeGrepOption",
        )
    } else {
        (
            "FindTextPreference",
            "ChangeTextPreference",
            "FindChangeTextOption",
        )
    };
    for (name, default) in OPTIONS {
        if kept_bool(ctx, options_class, name, *default) != *default {
            with_state(ctx, |s| {
                s.count(format!("{options_class}.{name}"), "find-option")
            });
        }
    }
    let find_what = kept_text(ctx, find_class, "findWhat");
    let criteria = formatting(ctx, find_class);
    // GREP is case-sensitive but for `(?i)`: its options have no case.
    let case_sensitive = grep || kept_bool(ctx, options_class, "caseSensitive", false);
    let whole_word = !grep && kept_bool(ctx, options_class, "wholeWord", false);
    let backwards = kept_bool(ctx, options_class, "searchBackwards", false);
    let (source, ignore_case) = if find_what.is_empty() {
        if criteria.is_empty() {
            // Nothing to find: InDesign's 33794 (a find) or 1 (a change).
            let code = if change { "error" } else { "noFindText" };
            return Err(throw(
                ctx,
                code,
                class.name,
                member.name,
                "Object contains no text for find/change.",
            ));
        }
        // Formatting alone: every character, then the runs it keeps.
        ("[\\s\\S]".to_string(), false)
    } else if grep {
        match super::grep::find(&find_what, case_sensitive) {
            Ok(g) => (g.source, g.ignore_case),
            Err(e) if e.unsupported => {
                return Err(unsupported(
                    ctx,
                    class.name,
                    member.name,
                    "grep-pattern",
                    &e.message,
                ))
            }
            // A pattern InDesign cannot read finds nothing (no error).
            Err(_) => return Ok(JsArray::new(ctx)?.into()),
        }
    } else {
        match text_pattern(&find_what) {
            Some(s) => (s, !case_sensitive),
            None => {
                return Err(throw(
                    ctx,
                    "invalidValue",
                    find_class,
                    "findWhat",
                    &format!("a text search, but received \"{find_what}\"."),
                ))
            }
        }
    };
    let mut out = Vec::new();
    for scope in scopes(ctx, r, member.name)? {
        let mut options =
            json!({ "mode": "pattern", "matchCase": !ignore_case, "wholeWord": whole_word });
        if let Some((st, range)) = &scope.text {
            options["storyId"] = json!(st.id);
            if let Some((a, b)) = range {
                options["range"] = json!([st.offset(*a), st.offset(*b)]);
            }
        }
        // The style criteria are paged's filters; the rest are read.
        let mut rest = Vec::new();
        for (name, want) in &criteria {
            let family = match *name {
                "appliedParagraphStyle" => "paragraph",
                "appliedCharacterStyle" => "character",
                _ => {
                    rest.push((*name, want.clone()));
                    continue;
                }
            };
            match style_id(ctx, scope.doc, family, want)? {
                Some(id) => {
                    options[if family == "paragraph" {
                        "paragraphStyle"
                    } else {
                        "characterStyle"
                    }] = json!(id);
                }
                // A style the document does not have: nothing matches.
                None => options["paragraphStyle"] = json!("\u{0}none"),
            }
        }
        let mut found = hits(ctx, &scope, &source, &options)?;
        let mut dropped = false;
        for (st, ranges) in &mut found {
            let mut keep = Vec::with_capacity(ranges.len());
            for &range in ranges.iter() {
                let mut ok = true;
                for (name, want) in &rest {
                    let read = read_row(ctx, st, range, name)?;
                    if !matches(ctx, &read, want)? {
                        ok = false;
                        break;
                    }
                }
                if ok {
                    keep.push(range);
                } else {
                    dropped = true;
                }
            }
            *ranges = if find_what.is_empty() {
                joined(keep)
            } else {
                keep
            };
        }
        if change {
            found = apply_change(
                ctx,
                &scope,
                change_class,
                (&source, &options),
                found,
                dropped || find_what.is_empty(),
                (grep, case_sensitive),
            )?;
        }
        for (st, ranges) in &found {
            let styles = text::style_ranges(ctx, st)?;
            for &range in ranges {
                out.push(text::found(ctx, st, &styles, range)?);
            }
        }
    }
    if backwards || args.get_or_undefined(0).as_boolean() == Some(true) {
        out.reverse();
    }
    Ok(JsArray::from_iter(out, ctx).into())
}

/// A change of the found text: the text replaced by paged's `findChange`
/// (every hit at once, or each kept hit on its own when a criterion paged
/// does not filter dropped some), the change formatting applied; answers
/// the changed text.
fn apply_change(
    ctx: &mut Context,
    scope: &Scope,
    change_class: &str,
    (source, options): (&str, &Value),
    found: Found,
    each: bool,
    (grep, case_sensitive): (bool, bool),
) -> JsResult<Found> {
    let change_to = kept_text(ctx, change_class, "changeTo");
    let formats = formatting(ctx, change_class);
    // An empty change with no formatting deletes what was found; with
    // formatting it only formats.
    let replaces = !change_to.is_empty() || formats.is_empty();
    let replacement = if grep {
        // A case change (`\u`, `\U`, `\l`, `\L`) or a break paged has no
        // character for cannot be put in by paged's replacement.
        match super::grep::change(&change_to) {
            Ok(r) => r,
            Err(e) if e.unsupported => {
                return Err(unsupported(
                    ctx,
                    change_class,
                    "changeTo",
                    "grep-change",
                    &e.message,
                ))
            }
            Err(e) => {
                return Err(throw(
                    ctx,
                    "invalidValue",
                    change_class,
                    "changeTo",
                    &e.message,
                ))
            }
        }
    } else {
        text_replacement(&change_to)
    };
    let mut options = options.clone();
    let mut rest = Vec::new();
    for (name, v) in &formats {
        let (family, key) = match *name {
            "appliedParagraphStyle" => ("paragraph", "replaceParagraphStyle"),
            "appliedCharacterStyle" => ("character", "replaceCharacterStyle"),
            _ => {
                rest.push((*name, v.clone()));
                continue;
            }
        };
        if replaces {
            if let Some(id) = style_id(ctx, scope.doc, family, v)? {
                options[key] = json!(id);
            }
        } else {
            rest.push((*name, v.clone()));
        }
    }
    // A text change without case keeps a found capital (below): each hit
    // is changed on its own when one needs it.
    let lower = replacement.chars().next().is_some_and(|c| c.is_lowercase());
    let caps = !grep
        && !case_sensitive
        && lower
        && found.iter().any(|(st, ranges)| {
            ranges
                .iter()
                .any(|&(a, _)| st.chars.get(a as usize).is_some_and(|c| c.is_uppercase()))
        });
    let each = each || caps;
    // The text each change left (what the change formatting is written
    // to), and what InDesign answers for it.
    let mut changed: Found = Vec::new();
    let mut answered: Found = Vec::new();
    for (st, ranges) in found {
        if ranges.is_empty() {
            continue;
        }
        if !replaces {
            answered.push((
                st.clone(),
                answer(grep, &ranges, &vec![0; ranges.len()], &ranges),
            ));
            changed.push((st, ranges));
            continue;
        }
        let mut addresses = Vec::new();
        if each {
            // Back to front, so the earlier hits stay where they are.
            for &(a, b) in ranges.iter().rev() {
                let mut one = options.clone();
                one["storyId"] = json!(st.id);
                one["range"] = json!([st.offset(a), st.offset(b)]);
                one["limit"] = json!(1);
                // A text change without case follows the found text's: a
                // capital first letter stays one (InDesign 20.0.1).
                let mut with = replacement.clone();
                let first_upper = st.chars.get(a as usize).is_some_and(|c| c.is_uppercase());
                if !grep && !case_sensitive && first_upper {
                    let mut c = with.chars();
                    if let Some(f) = c.next() {
                        with = f.to_uppercase().collect::<String>() + c.as_str();
                    }
                }
                let v = change_call(ctx, scope.doc, source, &with, &one)?;
                addresses.splice(0..0, model::strings(&v));
            }
        } else {
            let mut all = options.clone();
            all["storyId"] = json!(st.id);
            let v = change_call(ctx, scope.doc, source, &replacement, &all)?;
            addresses = model::strings(&v);
        }
        let now = StoryText::load(ctx, scope.doc, &st.id)?;
        // A replacement that ends with a paragraph break ends after the
        // mark it put in, which paged's range (characters, no marks) does
        // not count.
        let mark = u32::from(replacement.ends_with('\n'));
        let mut made: Vec<(u32, u32)> = addresses
            .iter()
            .filter_map(|a| text::parse_range(a))
            .map(|(_, s, e, p)| now.span(s, e, p, false))
            .map(|(a, b)| (a, b + mark))
            .collect();
        let lengths: Vec<u32> = made.iter().map(|(a, b)| b - a).collect();
        if each && made.len() == ranges.len() {
            // Changed back to front, each answered where it was made: moved
            // by what the changes before it added or took.
            let mut moved: i64 = 0;
            for (m, (&(a, b), &n)) in made.iter_mut().zip(ranges.iter().zip(&lengths)) {
                let start = (i64::from(a) + moved).max(0) as u32;
                *m = (start, start + n);
                moved += i64::from(n) - i64::from(b - a);
            }
        }
        answered.push((now.clone(), answer(grep, &ranges, &lengths, &made)));
        changed.push((now, made));
    }
    for (name, v) in &rest {
        let value = as_js(ctx, v)?;
        for (st, ranges) in &changed {
            for &range in ranges {
                if range.0 < range.1 {
                    write_row(ctx, st, range, name, &value)?;
                }
            }
        }
    }
    Ok(answered)
}

/// The changed texts InDesign answers. A text change answers each where it
/// is now. A GREP change answers stale texts (observed, InDesign 20.0.1):
/// each at its hit's start less what the hits before it lost to a
/// replacement shorter than the last, as long as the last replacement
/// (`cat cat` → `dog!`: `dog!` at 0 and ` dog` at 4).
fn answer(
    grep: bool,
    hits: &[(u32, u32)],
    lengths: &[u32],
    made: &[(u32, u32)],
) -> Vec<(u32, u32)> {
    if !grep {
        return made.to_vec();
    }
    let last = lengths.last().copied().unwrap_or(0);
    let mut lost = 0u32;
    let mut out = Vec::with_capacity(hits.len());
    for &(a, b) in hits {
        let start = a.saturating_sub(lost);
        out.push((start, start + last));
        lost += (b - a).saturating_sub(last);
    }
    out
}

/// paged's `findChange` through the door: the replaced text's ranges.
fn change_call(
    ctx: &mut Context,
    doc: u32,
    source: &str,
    replacement: &str,
    options: &Value,
) -> JsResult<Value> {
    let options = model::json(ctx, options);
    model::call_json(
        ctx,
        "findChange",
        &[
            JsValue::from(doc),
            model::text(source),
            model::text(replacement),
            options,
        ],
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn text_searches_translate_metacharacters() {
        assert_eq!(text_pattern("a.b").as_deref(), Some("a\\.b"));
        assert_eq!(text_pattern("beta^p").as_deref(), Some("beta\\n"));
        assert_eq!(text_pattern("^9^9").as_deref(), Some("\\p{Nd}\\p{Nd}"));
        assert_eq!(text_pattern("^t(").as_deref(), Some("\\t\\("));
        assert_eq!(text_pattern("^Q"), None);
        assert_eq!(text_replacement("x^py$1"), "x\ny$$1");
        assert_eq!(text_replacement("^^"), "^");
    }

    #[test]
    fn formatting_only_hits_join_into_runs() {
        assert_eq!(joined(vec![(0, 1), (1, 2), (4, 5)]), vec![(0, 2), (4, 5)]);
    }
}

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

//! Text (engine ADRs 1021, 1345, 1346): find and replace, and a story's
//! text in units. `paged.find` and `paged.findReplace` are ADR 1021's;
//! `paged.findChange` replaces every hit as one step and answers the text
//! each replacement left; `paged.textUnits` answers a story's, a range's or
//! a text frame's characters, words, lines, paragraphs, style ranges or
//! insertion points as story ranges, the collections of paged's object
//! model's text.

use super::*;
use paged_canvas::model::TextUnit;

/// The find options a script passes: `paged_wire::FindSpec` without `find`.
#[derive(Default, serde::Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct FindOptions {
    story_id: Option<String>,
    mode: paged_wire::FindMode,
    match_case: bool,
    whole_word: bool,
    paragraph_style: Option<String>,
    character_style: Option<String>,
    limit: Option<u32>,
    /// Story characters `[start, end]` of `storyId` (engine ADR 1346).
    range: Option<[u32; 2]>,
    replace_all: bool,
    replace_paragraph_style: Option<String>,
    replace_character_style: Option<String>,
    /// Engine ADR 1530: the replacement to spell out per hit (`paged.find`),
    /// the hits a change takes, and one hit by where it starts.
    replace: Option<String>,
    eligible_only: bool,
    at: Option<paged_wire::FoundAt>,
}

impl FindOptions {
    fn spec(&self, find: String) -> paged_wire::FindSpec {
        paged_wire::FindSpec {
            find,
            story_id: self.story_id.clone(),
            mode: self.mode,
            match_case: self.match_case,
            whole_word: self.whole_word,
            paragraph_style: self.paragraph_style.clone(),
            character_style: self.character_style.clone(),
            limit: self.limit,
            range: self.range,
            replace: self.replace.clone(),
        }
    }

    fn change(&self, find: String, replace: String) -> paged_wire::FindReplace {
        paged_wire::FindReplace {
            spec: self.spec(find),
            replace,
            replace_all: self.replace_all,
            eligible_only: self.eligible_only,
            at: self.at.clone(),
            paragraph_style: self.replace_paragraph_style.clone(),
            character_style: self.replace_character_style.clone(),
        }
    }
}

/// `paged.find(text, options?)` — the hits of `text` as a JSON string
/// (engine ADR 1021); options `{ storyId, mode: "literal"|"wildcards"|
/// "regex", matchCase, wholeWord, paragraphStyle, characterStyle, limit }`.
/// A bad pattern returns `"[]"` with a warning.
pub(crate) fn paged_find(
    _this: &JsValue,
    args: &[JsValue],
    ctx: &mut Context,
) -> JsResult<JsValue> {
    let find = args
        .get_or_undefined(0)
        .to_string(ctx)?
        .to_std_string_escaped();
    let options = from_js::<FindOptions>(args.get_or_undefined(1), ctx).unwrap_or_default();
    let spec = options.spec(find);
    let s = with_model(|m| match m.find_text(&spec) {
        Ok(hits) => serde_json::to_string(&hits).unwrap_or_default(),
        Err(e) => {
            push_output(format!("[warn] paged.find — {e}; returning []"));
            "[]".to_string()
        }
    });
    Ok(JsValue::from(js_string!(s)))
}

/// `paged.findReplace(text, replace, options?)` — replace the first hit, or
/// every hit with `{ replaceAll: true }`, in one undo step (engine ADR
/// 1021). The find options of `paged.find`, plus `replaceParagraphStyle`
/// / `replaceCharacterStyle`.
pub(crate) fn paged_find_replace(
    _this: &JsValue,
    args: &[JsValue],
    ctx: &mut Context,
) -> JsResult<JsValue> {
    let find = args
        .get_or_undefined(0)
        .to_string(ctx)?
        .to_std_string_escaped();
    let replace = args
        .get_or_undefined(1)
        .to_string(ctx)?
        .to_std_string_escaped();
    let options = from_js::<FindOptions>(args.get_or_undefined(2), ctx).unwrap_or_default();
    Ok(apply_bool(&Mutation::FindReplace(
        options.change(find, replace),
    )))
}

/// `paged.findChange(text, replace, options?)` — replace every hit of a
/// find (the options of `paged.find`, and `replaceParagraphStyle` /
/// `replaceCharacterStyle`) as ONE undo step, through ADR 1021's
/// `findReplace`, and answer the text each replacement left as JSON
/// `storyRange` addresses, in story order: `[]` when nothing matches (and
/// nothing changes), `null` when the change was refused (engine ADR 1346).
pub(crate) fn find_change(
    _this: &JsValue,
    args: &[JsValue],
    ctx: &mut Context,
) -> JsResult<JsValue> {
    let find = args
        .get_or_undefined(0)
        .to_string(ctx)?
        .to_std_string_escaped();
    let replace = args
        .get_or_undefined(1)
        .to_string(ctx)?
        .to_std_string_escaped();
    let options = from_js::<FindOptions>(args.get_or_undefined(2), ctx).unwrap_or_default();
    let change = paged_wire::FindReplace {
        replace_all: true,
        ..options.change(find, replace)
    };
    if let Err(e) = with_model(|m| m.find_text(&change.spec)) {
        push_output(format!("[warn] paged.findChange — {e}; nothing changed"));
        return Ok(JsValue::from(js_string!("[]")));
    }
    let hits = match with_model(|m| m.hits_to_replace(&change)) {
        Ok(hits) => hits,
        Err(e) => {
            push_output(format!("[warn] paged.findChange — {e}; nothing changed"));
            return Ok(JsValue::null());
        }
    };
    if hits.is_empty() {
        return Ok(JsValue::from(js_string!("[]")));
    }
    if with_model(|m| m.apply_mutation(&Mutation::FindReplace(change)).is_err()) {
        return Ok(JsValue::null());
    }
    // Each replacement moves the hits after it in its story by what it
    // added; a "\n" it put in splits a paragraph and is no character.
    let mut out = Vec::with_capacity(hits.len());
    let mut story = String::new();
    let mut moved: i64 = 0;
    for hit in &hits {
        if hit.story_id != story {
            story.clone_from(&hit.story_id);
            moved = 0;
        }
        let text = hit.replacement.as_deref().unwrap_or_default();
        let len = text.chars().filter(|c| *c != '\n').count() as i64;
        let start = (i64::from(hit.char_start) + moved).max(0) as u32;
        out.push(
            paged_wire::Address::StoryRange {
                story_id: hit.story_id.clone(),
                start,
                end: start + len as u32,
                cell: None,
                paragraph: None,
            }
            .to_string(),
        );
        moved += len - i64::from(hit.char_end - hit.char_start);
    }
    Ok(JsValue::from(js_string!(
        serde_json::to_string(&out).unwrap_or_default()
    )))
}

/// `paged.textUnits(address, unit)` — the `unit` (`characters`, `words`,
/// `lines`, `paragraphs`, `textStyleRanges`, `insertionPoints`) of a story
/// (`story:<id>`), a story range or a text frame (the text it shows) as
/// JSON `storyRange` addresses in story order (engine ADR 1345); `null`
/// for an address or unit the document does not have.
pub(crate) fn text_units(
    _this: &JsValue,
    args: &[JsValue],
    ctx: &mut Context,
) -> JsResult<JsValue> {
    let target = args
        .get_or_undefined(0)
        .to_string(ctx)?
        .to_std_string_escaped();
    let unit = args
        .get_or_undefined(1)
        .to_string(ctx)?
        .to_std_string_escaped();
    let Some(unit) = TextUnit::parse(&unit) else {
        return Ok(JsValue::null());
    };
    let Ok(address) = paged_wire::Address::parse(&target) else {
        return Ok(JsValue::null());
    };
    let found = with_model(|m| match address {
        paged_wire::Address::Story { id } => {
            let units = m.text_units(&id, None, unit)?;
            Some((id, units))
        }
        paged_wire::Address::StoryRange {
            story_id,
            start,
            end,
            cell: None,
            paragraph,
        } => {
            let units = m.text_units(&story_id, Some((start, end, paragraph)), unit)?;
            Some((story_id, units))
        }
        paged_wire::Address::TextFrame { id } | paged_wire::Address::Frame { id } => {
            m.frame_text_units(&id, unit)
        }
        _ => None,
    });
    Ok(match found {
        Some((story, units)) => {
            let list: Vec<String> = units.iter().map(|u| u.address(&story)).collect();
            js_string!(serde_json::to_string(&list).unwrap_or_default()).into()
        }
        None => JsValue::null(),
    })
}

/// `paged.textRange(storyId, start, end)` — the story's characters
/// `[start, end)` as a `storyRange` address, the offsets kept inside the
/// story (an insertion point when they are equal); `null` for a story the
/// document does not have (engine ADR 1345).
pub(crate) fn text_range(
    _this: &JsValue,
    args: &[JsValue],
    ctx: &mut Context,
) -> JsResult<JsValue> {
    let given = args
        .get_or_undefined(0)
        .to_string(ctx)?
        .to_std_string_escaped();
    let story_id = given.strip_prefix("story:").unwrap_or(&given).to_string();
    let a = args.get_or_undefined(1).to_number(ctx)?;
    let b = if args.get_or_undefined(2).is_undefined() {
        a
    } else {
        args.get_or_undefined(2).to_number(ctx)?
    };
    let len = with_model(|m| {
        m.scene()
            .stories
            .iter()
            .find(|s| s.self_id == story_id)
            .map(|s| {
                s.story
                    .paragraphs
                    .iter()
                    .flat_map(|p| p.runs.iter())
                    .map(|r| r.text.chars().count() as u32)
                    .sum::<u32>()
            })
    });
    let Some(len) = len else {
        return Ok(JsValue::null());
    };
    let clamp = |v: f64| {
        if v.is_finite() {
            v.max(0.0).min(f64::from(len)) as u32
        } else {
            0
        }
    };
    let (start, end) = (clamp(a.min(b)), clamp(a.max(b)));
    Ok(js_string!(paged_wire::Address::StoryRange {
        story_id,
        start,
        end,
        cell: None,
        paragraph: None,
    }
    .to_string())
    .into())
}

/// `paged.textObjects(address, kind)` — the `tables`, `anchoredFrames` or
/// `footnotes` (each one's reference character) standing in a story's or a
/// range's text, or a table's `cells`, as JSON addresses in text order;
/// `null` for a target or kind the document does not have (engine ADR
/// 1348).
pub(crate) fn text_objects(
    _this: &JsValue,
    args: &[JsValue],
    ctx: &mut Context,
) -> JsResult<JsValue> {
    let target = args
        .get_or_undefined(0)
        .to_string(ctx)?
        .to_std_string_escaped();
    let kind = args
        .get_or_undefined(1)
        .to_string(ctx)?
        .to_std_string_escaped();
    let Ok(address) = paged_wire::Address::parse(&target) else {
        return Ok(JsValue::null());
    };
    Ok(match with_model(|m| m.text_objects(&address, &kind)) {
        Some(list) => js_string!(serde_json::to_string(&list).unwrap_or_default()).into(),
        None => JsValue::null(),
    })
}

/// `paged.insertText(storyId, offset, text)` — insert plain text at a
/// story-local body offset (Stage 1 text authoring). `\n` splits into
/// paragraphs. Lands as `Mutation::InsertText` through the same apply
/// layer as the UI Type tool, so undo/redo work identically. Returns
/// `true` iff the insert applied. (Cell-local insertion is `None` for
/// now — the body-offset form covers ordinary story authoring.)
pub(crate) fn paged_insert_text(
    _this: &JsValue,
    args: &[JsValue],
    ctx: &mut Context,
) -> JsResult<JsValue> {
    let story_id = args
        .get_or_undefined(0)
        .to_string(ctx)?
        .to_std_string_escaped();
    let offset = args.get_or_undefined(1).to_number(ctx)? as u32;
    let Some(text) = required_text(args, 2, ctx)? else {
        return Ok(JsValue::from(false));
    };
    let mutation = Mutation::InsertText {
        story_id,
        offset,
        text,
        cell: None,
    };
    Ok(JsValue::from(with_model(|m| {
        m.apply_mutation(&mutation).is_ok()
    })))
}

/// `paged.deleteRange(storyId, start, end)` — delete the `[start, end)`
/// story-local body range (`Mutation::DeleteRange`). The complement of
/// `insertText`, for re-merge / replace flows. Returns `true` iff applied.
pub(crate) fn paged_delete_range(
    _this: &JsValue,
    args: &[JsValue],
    ctx: &mut Context,
) -> JsResult<JsValue> {
    let story_id = args
        .get_or_undefined(0)
        .to_string(ctx)?
        .to_std_string_escaped();
    let start = args.get_or_undefined(1).to_number(ctx)? as u32;
    let end = args.get_or_undefined(2).to_number(ctx)? as u32;
    let mutation = Mutation::DeleteRange {
        story_id,
        start,
        end,
        cell: None,
    };
    Ok(JsValue::from(with_model(|m| {
        m.apply_mutation(&mutation).is_ok()
    })))
}

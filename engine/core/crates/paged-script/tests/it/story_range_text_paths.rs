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

//! The probe the catalog's own "no recorded reason" asked for.
//!
//! Twenty-seven character and paragraph properties sat in the
//! unadvertised list under one sentence: "it has a working apply arm on
//! `NodeId::StoryRange` and was never advertised — promote it once a
//! probe proves the wire address." They are the properties a typesetter
//! reaches for first — the font family, the case, the underline, the
//! indents, the drop cap, the tab stops, the hyphenation, the bullets —
//! and `paged.set` answered `false` for every one of them.
//!
//! Nothing was missing but the NAME. The apply layer routes them through
//! the same match arm as `characterFontSize` and `paragraphSpaceBefore`,
//! which were advertised all along, and the Boa bridge's
//! `js_value_to_wire` already lists each of them by variant. Only
//! `lookup_path` did not know the string, so the call never got as far
//! as the code that would have worked.
//!
//! This is the proof, through the real door: every promoted path is set
//! with `paged.set` on a `storyRange:` address and read back with
//! `paged.get`.

use paged_canvas::{CanvasModel, CanvasOptions};
use paged_script::execute_script;

fn seeded() -> CanvasModel {
    let mut model = CanvasModel::new_blank("story-range", 612.0, 792.0, CanvasOptions::default())
        .expect("new_blank");
    let r = execute_script(
        &mut model,
        r#"const pid = JSON.parse(paged.pages())[0].selfId;
paged.insertTextFrame(pid, [72, 72, 400, 400]);
const sid = JSON.parse(paged.stories())[0].selfId;
paged.insertText(sid, 0, 'Type on a page, and read it back again.');
console.log('story', sid);"#,
    );
    assert!(r.error.is_none(), "seed failed: {:?}", r.error);
    model
}

/// Set every promoted path, then read every one back. One script, so a
/// failure names the property rather than the harness.
#[test]
fn every_promoted_story_range_path_sets_and_reads_back() {
    let mut model = seeded();
    let r = execute_script(
        &mut model,
        r#"const sid = JSON.parse(paged.stories())[0].selfId;
const range = 'storyRange:' + sid + '@0..4';

// [name, value to write] — the value shapes the apply layer expects:
// a string for the text/enum paths, a number for the lengths, a
// boolean for the toggles, and the tagged `{type, value}` form for the
// two whole-struct paths.
const CASES = [
  ['characterFontFamily', 'Inter'],
  ['characterFontStyle', 'Bold'],
  ['characterKerningMethod', 'Optical'],
  ['characterCase', 'SmallCaps'],
  ['characterPosition', 'Superscript'],
  ['characterLanguage', 'en_GB'],
  // The whole feature set (engine ADR 134, amendment): `liga` would read
  // back off once `characterLigatures` below turns ligatures off.
  ['characterOtfFeatures', 'frac'],
  ['characterBaselineShift', 2],
  ['characterHorizontalScale', 110],
  ['characterVerticalScale', 90],
  ['characterSkew', 12],
  ['characterUnderline', true],
  ['characterStrikethru', true],
  ['characterLigatures', false],
  ['paragraphLeftIndent', 18],
  ['paragraphRightIndent', 6],
  ['paragraphDropCapCharacters', 1],
  ['paragraphDropCapLines', 3],
  ['paragraphKeepWithNext', 2],
  ['paragraphHyphenation', false],
  ['paragraphKeepLinesTogether', true],
  ['paragraphKeepAllLinesTogether', true],
  ['paragraphKeepFirstLines', 3],
  ['paragraphKeepLastLines', 3],
  ['paragraphStartParagraph', 'NextFrame'],
  ['paragraphSpanColumnType', 'SpanColumns'],
  ['paragraphSpanSplitColumnCount', '2'],
  ['paragraphSpanColumnMinSpaceBefore', 6],
  ['paragraphSpanColumnMinSpaceAfter', 10],
  ['paragraphSplitColumnInsideGutter', 20],
  ['paragraphSplitColumnOutsideGutter', 4],
  ['paragraphListType', 'BulletList'],
  // A CHARACTER, not a code point: the apply layer takes the first
  // char of the string, so '8226' would store '8'.
  ['paragraphBulletCharacter', '\u2022'],
  ['paragraphNumberingFormat', '1, 2, 3, 4...'],
  ['paragraphBulletsTextAfter', '^t'],
  ['paragraphNumberingExpression', '(^#)^t'],
  ['paragraphNumberingStartAt', 5],
  ['paragraphNumberingContinue', false],
  ['paragraphBulletsCharacterStyle', 'CharacterStyle/Bullet'],
  ['paragraphNumberingCharacterStyle', 'CharacterStyle/Digits'],
  ['paragraphComposer', 'HL Single'],
  ['paragraphRuleAbove', { type: 'paragraphRule', value: { on: true, weight: 1 } }],
  ['paragraphRuleBelow', { type: 'paragraphRule', value: { on: true, weight: 2 } }],
  ['paragraphTabStops', { type: 'tabStops', value: [{ position: 36, alignment: 'Left' }] }],
];

const rejected = [];
for (const [name, value] of CASES) {
  if (paged.set(range, name, value) !== true) rejected.push(name);
}
console.log('rejected', rejected.length, rejected.join(','));

// The read side, and not merely "something came back": `paged.set`
// returning true is the call succeeding, not the value landing. Every
// scalar is compared to what was written.
const wrong = [];
for (const [name, wrote] of CASES) {
  const raw = paged.get(range, name);
  if (raw === null || raw === undefined) { wrong.push(name + ':null'); continue; }
  const back = JSON.parse(raw);
  if (typeof wrote === 'object') continue;      // struct paths, checked below
  if (back.value !== wrote) wrong.push(name + ':' + JSON.stringify(back.value) + '!=' + JSON.stringify(wrote));
}
console.log('wrong', wrong.length, wrong.join(' '));

// The two whole-struct paths, by a field of the struct.
const tabs = JSON.parse(paged.get(range, 'paragraphTabStops'));
console.log('tabPosition', tabs.value.length === 1 ? tabs.value[0].position : 'none');"#,
    );
    let out = r.output.join("\n");
    assert!(r.error.is_none(), "script errored: {:?}\n{out}", r.error);
    assert!(
        out.contains("rejected 0 "),
        "paged.set refused a promoted path; {out}"
    );
    assert!(
        out.contains("wrong 0 "),
        "a promoted path accepted a write and did not keep it — `paged.set` \
         returning true is the call succeeding, not the value landing; {out}"
    );
    assert!(
        out.contains("tabPosition 36"),
        "the tab list should carry the stop it was given; {out}"
    );
}

/// The catalog is what makes these reachable, so assert the roster
/// itself — a path that quietly leaves `settablePaths` takes
/// `paged.set` with it, and the script above would still pass if the
/// name resolved through some other route.
#[test]
fn the_promoted_paths_are_in_the_published_catalog() {
    let catalog = paged_script::api_catalog();
    for name in [
        "characterFontFamily",
        "characterCase",
        "characterUnderline",
        "characterLanguage",
        "paragraphLeftIndent",
        "paragraphTabStops",
        "paragraphHyphenation",
        "paragraphBulletCharacter",
        // ADR 028 keep options + break-before (protocol 64).
        "paragraphKeepAllLinesTogether",
        "paragraphKeepFirstLines",
        "paragraphKeepLastLines",
        "paragraphStartParagraph",
        // Span / split columns (protocol 64).
        "paragraphSpanColumnType",
        "paragraphSpanSplitColumnCount",
        "paragraphSpanColumnMinSpaceBefore",
        "paragraphSpanColumnMinSpaceAfter",
        "paragraphSplitColumnInsideGutter",
        "paragraphSplitColumnOutsideGutter",
        // List-marker overrides (protocol 64).
        "paragraphBulletsTextAfter",
        "paragraphNumberingExpression",
        "paragraphNumberingStartAt",
        "paragraphNumberingContinue",
        "paragraphBulletsCharacterStyle",
        "paragraphNumberingCharacterStyle",
        // The composer (protocol 65).
        "paragraphComposer",
        // A paragraph's line setting and a run's no-break (ADR 153).
        "paragraphAutoLeading",
        "paragraphSingleWordJustification",
        "paragraphLastLineIndent",
        "paragraphBalanceRaggedLines",
        "characterNoBreak",
        // A paragraph's level in a multi-level list (ADR 158).
        "paragraphNumberingLevel",
        "paragraphNumberingApplyRestartPolicy",
        // The seventh frame effect, whose six siblings were advertised
        // and which was not, for no recorded reason.
        "frameGradientFeather",
    ] {
        assert!(
            catalog.settable_paths.contains(&name),
            "{name} is applied, bridged and reachable — and not advertised"
        );
    }
    assert_eq!(
        catalog.settable_paths.len(),
        // 221: ADR 131/132 added `itemName`.
        // 234: ADR 135 added the transparency targets, group isolate and
        // knockout, and the drop shadow's attributes.
        // 239: ADR 153 added the line setting and no-break.
        // 241: ADR 158 added the list level and its restart flag.
        // 243: ADR 175 added a row's start rule and its keep with next.
        // 244: ADR 1003 added the page of a placed PDF.
        // 245: ADR 1006 added a frame's fill rule.
        // 246: ADR 1010 added a group's clip flag.
        // 257: ADR 1018 added Word's character and paragraph additions.
        // 258: ADR 1031 added the gradient fill's start.
        // 262: ADR 1008 added the effect stack of each target.
        // 264: ADR 1039 added a symbol instance's tint and 9-slice guides.
        // 265: draw ADR 365 added the symbol an instance draws.
        // 266: ADR 1037 added an image frame's filter stack.
        // 268: ADR 1043 added an item's appearance and one layer of it.
        // 272: ADR 1047 added the live shapes (sides, star inset, pie angles).
        // 273: ADR 1042 added a group's vector effects.
        // 274: ADR 1007 added a frame's stroke gradient mode.
        // 275: ADR 1048 added a frame's gradient mesh or freeform gradient.
        // 286: ADRs 1041 / 1051 / 1052 added the direction, script and content
        // control paths.
        // 287: ADR 1027 added a movie or sound frame's medium.
        // 288: ADR 1054 added a paragraph style's PDF export tag.
        // 294: ADR 1096 added a path's preset, its adjust values, its
        // handle drag and a shape's text frame; ADR 1093 (amendment 2)
        // Office's two line ends.
        // 295: ADR 1393 added a picture's turn in its frame.
        // 296: ADR 1397 added a run's fill tint.
        // 298: ADR 1398 added the text stroke's colour and weight.
        // 299: ADR 1501 added the side a wrap keeps its text to.
        // 300: ADR 1532 added an item's alternative text.
        300,
        "the advertised roster changed; move the count with the decision"
    );
}

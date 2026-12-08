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

// Conformance case (engine ADR 1349): SpecialCharacters written at an
// insertion point and read back — the character's contents (a string, or
// the enumeration InDesign answers for a forced line break), its code in
// the story's contents, and what the story counts; a forced line break and
// a paragraph mark written as text; a column break, which opens a
// paragraph.
var work = app.scriptArgs.getValue("work");
var doc = app.open(File(work + "/input/basic.idml"), false);
function byLabel(label) {
    for (var i = 0; i < doc.textFrames.length; i++) {
        if (doc.textFrames[i].label === label) return doc.textFrames[i];
    }
    return null;
}
var tf = byLabel("body");
var s = tf.parentStory;
var names = ["FORCED_LINE_BREAK", "EM_SPACE", "EN_SPACE", "THIN_SPACE", "HAIR_SPACE",
    "NONBREAKING_SPACE", "FIXED_WIDTH_NONBREAKING_SPACE", "FIGURE_SPACE", "PUNCTUATION_SPACE",
    "SIXTH_SPACE", "QUARTER_SPACE", "THIRD_SPACE", "EM_DASH", "EN_DASH", "NONBREAKING_HYPHEN",
    "ZERO_WIDTH_NONJOINER", "ZERO_WIDTH_JOINER", "BULLET_CHARACTER", "COPYRIGHT_SYMBOL",
    "REGISTERED_TRADEMARK", "TRADEMARK_SYMBOL", "DEGREE_SYMBOL", "ELLIPSIS_CHARACTER",
    "SECTION_SYMBOL", "PARAGRAPH_SYMBOL", "DOUBLE_LEFT_QUOTE", "DOUBLE_RIGHT_QUOTE",
    "SINGLE_LEFT_QUOTE", "SINGLE_RIGHT_QUOTE"];
var out = [];
for (var i = 0; i < names.length; i++) {
    tf.contents = "a";
    s.insertionPoints[-1].contents = SpecialCharacters[names[i]];
    s.insertionPoints[-1].contents = "b";
    out.push([names[i], String(s.characters[1].contents), s.contents.charCodeAt(1), s.characters.length,
        s.paragraphs.length]);
}
tf.contents = "one\ntwo\rthree";
out.push([s.characters.length, s.paragraphs.length, s.lines.length, String(s.characters[3].contents),
    String(s.characters[7].contents), s.words.length]);
tf.contents = "a";
s.insertionPoints[-1].contents = SpecialCharacters.COLUMN_BREAK;
s.insertionPoints[-1].contents = "b";
out.push([s.characters.length, s.paragraphs.length, s.paragraphs[1].index]);
s.contents = "Done.";
out;

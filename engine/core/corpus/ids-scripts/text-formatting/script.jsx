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

// Conformance case (engine ADR 1349): text formatting read and written on
// characters, words, paragraphs and ranges (type size, leading, tracking,
// font, case, underline, colour, alignment, indents), styles created
// (basedOn), applied by property and by method with local overrides kept,
// and read back from the text and the styles.
var work = app.scriptArgs.getValue("work");
var doc = app.open(File(work + "/input/basic.idml"), false);
function byLabel(label) {
    for (var i = 0; i < doc.textFrames.length; i++) {
        if (doc.textFrames[i].label === label) return doc.textFrames[i];
    }
    return null;
}
// A font's name: InDesign answers a Font, paged its name.
function font(f) {
    return String(f && f.name !== undefined ? f.name : f);
}
function look(t) {
    return [t.pointSize, t.leading, t.tracking, t.baselineShift, t.horizontalScale,
        String(t.capitalization), String(t.position), t.underline, t.strikeThru,
        String(t.justification), t.firstLineIndent, t.leftIndent, t.spaceBefore,
        t.appliedParagraphStyle.name, font(t.appliedFont), t.fontStyle, t.fillColor.name];
}
var tf = byLabel("body");
tf.contents = "Alpha beta gamma.\rDelta epsilon eta.";
var s = tf.parentStory;
var out = [];
out.push(look(s.characters[0]));
s.words[1].pointSize = 20;
s.words[1].leading = 24;
s.words[2].tracking = -10;
s.characters.itemByRange(0, 4).capitalization = Capitalization.ALL_CAPS;
s.words[2].underline = true;
s.words[2].baselineShift = 2;
s.words[0].horizontalScale = 90;
s.paragraphs[1].justification = Justification.CENTER_ALIGN;
s.paragraphs[1].spaceBefore = 6;
s.paragraphs[1].firstLineIndent = 12;
s.paragraphs[1].leftIndent = 4;
s.words[1].fillColor = "Paper";
s.words[1].position = Position.SUPERSCRIPT;
out.push(look(s.words[1]), look(s.words[2]), look(s.characters[0]), look(s.paragraphs[1]));
var body = doc.paragraphStyles.itemByName("Body");
var big = doc.paragraphStyles.add({ name: "Big", basedOn: body, pointSize: 18, spaceAfter: 3 });
var emph = doc.characterStyles.add({ name: "Emph", pointSize: 14, underline: true });
out.push([big.name, big.basedOn.name, big.pointSize, big.spaceAfter, emph.name, emph.pointSize,
    emph.underline]);
s.paragraphs[1].applyParagraphStyle(big, false);
s.words[0].applyCharacterStyle(emph);
s.paragraphs[0].appliedParagraphStyle = "Big";
out.push([s.paragraphs[0].appliedParagraphStyle.name, s.paragraphs[1].appliedParagraphStyle.name,
    s.words[0].appliedCharacterStyle.name, s.words[0].pointSize, s.words[0].underline,
    s.words[2].pointSize, s.paragraphs[1].spaceAfter, s.paragraphs[1].characters[0].pointSize]);
big.pointSize = 16;
out.push([s.words[2].pointSize, s.paragraphs[1].characters[0].pointSize]);
s.texts[0].appliedFont = "Open Sans\tRegular";
s.paragraphs.everyItem().appliedParagraphStyle = body;
out.push([s.paragraphs[0].appliedParagraphStyle.name, s.paragraphs[1].appliedParagraphStyle.name,
    s.words[2].pointSize]);
out;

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

// Conformance case (engine ADR 1349): InDesign's text indexing. A story's
// units and their indices (every paragraph mark one character), a range's
// units, insertion points at a paragraph's end and the next one's start,
// itemByRange, the classes and specifiers (ids normalised), and contents
// written at insertion points, over words and across paragraph marks.
var work = app.scriptArgs.getValue("work");
var doc = app.open(File(work + "/input/basic.idml"), false);
function byLabel(label) {
    for (var i = 0; i < doc.textFrames.length; i++) {
        if (doc.textFrames[i].label === label) return doc.textFrames[i];
    }
    return null;
}
function list(c) {
    var r = [];
    for (var i = 0; i < c.length; i++) r.push([c[i].index, String(c[i].contents)]);
    return r;
}
function spec(o) {
    return o.toSpecifier().replace(/\[@id=[0-9]+\]/g, "[@id=<n>]");
}
var tf = byLabel("body");
tf.contents = "Alpha beta gamma.\rDelta epsilon.\rZeta eta theta";
var s = tf.parentStory;
var out = [];
out.push([s.length, s.characters.length, s.insertionPoints.length, s.paragraphs.length,
    s.words.length, s.lines.length, s.texts.length]);
out.push(list(s.paragraphs));
out.push(list(s.words));
out.push(list(s.lines));
out.push([String(s.characters[17].contents), String(s.characters[3].contents),
    s.characters[-1].index, s.insertionPoints[-1].index, s.insertionPoints[0].index]);
out.push([s.characters[0].constructor.name, s.words[0].constructor.name, s.lines[0].constructor.name,
    s.paragraphs[0].constructor.name, s.insertionPoints[0].constructor.name,
    s.textStyleRanges[0].constructor.name, s.texts[0].constructor.name]);
out.push([spec(s.characters[3]), spec(s.words[1]), spec(s.insertionPoints[2]), spec(s.paragraphs[1]),
    spec(s.lines[0]), spec(s.texts[0]), spec(s.characters.itemByRange(0, 4))]);
var r = s.characters.itemByRange(8, 22);
out.push([r.constructor.name, r.contents, r.getElements().length, r.getElements()[0].constructor.name]);
var t = r.getElements()[0];
out.push([t.index, String(t.contents), list(t.paragraphs), list(t.words), t.characters.length,
    t.insertionPoints.length, t.insertionPoints[-1].index, list(t.lines)]);
var w = s.words[1];
out.push([w.characters.length, w.insertionPoints.length, w.insertionPoints[-1].index, w.lines.length,
    w.paragraphs[0].index, w.parent.constructor.name, w.parentStory.constructor.name,
    w.parentTextFrames.length, w.parentTextFrames[0].label]);
var ip = s.insertionPoints[17];
var ip2 = s.insertionPoints[18];
out.push([ip.paragraphs[0].index, ip.words.length, ip.lines[0].index, ip2.paragraphs[0].index,
    String(ip.contents), ip2.words.length]);
out.push([tf.characters.length, tf.paragraphs.length, tf.insertionPoints.length, tf.texts[0].index,
    tf.words[4].index]);
s.insertionPoints[17].contents = "X";
out.push(s.contents);
s.insertionPoints[19].contents = "Y";
out.push(s.contents);
s.insertionPoints[-1].contents = "Z";
s.characters[0].contents = "a";
s.words[1].contents = "BETA";
out.push(s.contents);
s.paragraphs[1].contents = "New second.\r";
out.push(s.contents);
s.paragraphs[0].contents = "First only";
out.push(s.contents);
s.characters.itemByRange(6, 9).remove();
out.push([s.contents, String(s.insertionPoints[3].contents), s.insertionPoints.length, s.characters.length]);
out.push(list(s.textStyleRanges));
out;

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

// Conformance case (engine ADR 1349): findGrep and changeGrep with the
// GREP preferences — a handful of patterns, the classes of what they find,
// reverse order, a paragraph style and a type size as criteria, a change
// with groups, a change of formatting only, a style applied by a change,
// and the scopes of a story, a paragraph, a frame and the document. (The
// dialect's patterns one by one are the grep case's.)
var work = app.scriptArgs.getValue("work");
var doc = app.open(File(work + "/input/basic.idml"), false);
function byLabel(label) {
    for (var i = 0; i < doc.textFrames.length; i++) {
        if (doc.textFrames[i].label === label) return doc.textFrames[i];
    }
    return null;
}
function hits(f) {
    var r = [];
    for (var i = 0; i < f.length; i++) r.push([f[i].index, String(f[i].contents), f[i].constructor.name]);
    return r;
}
function reset() {
    app.findGrepPreferences = NothingEnum.NOTHING;
    app.changeGrepPreferences = NothingEnum.NOTHING;
    app.findChangeGrepOptions = NothingEnum.NOTHING;
}
var tf = byLabel("body");
tf.contents = "Alpha beta gamma 12.\rDelta epsilon beta 345.\rZeta eta 6";
var s = tf.parentStory;
var out = [];
reset();
var fg = app.findGrepPreferences;
out.push([fg.findWhat, app.changeGrepPreferences.changeTo, app.findChangeGrepOptions.includeMasterPages,
    app.findChangeGrepOptions.includeFootnotes]);
var patterns = ["\\d+", "beta", "\\d", "e\\b", "[A-Z]\\w+", "a b"];
for (var i = 0; i < patterns.length; i++) {
    fg.findWhat = patterns[i];
    out.push(hits(s.findGrep()));
}
fg.findWhat = "\\d+";
out.push(hits(s.findGrep(true)), s.paragraphs[1].findGrep().length, tf.findGrep().length,
    doc.findGrep().length);
var lead = doc.paragraphStyles.add({ name: "Lead" });
s.paragraphs[1].appliedParagraphStyle = lead;
s.paragraphs[2].pointSize = 9;
reset();
app.findGrepPreferences.findWhat = "\\w+";
app.findGrepPreferences.appliedParagraphStyle = lead;
out.push(hits(s.findGrep()));
reset();
app.findGrepPreferences.findWhat = "\\w+";
app.findGrepPreferences.pointSize = 9;
out.push(hits(s.findGrep()));
reset();
app.findGrepPreferences.findWhat = "(\\w+) (\\d+)";
app.changeGrepPreferences.changeTo = "$2 $1";
out.push(hits(s.changeGrep()), s.contents);
reset();
app.findGrepPreferences.findWhat = "beta";
app.changeGrepPreferences.pointSize = 20;
out.push(hits(s.changeGrep()), s.words[1].pointSize, s.words[0].pointSize, s.contents);
var mark = doc.characterStyles.add({ name: "Mark" });
reset();
app.findGrepPreferences.findWhat = "eta";
app.changeGrepPreferences.changeTo = "ETA";
app.changeGrepPreferences.appliedCharacterStyle = mark;
out.push(hits(s.changeGrep()), s.contents);
reset();
app.findGrepPreferences.appliedCharacterStyle = mark;
app.findGrepPreferences.findWhat = "ETA";
out.push(hits(s.findGrep()));
reset();
out;

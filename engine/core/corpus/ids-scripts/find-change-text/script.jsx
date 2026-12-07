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

// Conformance case (engine ADR 1349): findText and changeText with the
// text preferences and options — case, whole words, InDesign's
// metacharacters (^p, ^t, ^9, ^$, ^?), a style and a size as criteria, a
// change of text and of formatting, the scope of a story, a paragraph, a
// frame, the document and the application.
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
    app.findTextPreferences = NothingEnum.NOTHING;
    app.changeTextPreferences = NothingEnum.NOTHING;
    app.findChangeTextOptions = NothingEnum.NOTHING;
}
var tf = byLabel("body");
tf.contents = "Beta beta BETA betamax.\rAlpha 12 beta.\rDelta\tepsilon 345.";
var s = tf.parentStory;
var out = [];
reset();
var fp = app.findTextPreferences;
var opt = app.findChangeTextOptions;
out.push([fp.findWhat, opt.caseSensitive, opt.wholeWord, app.changeTextPreferences.changeTo]);
fp.findWhat = "beta";
out.push(hits(s.findText()));
opt.caseSensitive = true;
out.push(s.findText().length);
opt.wholeWord = true;
out.push(s.findText().length);
opt.caseSensitive = false;
out.push(s.findText().length, s.paragraphs[1].findText().length, tf.findText().length,
    doc.findText().length, app.findText().length);
reset();
var patterns = ["^9^9", "^t", "beta.^p", "^$^$^$^$^$^$^$", "a^?", "^p"];
for (var i = 0; i < patterns.length; i++) {
    app.findTextPreferences.findWhat = patterns[i];
    out.push(hits(s.findText()));
}
reset();
s.paragraphs[1].pointSize = 14;
app.findTextPreferences.findWhat = "beta";
app.findTextPreferences.pointSize = 14;
out.push(hits(s.findText()));
reset();
app.findTextPreferences.findWhat = "beta";
app.changeTextPreferences.changeTo = "gamma";
app.findChangeTextOptions.wholeWord = true;
out.push(hits(s.changeText()), s.contents);
reset();
app.findTextPreferences.findWhat = "^t";
app.changeTextPreferences.changeTo = " / ";
out.push(hits(s.changeText()), s.contents);
reset();
app.findTextPreferences.findWhat = "Alpha";
app.changeTextPreferences.underline = true;
s.changeText();
out.push(s.words[4].underline, s.words[5].underline, s.contents);
reset();
app.findTextPreferences.findWhat = "nothing here";
out.push(s.findText().length);
reset();
out;

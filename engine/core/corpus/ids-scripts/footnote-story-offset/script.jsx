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

// Conformance case (engine ADR 1370): a footnote's storyOffset, the
// insertion point before its reference character, read fresh after a
// second footnote is added before it.
var work = app.scriptArgs.getValue("work");
var doc = app.open(File(work + "/input/basic.idml"), false);
function byLabel(label) {
    for (var i = 0; i < doc.textFrames.length; i++) {
        if (doc.textFrames[i].label === label) return doc.textFrames[i];
    }
    return null;
}
var s = byLabel("body").parentStory;
var out = [];
var f = s.insertionPoints[10].footnotes.add();
f.contents = "A note.";
var ip = f.storyOffset;
out.push([ip.constructor.name, ip.index, ip.parentStory.id === s.id].join(" "));
s.insertionPoints[4].footnotes.add();
out.push([s.footnotes.length, s.footnotes[0].storyOffset.index, s.footnotes[1].storyOffset.index,
    s.footnotes[1].contents].join(" "));
doc.close(SaveOptions.NO);
out;

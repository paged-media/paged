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

// Conformance case (engine ADR 1349): copy fitting as production scripts
// do it, in Open Sans — the type size shrunk by half a point until the
// frame no longer overflows, and in another frame the tracking tightened
// by 5 until it fits. The result is the steps each loop took (the case
// accepts one either way: both compose the same face, with their own line
// breaking) and the sizes they reached.
var work = app.scriptArgs.getValue("work");
var doc = app.open(File(work + "/input/basic.idml"), false);
function byLabel(label) {
    for (var i = 0; i < doc.textFrames.length; i++) {
        if (doc.textFrames[i].label === label) return doc.textFrames[i];
    }
    return null;
}
var sentence = "Quarterly figures show steady growth across every region we serve, " +
    "with the strongest gains in the north and a modest rise elsewhere. ";
var text = "";
for (var i = 0; i < 14; i++) text += sentence;
text = text.substring(0, text.length - 1);
var body = byLabel("body");
body.contents = text;
var s = body.parentStory;
var sizes = 0;
while (body.overflows && sizes < 60) {
    s.pointSize = s.characters[0].pointSize - 0.5;
    sizes++;
}
var head = byLabel("headline");
head.contents = "A headline long enough to run past the three lines its frame holds at this size, " +
    "set in the body face so that both applications compose it alike, until the tracking pulls it " +
    "in a little at a time and the last few words come back into the frame again, as they should";
var h = head.parentStory;
var steps = 0;
while (head.overflows && steps < 60) {
    h.tracking = h.characters[0].tracking - 5;
    steps++;
}
[sizes, steps];

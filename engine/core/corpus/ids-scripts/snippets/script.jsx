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

// Conformance case (engine ADR 1354): the headline frame exported as an
// IDML snippet and placed on page 2 at [100, 300]; paged's snippet placed
// at its original location; InDesign's at [72, 500]. Each placement's
// count, class, bounds (to a tenth of a point) and text.
var work = app.scriptArgs.getValue("work");
var doc = app.open(File(work + "/input/basic.idml"), false);
app.scriptPreferences.measurementUnit = MeasurementUnits.POINTS;
function r(b) {
    var out = [];
    for (var i = 0; i < b.length; i++) out.push(Math.round(b[i] * 10) / 10);
    return out.join(",");
}
var headline = null;
var frames = doc.pages[0].textFrames;
for (var i = 0; i < frames.length; i++) {
    if (frames[i].label === "headline") headline = frames[i];
}
Folder(work + "/output").create();
headline.exportFile(ExportFormat.INDESIGN_SNIPPET, File(work + "/output/headline.idms"));
var page = doc.pages[1];
var placed = [
    page.place(File(work + "/output/headline.idms"), [100, 300]),
    page.place(File(work + "/input/paged.idms")),
    page.place(File(work + "/input/indesign.idms"), [72, 500])
];
var out = [];
for (var k = 0; k < placed.length; k++) {
    var item = placed[k][0];
    out.push(placed[k].length + " " + item.constructor.name + " " + r(item.geometricBounds) + " " +
        String(item.parentStory.contents).substr(0, 21));
}
out;

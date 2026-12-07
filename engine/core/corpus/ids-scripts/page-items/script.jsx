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

// Conformance case (engine ADRs 1340 and 1341): every page-item kind added
// to a page with properties, read back by kind, class, page and parent;
// the collections' counts and InDesign's stacking order; a duplicate moved
// by an offset and removed; fill, stroke, visibility, lock and name; the
// arrangement. Bounds in points from the page origin, to a thousandth.
var work = app.scriptArgs.getValue("work");
var doc = app.open(File(work + "/input/rulers.idml"), false);
app.scriptPreferences.measurementUnit = MeasurementUnits.POINTS;
doc.viewPreferences.rulerOrigin = RulerOrigin.PAGE_ORIGIN;
function r(b) {
    var out = [];
    for (var i = 0; i < b.length; i++) out.push(Math.round(b[i] * 1000) / 1000);
    return out.join(",");
}
function labels(items) {
    var out = [];
    for (var i = 0; i < items.length; i++) out.push(items[i].label);
    return out.join(",");
}
var page = doc.pages[0];
var out = [];
var made = [
    page.rectangles.add({ geometricBounds: [400, 50, 450, 150], label: "r" }),
    page.ovals.add({ geometricBounds: [460, 50, 510, 150], label: "o" }),
    page.polygons.add({ geometricBounds: [520, 50, 570, 150], label: "pg" }),
    page.graphicLines.add({ geometricBounds: [580, 50, 580, 150], label: "l" }),
    page.textFrames.add({ geometricBounds: [400, 200, 450, 350], label: "t" })
];
for (var i = 0; i < made.length; i++) {
    var m = made[i];
    out.push(m.constructor.name + " " + m.label + " " + r(m.geometricBounds) + " " +
        m.parentPage.name + " " + m.parent.constructor.name + " " + m.isValid);
}
out.push("counts " + [page.rectangles.length, page.ovals.length, page.polygons.length,
    page.graphicLines.length, page.textFrames.length, page.pageItems.length,
    page.allPageItems.length, doc.pageItems.length, doc.allPageItems.length,
    doc.rectangles.length, doc.spreads[1].pageItems.length].join(","));
out.push("order " + labels(page.pageItems));
var kinds = [];
for (var k = 0; k < page.pageItems.length; k++) kinds.push(page.pageItems[k].constructor.name);
out.push("kinds " + kinds.join(","));
var copy = made[0].duplicate(undefined, [10, 20]);
out.push("copy " + copy.constructor.name + " " + copy.label + " " + r(copy.geometricBounds) + " " + page.rectangles.length);
copy.remove();
out.push("removed " + copy.isValid + " " + page.rectangles.length);
made[0].fillColor = doc.swatches.itemByName("Black");
made[0].strokeColor = "Black";
made[0].strokeWeight = 2;
out.push("paint " + made[0].fillColor.name + " " + made[0].strokeColor.name + " " +
    made[0].strokeWeight + " " + made[1].fillColor.name + " " + r(made[0].visibleBounds));
made[1].visible = false;
made[1].locked = true;
made[1].name = "named oval";
out.push("flags " + made[1].visible + " " + made[1].locked + " " + made[1].name + " " +
    page.ovals.itemByName("named oval").label);
made[1].locked = false;
made[0].bringToFront();
out.push("front " + labels(page.pageItems));
made[0].sendToBack();
out.push("back " + labels(page.pageItems));
made[0].rotationAngle = 30;
out.push("rotated " + r(made[0].geometricBounds) + " " + Math.round(made[0].rotationAngle * 1000) / 1000);
made[0].rotationAngle = 0;
out.push("unrotated " + r(made[0].geometricBounds) + " " + made[0].rotationAngle);
made[1].remove();
out.push("gone " + page.ovals.length + " " + page.pageItems.length);
out;

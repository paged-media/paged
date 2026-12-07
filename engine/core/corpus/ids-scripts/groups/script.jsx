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

// Conformance case (engine ADRs 1340 and 1341): a group of two items, its
// bounds, members and parents; moved by an offset and to a place, its
// members with it; nested in another group and ungrouped again. Bounds in
// points from the page origin, to a thousandth.
var work = app.scriptArgs.getValue("work");
var doc = app.open(File(work + "/input/rulers.idml"), false);
app.scriptPreferences.measurementUnit = MeasurementUnits.POINTS;
doc.viewPreferences.rulerOrigin = RulerOrigin.PAGE_ORIGIN;
function r(b) {
    var out = [];
    for (var i = 0; i < b.length; i++) out.push(Math.round(b[i] * 1000) / 1000);
    return out.join(",");
}
var page = doc.pages[0];
var out = [];
var a = page.rectangles.add({ geometricBounds: [400, 50, 450, 150], label: "a" });
var b = page.ovals.add({ geometricBounds: [460, 100, 520, 200], label: "b" });
var g = page.groups.add([a, b]);
out.push("group " + g.constructor.name + " " + r(g.geometricBounds) + " " + g.pageItems.length + " " +
    a.parent.constructor.name + " " + g.parent.constructor.name + " " + page.groups.length + " " +
    page.pageItems.length + " " + page.allPageItems.length + " " + g.parentPage.name);
g.move(undefined, [10, 20]);
out.push("moved " + r(g.geometricBounds) + " " + r(a.geometricBounds) + " " + r(b.geometricBounds));
g.move([0, 0]);
out.push("placed " + r(g.geometricBounds) + " " + r(a.geometricBounds) + " " + r(b.geometricBounds));
var c = page.rectangles.add({ geometricBounds: [300, 300, 350, 380], label: "c" });
var outer = page.groups.add([g, c]);
out.push("nested " + outer.allPageItems.length + " " + outer.pageItems.length + " " +
    g.parent.constructor.name + " " + r(outer.geometricBounds) + " " + page.groups.length);
outer.move(undefined, [5, 5]);
out.push("nestedMoved " + r(a.geometricBounds) + " " + r(b.geometricBounds) + " " + r(c.geometricBounds));
outer.ungroup();
out.push("ungrouped " + page.groups.length + " " + g.parent.constructor.name + " " + c.parent.constructor.name);
g.ungroup();
out.push("flat " + page.groups.length + " " + a.parent.constructor.name + " " + page.pageItems.length +
    " " + r(a.geometricBounds));
out;

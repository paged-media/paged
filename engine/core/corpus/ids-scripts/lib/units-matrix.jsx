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

// Conformance case (engine ADR 1342): the unit and ruler-origin matrix
// under the ruler origin the case's `origin` argument names. For the zero
// point at [0, 0] and moved to [10, 20] pt, and for every measurement unit
// (AUTO_VALUE twice: the rulers in millimetres across and inches down, and
// in ciceros), the geometricBounds and visibleBounds of a stroked rectangle
// on a single-page spread, on a left-hand and on a right-hand page, each
// page's bounds and the zero point are read; then, in points, millimetres
// and the rulers' units, an unstroked rectangle's bounds are written, it is
// moved to a place and by an offset, and resized, each read back. Numbers
// rounded to a hundredth (paged keeps geometry in single precision).
var work = app.scriptArgs.getValue("work");
var origin = app.scriptArgs.getValue("origin");
var doc = app.open(File(work + "/input/rulers.idml"), false);
var prefs = app.scriptPreferences;
var vp = doc.viewPreferences;
vp.rulerOrigin = RulerOrigin[origin];
function r(b) {
    var out = [];
    for (var i = 0; i < b.length; i++) out.push(Math.round(b[i] * 100) / 100);
    return out.join(",");
}
function labelled(name) {
    var items = doc.rectangles;
    for (var i = 0; i < items.length; i++) if (items[i].label === name) return items[i];
    return null;
}
var stroked = [labelled("p1"), labelled("p2"), labelled("p3")];
var plain = [labelled("q1"), labelled("q2"), labelled("q3")];
var units = ["POINTS", "PICAS", "INCHES", "INCHES_DECIMAL", "MILLIMETERS", "CENTIMETERS",
    "CICEROS", "AGATES", "PIXELS"];
var out = [];
var zeros = [[0, 0], [10, 20]];
for (var z = 0; z < zeros.length; z++) {
    prefs.measurementUnit = MeasurementUnits.POINTS;
    doc.zeroPoint = zeros[z];
    var runs = [];
    for (var u = 0; u < units.length; u++) runs.push([units[u], null, null]);
    runs.push(["AUTO_VALUE", "MILLIMETERS", "INCHES"]);
    runs.push(["AUTO_VALUE", "CICEROS", "CICEROS"]);
    for (var k = 0; k < runs.length; k++) {
        var run = runs[k];
        if (run[1] !== null) {
            vp.horizontalMeasurementUnits = MeasurementUnits[run[1]];
            vp.verticalMeasurementUnits = MeasurementUnits[run[2]];
            prefs.measurementUnit = AutoEnum.AUTO_VALUE;
        } else {
            prefs.measurementUnit = MeasurementUnits[run[0]];
        }
        var tag = "z" + z + " " + run[0] + (run[1] ? "/" + run[1] + "/" + run[2] : "");
        for (var i = 0; i < stroked.length; i++) {
            out.push(tag + " p" + (i + 1) + " g " + r(stroked[i].geometricBounds));
            out.push(tag + " p" + (i + 1) + " v " + r(stroked[i].visibleBounds));
        }
        for (var p = 0; p < doc.pages.length; p++) out.push(tag + " page" + (p + 1) + " " + r(doc.pages[p].bounds));
        out.push(tag + " zero " + r(doc.zeroPoint));
    }
    vp.horizontalMeasurementUnits = MeasurementUnits.POINTS;
    vp.verticalMeasurementUnits = MeasurementUnits.POINTS;
    var writes = [["POINTS", null], ["MILLIMETERS", null], ["AUTO_VALUE", "MILLIMETERS"]];
    for (var w = 0; w < writes.length; w++) {
        if (writes[w][1] !== null) {
            vp.horizontalMeasurementUnits = MeasurementUnits[writes[w][1]];
            vp.verticalMeasurementUnits = MeasurementUnits[writes[w][1]];
            prefs.measurementUnit = AutoEnum.AUTO_VALUE;
        } else {
            prefs.measurementUnit = MeasurementUnits[writes[w][0]];
        }
        var tag2 = "z" + z + " write " + writes[w][0];
        for (var j = 0; j < plain.length; j++) {
            var item = plain[j];
            var was = item.geometricBounds;
            item.geometricBounds = [was[0] + 1, was[1] + 2, was[2] + 3, was[3] + 4];
            out.push(tag2 + " q" + (j + 1) + " set " + r(item.geometricBounds));
            item.move([5, 6]);
            out.push(tag2 + " q" + (j + 1) + " moveTo " + r(item.geometricBounds));
            item.move(undefined, [1, 2]);
            out.push(tag2 + " q" + (j + 1) + " moveBy " + r(item.geometricBounds));
            item.resize(CoordinateSpaces.PASTEBOARD_COORDINATES, AnchorPoint.TOP_LEFT_ANCHOR,
                ResizeMethods.REPLACING_CURRENT_DIMENSIONS_WITH, [100, 50]);
            out.push(tag2 + " q" + (j + 1) + " resize " + r(item.geometricBounds));
            item.geometricBounds = was;
            out.push(tag2 + " q" + (j + 1) + " back " + r(item.geometricBounds));
        }
        prefs.measurementUnit = MeasurementUnits.POINTS;
        vp.horizontalMeasurementUnits = MeasurementUnits.POINTS;
        vp.verticalMeasurementUnits = MeasurementUnits.POINTS;
    }
}
prefs.measurementUnit = MeasurementUnits.POINTS;
doc.zeroPoint = [0, 0];
out;

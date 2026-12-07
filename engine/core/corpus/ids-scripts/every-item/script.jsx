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

// Conformance case (engine ADRs 1340 and 1341): every item of a collection
// read and written at once, a nested everyItem flattened, a range by index
// and by name, getElements, and properties read and written as a whole.
var work = app.scriptArgs.getValue("work");
var doc = app.open(File(work + "/input/rulers.idml"), false);
app.scriptPreferences.measurementUnit = MeasurementUnits.POINTS;
doc.viewPreferences.rulerOrigin = RulerOrigin.PAGE_ORIGIN;
function r(b) {
    var out = [];
    for (var i = 0; i < b.length; i++) out.push(Math.round(b[i] * 1000) / 1000);
    return out.join(",");
}
var out = [];
var rects = doc.rectangles;
var all = rects.everyItem();
out.push("labels " + all.label.join(","));
out.push("bounds " + all.geometricBounds.length + " " + all.geometricBounds[0].length);
all.strokeWeight = 1;
out.push("weights " + all.strokeWeight.join(","));
out.push("nested " + doc.pages.everyItem().rectangles.everyItem().label.join(","));
var range = doc.pages.itemByRange(0, 1);
out.push("range " + range.name.join(","));
out.push("rangeByName " + doc.pages.itemByRange("2", "3").name.join(","));
out.push("rangeItems " + rects.itemByRange(1, 3).label.join(","));
var els = all.getElements();
out.push("elements " + els.length + " " + els[0].constructor.name + " " + els[0].label);
var props = rects[0].properties;
out.push("props " + props.label + " " + r(props.geometricBounds) + " " + props.strokeWeight + " " +
    props.visible + " " + props.fillColor.name);
rects[0].properties = { label: "renamed", strokeWeight: 3, geometricBounds: [10, 20, 30, 40] };
out.push("set " + rects[0].label + " " + rects[0].strokeWeight + " " + r(rects[0].geometricBounds));
out.push("first " + rects.firstItem().label + " last " + rects.lastItem().label + " count " + rects.count());
out;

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

// Conformance case (engine ADR 1326): the script preferences' unit set to
// millimetres; every text frame's geometricBounds (rounded to a
// thousandth), then the frame labelled "headline" set to 20 x 80 mm at
// (20, 20) and read back. The state dump reads it in points.
app.scriptPreferences.measurementUnit = MeasurementUnits.MILLIMETERS;
var work = app.scriptArgs.getValue("work");
var doc = app.open(File(work + "/input/basic.idml"), false);
function rounded(b) {
    var out = [];
    for (var i = 0; i < b.length; i++) out.push(Math.round(b[i] * 1000) / 1000);
    return out;
}
var frames = doc.textFrames;
var out = [];
for (var i = 0; i < frames.length; i++) out.push(rounded(frames[i].geometricBounds));
for (var j = 0; j < frames.length; j++) {
    if (frames[j].label === "headline") {
        frames[j].geometricBounds = [20, 20, 40, 100];
        out.push(rounded(frames[j].geometricBounds));
    }
}
out.push(String(app.scriptPreferences.measurementUnit));
out;

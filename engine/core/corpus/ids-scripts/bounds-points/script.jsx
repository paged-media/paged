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

// Conformance case (engine ADR 1326): every text frame's geometricBounds
// in points ([y1, x1, y2, x2], rounded to a hundredth), then the frame
// labelled "body" moved and resized and its bounds read back.
app.scriptPreferences.measurementUnit = MeasurementUnits.POINTS;
var work = app.scriptArgs.getValue("work");
var doc = app.open(File(work + "/input/basic.idml"), false);
function rounded(b) {
    var out = [];
    for (var i = 0; i < b.length; i++) out.push(Math.round(b[i] * 100) / 100);
    return out;
}
var frames = doc.textFrames;
var out = [];
for (var i = 0; i < frames.length; i++) out.push(rounded(frames[i].geometricBounds));
for (var j = 0; j < frames.length; j++) {
    if (frames[j].label === "body") {
        frames[j].geometricBounds = [100, 100, 200, 300];
        out.push(rounded(frames[j].geometricBounds));
    }
}
out;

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

// Conformance case (engine ADRs 1340 and 1341): colours added (a CMYK spot,
// an RGB process), read back by name, model, space and value, applied as a
// fill by the swatch and by its name, None, and removed.
var work = app.scriptArgs.getValue("work");
var doc = app.open(File(work + "/input/basic.idml"), false);
var out = [];
var spot = doc.colors.add({ name: "Probe Spot", model: ColorModel.SPOT, space: ColorSpace.CMYK,
    colorValue: [0, 50, 100, 0] });
out.push("spot " + spot.name + " " + spot.model + " " + spot.space + " " + spot.colorValue.join(",") +
    " " + spot.constructor.name);
var rgb = doc.colors.add({ name: "Probe RGB", model: ColorModel.PROCESS, space: ColorSpace.RGB,
    colorValue: [255, 128, 0] });
out.push("rgb " + rgb.name + " " + rgb.model + " " + rgb.space + " " + rgb.colorValue.join(","));
var frame = doc.textFrames[0];
out.push("before " + frame.fillColor.name);
frame.fillColor = spot;
out.push("bySwatch " + frame.fillColor.name);
frame.fillColor = "Probe RGB";
out.push("byName " + frame.fillColor.name);
frame.fillColor = "None";
out.push("none " + frame.fillColor.name);
out.push("found " + doc.colors.itemByName("Probe Spot").isValid + " " + doc.swatches.itemByName("Black").name +
    " " + doc.colors.itemByName("No Such").isValid);
rgb.colorValue = [0, 0, 255];
out.push("value " + rgb.colorValue.join(","));
spot.remove();
out.push("removed " + doc.colors.itemByName("Probe Spot").isValid);
out;

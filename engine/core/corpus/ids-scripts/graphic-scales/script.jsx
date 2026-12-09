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

// Conformance case (engine ADR 1370): a picture placed into two frames on
// page 2, its scales read as placed and as fitted, written one axis at a
// time (absolute and relative), a frame's scales read, and two values that
// are no scale; page 2 exported as PDF and compared.
var work = app.scriptArgs.getValue("work");
var doc = app.open(File(work + "/input/basic.idml"), false);
app.scriptPreferences.measurementUnit = MeasurementUnits.POINTS;
function n(v) {
    return Math.round(v * 1000) / 1000;
}
function scales(o) {
    return [n(o.absoluteHorizontalScale), n(o.absoluteVerticalScale)].join(" ");
}
function relative(g) {
    return [n(g.horizontalScale), n(g.verticalScale)].join(" ");
}
var page = doc.pages[1];
var picture = File(work + "/input/pattern.png");
var out = [];
var a = page.rectangles.add({ geometricBounds: [230, 72, 430, 372] });
a.place(picture);
a.fit(FitOptions.PROPORTIONALLY);
var g = a.allGraphics[0];
out.push(scales(a) + " | " + scales(g) + " " + relative(g));
g.absoluteHorizontalScale = 50;
out.push(scales(g) + " " + relative(g));
g.absoluteVerticalScale = 120;
out.push(scales(g) + " " + relative(g));
g.horizontalScale = 100;
g.verticalScale = 80;
out.push(scales(g) + " " + relative(g));
var b = page.rectangles.add({ geometricBounds: [460, 72, 560, 372] });
b.place(picture);
b.fit(FitOptions.CONTENT_TO_FRAME);
var h = b.allGraphics[0];
out.push(scales(b) + " | " + scales(h) + " " + relative(h));
h.absoluteHorizontalScale = 100;
out.push(scales(h) + " " + relative(h));
try {
    h.absoluteHorizontalScale = "wide";
    out.push("set");
} catch (e) {
    out.push(e.number);
}
try {
    h.verticalScale = 0;
    out.push("set");
} catch (e) {
    out.push(e.number);
}
out.push(scales(h) + " " + relative(h));
Folder(work + "/output").create();
var target = File(work + "/output/scaled.pdf");
var preset = app.pdfExportPresets.item(app.scriptArgs.getValue("preset"));
app.pdfExportPreferences.pageRange = "2";
try {
    doc.exportFile(ExportFormat.PDF_TYPE, target, false, preset);
} finally {
    app.pdfExportPreferences.pageRange = PageRange.ALL_PAGES;
}
out.push(target.exists);
out;

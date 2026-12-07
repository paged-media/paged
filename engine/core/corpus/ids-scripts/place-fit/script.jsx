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

// Conformance case (engine ADRs 1340 and 1341): a picture placed into five
// frames on page 2 and each fitted another way (proportionally, filling
// proportionally, content to frame, centred, frame to content); the frames'
// bounds read, page 2 exported as PDF and compared.
var work = app.scriptArgs.getValue("work");
var doc = app.open(File(work + "/input/basic.idml"), false);
app.scriptPreferences.measurementUnit = MeasurementUnits.POINTS;
function r(b) {
    var out = [];
    for (var i = 0; i < b.length; i++) out.push(Math.round(b[i] * 1000) / 1000);
    return out.join(",");
}
var page = doc.pages[1];
var picture = File(work + "/input/pattern.png");
var fits = ["PROPORTIONALLY", "FILL_PROPORTIONALLY", "CONTENT_TO_FRAME", "CENTER_CONTENT", "FRAME_TO_CONTENT"];
var out = [];
for (var i = 0; i < fits.length; i++) {
    var top = 230 + i * 110;
    var frame = page.rectangles.add({ geometricBounds: [top, 72, top + 90, 300] });
    frame.place(picture);
    frame.fit(FitOptions[fits[i]]);
    out.push(fits[i] + " " + r(frame.geometricBounds) + " " + frame.constructor.name);
}
Folder(work + "/output").create();
var target = File(work + "/output/fitted.pdf");
var preset = app.pdfExportPresets.item(app.scriptArgs.getValue("preset"));
app.pdfExportPreferences.pageRange = "2";
try {
    doc.exportFile(ExportFormat.PDF_TYPE, target, false, preset);
} finally {
    app.pdfExportPreferences.pageRange = PageRange.ALL_PAGES;
}
out.push(target.exists);
out;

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

// Conformance case (engine ADR 1371): the corner effects of a rectangle and
// a text frame set one by one, through `properties` and in millimetres,
// read back; a number where an enumerator belongs (30477). The page as PDF.
var work = app.scriptArgs.getValue("work");
var doc = app.open(File(work + "/input/rulers.idml"), false);
app.scriptPreferences.measurementUnit = MeasurementUnits.POINTS;
doc.viewPreferences.rulerOrigin = RulerOrigin.PAGE_ORIGIN;
function r(n) {
    return Math.round(n * 1000) / 1000;
}
function corners(item) {
    return [
        String(item.topLeftCornerOption), r(item.topLeftCornerRadius),
        String(item.topRightCornerOption), r(item.topRightCornerRadius),
        String(item.bottomLeftCornerOption), r(item.bottomLeftCornerRadius),
        String(item.bottomRightCornerOption), r(item.bottomRightCornerRadius)
    ].join(" ");
}
var out = [];
var page = doc.pages[0];
var box = page.rectangles.add({ geometricBounds: [72, 72, 216, 288], fillColor: "Black", fillTint: 30 });
box.topLeftCornerOption = CornerOptions.ROUNDED_CORNER;
box.topLeftCornerRadius = 24;
box.topRightCornerOption = CornerOptions.BEVEL_CORNER;
box.topRightCornerRadius = 18;
box.bottomLeftCornerOption = CornerOptions.INSET_CORNER;
box.bottomLeftCornerRadius = 12;
box.bottomRightCornerOption = CornerOptions.INVERSE_ROUNDED_CORNER;
box.bottomRightCornerRadius = 30;
out.push(corners(box));
var frame = page.textFrames.add({ geometricBounds: [288, 72, 432, 288], contents: "Rounded" });
// In the face the case brings, not the template's default (Minion Pro).
frame.texts[0].appliedFont = "Open Sans\tRegular";
frame.properties = {
    topLeftCornerOption: CornerOptions.ROUNDED_CORNER,
    topRightCornerOption: CornerOptions.ROUNDED_CORNER,
    bottomLeftCornerOption: CornerOptions.ROUNDED_CORNER,
    bottomRightCornerOption: CornerOptions.ROUNDED_CORNER,
    topLeftCornerRadius: 9,
    topRightCornerRadius: 9,
    bottomLeftCornerRadius: 9,
    bottomRightCornerRadius: 9
};
out.push(corners(frame));
app.scriptPreferences.measurementUnit = MeasurementUnits.MILLIMETERS;
box.bottomLeftCornerRadius = 5;
out.push(r(box.bottomLeftCornerRadius));
app.scriptPreferences.measurementUnit = MeasurementUnits.POINTS;
out.push(r(box.bottomLeftCornerRadius));
box.bottomLeftCornerOption = CornerOptions.NONE;
out.push(String(box.bottomLeftCornerOption));
try {
    box.topRightCornerOption = 3;
    out.push("set");
} catch (e) {
    out.push(e.number);
}
out.push(String(box.topRightCornerOption));
Folder(work + "/output").create();
var target = File(work + "/output/corners.pdf");
var preset = app.pdfExportPresets.item(app.scriptArgs.getValue("preset"));
app.pdfExportPreferences.pageRange = "1";
try {
    doc.exportFile(ExportFormat.PDF_TYPE, target, false, preset);
} finally {
    app.pdfExportPreferences.pageRange = PageRange.ALL_PAGES;
}
out.push(target.exists);
out;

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

// Conformance case (engine ADR 1359): the application's PDF export
// preferences set in millimetres, read back, exported with, and restored.
// The settings an earlier export through a preset left are set first.
var work = app.scriptArgs.getValue("work");
var doc = app.open(File(work + "/input/basic.idml"), false);
Folder(work + "/output").create();
var target = File(work + "/output/marks.pdf");
var p = app.pdfExportPreferences;
var names = ["cropMarks", "pageMarksOffset", "useDocumentBleedWithPDF", "bleedTop",
    "bleedBottom", "bleedInside", "bleedOutside", "standardsCompliance", "pdfColorSpace",
    "acrobatCompatibility"];
var keep = [];
var read;
function mm(n) {
    return Math.round(n * 1000) / 1000;
}
app.scriptPreferences.measurementUnit = MeasurementUnits.POINTS;
for (var i = 0; i < names.length; i++) keep.push(p[names[i]]);
try {
    p.standardsCompliance = PDFXStandards.NONE;
    p.pdfColorSpace = PDFColorSpace.UNCHANGED_COLOR_SPACE;
    p.acrobatCompatibility = AcrobatCompatibility.ACROBAT_5;
    app.scriptPreferences.measurementUnit = MeasurementUnits.MILLIMETERS;
    p.cropMarks = true;
    p.pageMarksOffset = 3;
    p.useDocumentBleedWithPDF = false;
    p.bleedTop = 5;
    p.bleedBottom = 5;
    p.bleedInside = 5;
    p.bleedOutside = 5;
    p.pageRange = "1";
    read = [p.cropMarks, mm(p.pageMarksOffset), mm(p.bleedTop), p.useDocumentBleedWithPDF];
    doc.exportFile(ExportFormat.PDF_TYPE, target, false);
} finally {
    app.scriptPreferences.measurementUnit = MeasurementUnits.POINTS;
    for (var j = 0; j < names.length; j++) p[names[j]] = keep[j];
    p.pageRange = PageRange.ALL_PAGES;
    app.scriptPreferences.measurementUnit = AutoEnum.AUTO_VALUE;
}
[read, target.exists];

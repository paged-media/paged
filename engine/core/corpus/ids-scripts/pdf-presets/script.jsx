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

// Conformance case (engine ADR 1359): each built-in PDF preset's
// settings, and a length read in points and in millimetres.
var names = app.scriptArgs.getValue("presets").split("|");
var members = ["acrobatCompatibility", "standardsCompliance", "pdfColorSpace",
    "colorBitmapSampling", "colorBitmapSamplingDPI", "thresholdToCompressColor",
    "colorBitmapCompression", "colorBitmapQuality", "grayscaleBitmapSamplingDPI",
    "monochromeBitmapSamplingDPI", "monochromeBitmapCompression", "subsetFontsBelow",
    "cropMarks", "useDocumentBleedWithPDF", "includeStructure", "optimizePDF",
    "exportReaderSpreads", "outputCondition"];
function row(p) {
    var out = [p.isValid];
    for (var i = 0; i < members.length; i++) out.push(String(p[members[i]]));
    out.push(Math.round(p.pageMarksOffset * 1000) / 1000);
    return out;
}
var rows = [];
app.scriptPreferences.measurementUnit = MeasurementUnits.POINTS;
try {
    for (var i = 0; i < names.length; i++) rows.push(row(app.pdfExportPresets.item(names[i])));
    app.scriptPreferences.measurementUnit = MeasurementUnits.MILLIMETERS;
    rows.push(Math.round(app.pdfExportPresets.item(names[0]).pageMarksOffset * 1000) / 1000);
} finally {
    app.scriptPreferences.measurementUnit = AutoEnum.AUTO_VALUE;
}
rows.push(app.pdfExportPresets.item("[Nope]").isValid);
rows;

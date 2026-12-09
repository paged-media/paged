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

// Conformance case (engine ADR 1359): a .joboptions file imported as a
// PDF preset, read, exported through, and removed.
var work = app.scriptArgs.getValue("work");
app.importFile(ExportPresetFormat.PDF_EXPORT_PRESETS_FORMAT,
    File(work + "/input/case-preset.joboptions"));
var p = app.pdfExportPresets.item("case-preset");
var out = [];
try {
    app.scriptPreferences.measurementUnit = MeasurementUnits.POINTS;
    out.push([p.isValid, String(p.acrobatCompatibility), String(p.standardsCompliance),
        p.colorBitmapSamplingDPI, String(p.colorBitmapQuality), p.cropMarks,
        p.includeStructure, p.pageMarksOffset]);
    var doc = app.open(File(work + "/input/basic.idml"), false);
    Folder(work + "/output").create();
    var target = File(work + "/output/preset.pdf");
    doc.exportFile(ExportFormat.PDF_TYPE, target, false, p);
    out.push(target.exists);
} finally {
    app.scriptPreferences.measurementUnit = AutoEnum.AUTO_VALUE;
    if (p.isValid) p.remove();
}
out.push(app.pdfExportPresets.item("case-preset").isValid);
out;

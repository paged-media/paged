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

// Conformance case (engine ADR 1359): export page 2 as PNG at 72, 150 and
// 300 ppi, every page, and the second spread of a new document of three
// facing 400 x 600 pt pages (800 pt wide). The script answers each
// image's pixel size; the preferences are restored after.
var work = app.scriptArgs.getValue("work");
var doc = app.open(File(work + "/input/basic.idml"), false);
Folder(work + "/output").create();

// A PNG's or a JPEG's pixel size, "width x height", from its header.
function pixels(file) {
    file.encoding = "BINARY";
    file.open("r");
    var b = file.read();
    file.close();
    function at(i) {
        return b.charCodeAt(i);
    }
    if (b.substr(1, 3) === "PNG") {
        var w = ((at(16) * 256 + at(17)) * 256 + at(18)) * 256 + at(19);
        var h = ((at(20) * 256 + at(21)) * 256 + at(22)) * 256 + at(23);
        return w + "x" + h;
    }
    var i = 2;
    while (i + 9 < b.length) {
        var marker = at(i + 1);
        if (marker >= 0xc0 && marker <= 0xc3) {
            return at(i + 7) * 256 + at(i + 8) + "x" + (at(i + 5) * 256 + at(i + 6));
        }
        i += 2 + at(i + 2) * 256 + at(i + 3);
    }
    return "no header";
}

var p = app.pngExportPreferences;
var result = [];
var made = null;
app.scriptPreferences.measurementUnit = MeasurementUnits.POINTS;
try {
    p.pngExportRange = ExportRangeOrAllPages.EXPORT_RANGE;
    p.pageString = "2";
    var dpi = [72, 150, 300];
    for (var i = 0; i < dpi.length; i++) {
        p.exportResolution = dpi[i];
        var f = File(work + "/output/page2-" + dpi[i] + ".png");
        doc.exportFile(ExportFormat.PNG_FORMAT, f);
        result.push(f.name + " " + pixels(f));
    }
    p.pngExportRange = ExportRangeOrAllPages.EXPORT_ALL;
    p.exportResolution = 72;
    doc.exportFile(ExportFormat.PNG_FORMAT, File(work + "/output/all.png"));
    result.push(pixels(File(work + "/output/all.png")), pixels(File(work + "/output/all2.png")));
    made = app.documents.add(false);
    made.documentPreferences.facingPages = true;
    made.documentPreferences.pageWidth = 400;
    made.documentPreferences.pageHeight = 600;
    made.documentPreferences.pagesPerDocument = 3;
    p.exportingSpread = true;
    p.pngExportRange = ExportRangeOrAllPages.EXPORT_RANGE;
    p.pageString = "2";
    for (var j = 0; j < dpi.length; j++) {
        p.exportResolution = dpi[j];
        var s = File(work + "/output/spread-" + dpi[j] + ".png");
        made.exportFile(ExportFormat.PNG_FORMAT, s);
        result.push(s.name + " " + pixels(s));
    }
    result.push(String(p.pngQuality));
} finally {
    if (made !== null) made.close(SaveOptions.NO);
    p.exportingSpread = false;
    p.pngExportRange = ExportRangeOrAllPages.EXPORT_ALL;
    p.pageString = "";
    p.exportResolution = 72;
    app.scriptPreferences.measurementUnit = AutoEnum.AUTO_VALUE;
}
result;

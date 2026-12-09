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

// Conformance case (engine ADR 1359): export page 2 as JPEG at 72, 150 and
// 300 ppi, then every page (InDesign writes the first page at the path and
// numbers the others, and adds the extension a path lacks). The script
// answers each image's pixel size; the preferences are restored after.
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

var p = app.jpegExportPreferences;
var result = [];
try {
    p.jpegExportRange = ExportRangeOrAllPages.EXPORT_RANGE;
    p.pageString = "2";
    var dpi = [72, 150, 300];
    for (var i = 0; i < dpi.length; i++) {
        p.exportResolution = dpi[i];
        var f = File(work + "/output/page2-" + dpi[i] + ".jpg");
        doc.exportFile(ExportFormat.JPG, f);
        result.push(f.name + " " + pixels(f));
    }
    p.jpegExportRange = ExportRangeOrAllPages.EXPORT_ALL;
    p.exportResolution = 72;
    p.jpegQuality = JPEGOptionsQuality.LOW;
    doc.exportFile(ExportFormat.JPG, File(work + "/output/all.jpg"));
    result.push(pixels(File(work + "/output/all.jpg")), pixels(File(work + "/output/all2.jpg")));
    doc.exportFile(ExportFormat.JPG, File(work + "/output/bare"));
    result.push(File(work + "/output/bare.jpg").exists, File(work + "/output/bare2.jpg").exists);
    result.push(String(p.jpegQuality), p.exportResolution);
} finally {
    p.jpegExportRange = ExportRangeOrAllPages.EXPORT_ALL;
    p.pageString = "";
    p.exportResolution = 150;
    p.jpegQuality = JPEGOptionsQuality.MAXIMUM;
}
result;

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

// Engine ADR 1378 — every page of each document as a JPEG at each
// resolution, through the application's JPEG preferences: maximum quality,
// RGB, anti-aliased, no bleed, no simulated overprint. One file per page,
// `<doc>-<ppi>-<page>.jpg`. The same script runs in InDesign
// (run-jpeg.sh) and in paged's adapter (the lane in the conformance test).
var dir = app.scriptArgs.getValue("dir");
var out = app.scriptArgs.getValue("out");
var docs = app.scriptArgs.getValue("docs").split("|");
var ppis = app.scriptArgs.getValue("ppis").split("|");
var lines = [];
Folder(out).create();
var p = app.jpegExportPreferences;
try {
    p.jpegQuality = JPEGOptionsQuality.MAXIMUM;
    p.jpegColorSpace = JpegColorSpaceEnum.RGB;
    p.antiAlias = true;
    p.useDocumentBleeds = false;
    p.simulateOverprint = false;
    p.embedColorProfile = true;
    p.exportingSpread = false;
    p.jpegExportRange = ExportRangeOrAllPages.EXPORT_RANGE;
    for (var i = 0; i < docs.length; i++) {
        var doc = null;
        try {
            doc = app.open(File(dir + "/" + docs[i] + ".idml"), false);
            for (var k = 0; k < doc.pages.length; k++) {
                p.pageString = doc.pages[k].name;
                for (var j = 0; j < ppis.length; j++) {
                    p.exportResolution = Number(ppis[j]);
                    var stem = docs[i] + "-" + ppis[j] + "-" + (k + 1);
                    try {
                        doc.exportFile(ExportFormat.JPG, File(out + "/" + stem + ".jpg"));
                        lines.push(stem + " ok");
                    } catch (e) {
                        lines.push(stem + " failed: " + e);
                    }
                }
            }
        } catch (e) {
            lines.push(docs[i] + " failed: " + e);
        }
        if (doc !== null) {
            doc.close(SaveOptions.NO);
        }
    }
} finally {
    p.jpegExportRange = ExportRangeOrAllPages.EXPORT_ALL;
    p.pageString = "";
    p.exportResolution = 150;
    p.embedColorProfile = false;
}
lines.join("\n");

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

// Engine ADR 1359 — export the documents a folder holds through each of
// the PDF presets the `presets` script argument names ("key=name|…"), the
// oracle of paged's export through InDesign's presets. The same script runs
// in paged's adapter, so both sides export with the same calls. Through
// scripting/run-script.sh:
//
//   run-script.sh export-presets.jsx dir=<folder> out=<folder> docs="a|b" presets="hqp=[…]|…"
//
// Writes <out>/<doc>-<key>.pdf and returns one line per export: "<doc>-<key>
// ok" or "<doc>-<key> failed: <error>".
var dir = app.scriptArgs.getValue("dir");
var out = app.scriptArgs.getValue("out");
var docs = app.scriptArgs.getValue("docs").split("|");
var presets = app.scriptArgs.getValue("presets").split("|");
var lines = [];
Folder(out).create();
for (var i = 0; i < docs.length; i++) {
    var doc = null;
    try {
        doc = app.open(File(dir + "/" + docs[i] + ".idml"), false);
        for (var j = 0; j < presets.length; j++) {
            var key = presets[j].split("=")[0];
            var name = presets[j].substring(key.length + 1);
            var stem = docs[i] + "-" + key;
            try {
                doc.exportFile(ExportFormat.PDF_TYPE, File(out + "/" + stem + ".pdf"), false,
                    app.pdfExportPresets.item(name));
                lines.push(stem + " ok");
            } catch (e) {
                lines.push(stem + " failed: " + e);
            }
        }
    } catch (e) {
        lines.push(docs[i] + " failed: " + e);
    }
    if (doc !== null) {
        doc.close(SaveOptions.NO);
    }
}
lines.join("\n");

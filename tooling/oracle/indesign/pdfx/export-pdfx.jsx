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

// Engine ADR 1336 — export every IDML of a folder through one of
// InDesign's PDF/X presets (named by the `preset` script argument; the
// PDF/X presets keep their names in every locale), the oracle of paged's
// PDF/X-1a and X-3 export. Run through scripting/run-script.sh:
//
//   run-script.sh export-pdfx.jsx dir=<folder> out=<folder> preset="[PDF/X-1a:2001]"
//
// Writes <out>/<stem>.pdf per IDML and returns one line per file:
// "<stem> ok" or "<stem> failed: <error>".
var dir = Folder(app.scriptArgs.getValue("dir"));
var out = Folder(app.scriptArgs.getValue("out"));
var presetName = app.scriptArgs.getValue("preset");
var preset = app.pdfExportPresets.itemByName(presetName);
var lines = [];
if (!preset.isValid) {
    lines.push("no preset " + presetName);
} else {
    out.create();
    app.scriptPreferences.userInteractionLevel = UserInteractionLevels.NEVER_INTERACT;
    var files = dir.getFiles("*.idml");
    for (var i = 0; i < files.length; i++) {
        var stem = files[i].name.replace(/\.idml$/i, "");
        var doc = null;
        try {
            doc = app.open(files[i], false);
            doc.exportFile(ExportFormat.PDF_TYPE, File(out.fsName + "/" + stem + ".pdf"), false, preset);
            lines.push(stem + " ok");
        } catch (e) {
            lines.push(stem + " failed: " + e);
        }
        if (doc !== null) {
            doc.close(SaveOptions.NO);
        }
    }
}
lines.join("\n");

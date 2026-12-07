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

// Conformance case (engine ADR 1354): the template packaged for print
// (copying fonts and links, an IDML, a report, no PDF) into a new folder;
// whether it was written, holds an IDML and the document's fonts; then the
// folder removed.
var work = app.scriptArgs.getValue("work");
var doc = app.open(File(work + "/input/basic.idml"), false);
var folder = Folder(work + "/output/package");
folder.create();
var ok = doc.packageForPrint(folder, true, true, false, false, true, true, true, true, false);
var idml = false;
var fonts = false;
var files = folder.getFiles();
for (var i = 0; i < files.length; i++) {
    var name = decodeURI(files[i].name);
    if (/\.idml$/.test(name)) idml = true;
    if (name === "Document fonts") fonts = true;
}
function clear(dir) {
    var entries = dir.getFiles();
    for (var k = 0; k < entries.length; k++) {
        if (entries[k] instanceof Folder) clear(entries[k]);
        else entries[k].remove();
    }
    dir.remove();
}
clear(Folder(work + "/output"));
[ok, idml, fonts, Folder(work + "/output").exists];

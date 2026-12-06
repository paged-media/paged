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

// Conformance case (engine ADR 1326): export page 2 as PDF through the
// preset a script argument names; the page range is an application
// preference, restored after.
var work = app.scriptArgs.getValue("work");
var doc = app.open(File(work + "/input/basic.idml"), false);
Folder(work + "/output").create();
var target = File(work + "/output/page2.pdf");
var preset = app.pdfExportPresets.item(app.scriptArgs.getValue("preset"));
app.pdfExportPreferences.pageRange = "2";
try {
    doc.exportFile(ExportFormat.PDF_TYPE, target, false, preset);
} finally {
    app.pdfExportPreferences.pageRange = PageRange.ALL_PAGES;
}
[target.exists, target.length > 0];

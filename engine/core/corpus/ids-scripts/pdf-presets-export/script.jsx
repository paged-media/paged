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

// Conformance case (engine ADR 1359): one document exported through two
// built-in presets, each named by a script argument; the last one's settings
// are the application's PDF export preferences after.
var work = app.scriptArgs.getValue("work");
var doc = app.open(File(work + "/input/basic.idml"), false);
Folder(work + "/output").create();
var press = File(work + "/output/press.pdf");
var small = File(work + "/output/small.pdf");
doc.exportFile(ExportFormat.PDF_TYPE, press, false, app.scriptArgs.getValue("press"));
doc.exportFile(ExportFormat.PDF_TYPE, small, false,
    app.pdfExportPresets.item(app.scriptArgs.getValue("small")));
var p = app.pdfExportPreferences;
[press.exists, small.exists, String(p.acrobatCompatibility), p.colorBitmapSamplingDPI,
    String(p.pdfColorSpace), p.includeStructure];

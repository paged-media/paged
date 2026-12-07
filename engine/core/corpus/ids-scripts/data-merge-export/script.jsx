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

// Conformance case (engine ADR 1354): the merge's options read as a new
// document has them, then record 3 alone merged one record per page and
// exported straight to PDF through a preset, no document left open.
var work = app.scriptArgs.getValue("work");
var doc = app.open(File(work + "/input/template.idml"), false);
var dm = doc.dataMergeProperties;
dm.selectDataSource(File(work + "/input/data.csv"));
var options = doc.dataMergeOptions;
var read = [
    options.fittingOption === Fitting.PROPORTIONAL,
    options.centerImage,
    options.linkImages,
    options.removeBlankLines,
    options.createNewDocument
];
options.removeBlankLines = true;
var pref = dm.dataMergePreferences;
pref.recordSelection = RecordSelection.ONE_RECORD;
pref.recordNumber = 3;
pref.recordsPerPage = RecordsPerPage.SINGLE_RECORD;
Folder(work + "/output").create();
var target = File(work + "/output/merged.pdf");
dm.exportFile(target, app.pdfExportPresets.item(app.scriptArgs.getValue("preset")));
read.concat([options.removeBlankLines, pref.recordNumber, app.documents.length, target.exists]);

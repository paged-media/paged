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

// Conformance case (engine ADR 1354): a data source selected, records 2-6
// merged as a Multiple Record layout (rows first, 12 pt between rows, 18 pt
// between columns) into a new document; the new document's page count and
// every merged frame's text, sorted.
var work = app.scriptArgs.getValue("work");
var doc = app.open(File(work + "/input/template.idml"), false);
app.scriptPreferences.measurementUnit = MeasurementUnits.POINTS;
var before = app.documents.length;
var dm = doc.dataMergeProperties;
dm.selectDataSource(File(work + "/input/data.csv"));
var pref = dm.dataMergePreferences;
pref.recordSelection = RecordSelection.RANGE;
pref.recordRange = "2-6";
pref.recordsPerPage = RecordsPerPage.MULTIPLE_RECORD;
pref.arrangeBy = ArrangeBy.ROWS_FIRST;
pref.rowSpacing = 12;
pref.columnSpacing = 18;
pref.topMargin = 36;
pref.leftMargin = 36;
pref.bottomMargin = 36;
pref.rightMargin = 36;
dm.mergeRecords();
var merged = null;
for (var i = 0; i < app.documents.length; i++) {
    if (app.documents[i].id !== doc.id) merged = app.documents[i];
}
var texts = [];
for (var p = 0; p < merged.pages.length; p++) {
    var frames = merged.pages[p].textFrames;
    for (var f = 0; f < frames.length; f++) {
        texts.push(p + ":" + String(frames[f].contents).replace(/\r/g, "/"));
    }
}
texts.sort();
[app.documents.length - before, merged.pages.length, texts.join("|")];

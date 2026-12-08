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

// Conformance case (engine ADR 1349): a table added at a story's end, its
// rows, columns and cells, a cell's contents, cells merged and unmerged,
// the table removed again (InDesign has a character for a table that
// paged's text has not, so the story is compared without it).
var work = app.scriptArgs.getValue("work");
var doc = app.open(File(work + "/input/basic.idml"), false);
function byLabel(label) {
    for (var i = 0; i < doc.textFrames.length; i++) {
        if (doc.textFrames[i].label === label) return doc.textFrames[i];
    }
    return null;
}
var s = byLabel("body").parentStory;
var out = [];
var t = s.insertionPoints[-1].tables.add({ bodyRowCount: 2, columnCount: 3 });
out.push(s.tables.length, t.rows.length, t.columns.length, t.cells.length, t.bodyRowCount, t.columnCount);
t.cells[1].contents = "B1";
t.cells[5].contents = "Last";
out.push(t.cells[1].contents, t.cells[5].contents, t.rows[1].cells.length, t.columns[2].cells[1].contents);
t.cells[0].merge(t.cells[1]);
out.push(t.cells.length, t.cells[0].columnSpan, t.cells[0].contents);
t.cells[0].unmerge();
out.push(t.cells.length, t.cells[0].columnSpan);
t.remove();
out.push(s.tables.length);
out;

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

// A census fixture: one ES3 script that uses every facility the census
// flags and the parser reads (E4X and compiled scripts have fixtures of
// their own).
#target "InDesign"
#targetengine "census"
#include "library.jsxinc"
//@include "library.jsxinc"

var HELP = '''
A multi-line string, as ExtendScript writes it.
''';

function main() {
    var doc = app.activeDocument;
    var picked = app.selection;
    var job = app.scriptArgs.getValue("job");
    $.writeln("job " + job);

    var folder = Folder.temp;
    var out = new File(folder.fsName + "/out.pdf");
    var gutter = new UnitValue(3, "mm").as("pt");

    var frame = doc.pages[0].textFrames.add();
    frame.geometricBounds = [0, 0, 100, gutter];
    frame.contents = "Hello";
    frame.label += " seen";
    doc.pages[0].place(new File(folder.fsName + "/image.tif"));

    app.findGrepPreferences = NothingEnum.NOTHING;
    app.findGrepPreferences.findWhat = "\\d+";
    var hits = doc.findGrep();
    app.findTextPreferences.findWhat = "x";
    doc.changeText();

    doc.dataMergeProperties.mergeRecords();
    doc.exportFile(ExportFormat.PDF_TYPE, out, false, app.pdfExportPresets.item(0));

    var w = new Window("dialog", "Census");
    w.add("button", undefined, "OK");
    var sock = new Socket();
    var x = new XML("<a/>");
    return hits.length + picked.length;
}

app.doScript(main, ScriptLanguage.JAVASCRIPT, undefined, UndoModes.ENTIRE_SCRIPT, "Census");
app.doScript("main()");

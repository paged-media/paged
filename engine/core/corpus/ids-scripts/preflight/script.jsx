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

// Conformance case (engine ADR 1354): the template preflighted with the
// application's first profile ([Basic]); then page 2's frame overset and
// preflighted again. Each run's result (its first words and the number of
// errors it counts) and the shape of the rows it lists: the rows' text is
// in the application's language, their numbers and types are not. The
// frame's text is set back at the end.
var work = app.scriptArgs.getValue("work");
var doc = app.open(File(work + "/input/basic.idml"), false);
var profile = app.preflightProfiles.item(0);
function check() {
    var process = app.preflightProcesses.add(doc, profile);
    process.waitForProcess();
    var text = String(process.processResults);
    var count = /\((\d+)\)/.exec(text);
    var rows = process.aggregatedResults[2];
    var shape = [];
    for (var r = 0; r < rows.length; r++) {
        var cells = [];
        for (var c = 0; c < rows[r].length; c++) {
            var cell = rows[r][c];
            cells.push(typeof cell === "number" ? cell : typeof cell);
        }
        shape.push(cells.join(","));
    }
    process.remove();
    return [text.split(/[\r\n]/)[0].split(" (")[0], count ? Number(count[1]) : 0, shape.join("|")];
}
var clean = check();
var words = [];
for (var i = 0; i < 400; i++) words.push("overset");
doc.pages[1].textFrames[0].contents = words.join(" ");
var overset = check();
// The story's text as it was: the state compares what is left (an
// overset frame's contents are only the text it shows).
doc.pages[1].textFrames[0].parentStory.contents = "Page two text.";
clean.concat(overset);

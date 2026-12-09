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

// Conformance case (engine ADR 1359): doScript calls a function with
// withArguments as its one argument (the array), runs source text and a
// file with withArguments as the one item of `arguments`, takes every undo
// mode, and answers an
// undo mode or a language that is no enumerator, and a missing file, with
// InDesign's errors.
var work = app.scriptArgs.getValue("work");
var result = [];
result.push(
    app.doScript(
        function (x, y) {
            return String(x) + String(y);
        },
        ScriptLanguage.JAVASCRIPT,
        [2, 3]
    )
);
result.push(app.doScript("typeof arguments + arguments.length", ScriptLanguage.JAVASCRIPT, [1]));
result.push(app.doScript(File(work + "/input/called.jsx"), ScriptLanguage.JAVASCRIPT, [1, 2]));
var modes = [UndoModes.AUTO_UNDO, UndoModes.ENTIRE_SCRIPT, UndoModes.FAST_ENTIRE_SCRIPT, UndoModes.SCRIPT_REQUEST];
for (var i = 0; i < modes.length; i++) {
    result.push(app.doScript("'mode " + i + "'", ScriptLanguage.JAVASCRIPT, undefined, modes[i], "case step"));
}
try {
    app.doScript("1", ScriptLanguage.JAVASCRIPT, [], 12);
    result.push("no error");
} catch (e) {
    result.push(e.number);
}
try {
    app.doScript("1", 12345);
    result.push("no error");
} catch (e) {
    result.push(e.number);
}
try {
    app.doScript(File(work + "/input/none.jsx"));
    result.push("no error");
} catch (e) {
    result.push(e.number);
}
result;

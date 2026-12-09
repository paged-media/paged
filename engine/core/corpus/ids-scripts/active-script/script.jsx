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

// Conformance case (engine ADR 1370): `app.activeScript`, the file of the
// script running (the recorder runs a case through a shim, so the names are
// compared by their form), and ExtendScript's `description` of an error.
function shape(f) {
    try {
        return f();
    } catch (e) {
        return ["error", e.number];
    }
}
var me = app.activeScript;
var helper = File(me.parent.fsName + "/active-script-helper.jsx");
helper.open("w");
helper.write("app.activeScript.name");
helper.close();
var caught;
try {
    undefinedThing.x;
} catch (e) {
    caught = e;
}
var made = new Error("boom");
made.description = "changed";
var answers = [
    me instanceof File,
    me.exists,
    /\.jsx$/.test(me.name),
    me.parent instanceof Folder,
    app.activeScript === app.activeScript,
    shape(function () {
        return app.doScript("app.activeScript.name", ScriptLanguage.JAVASCRIPT);
    }),
    shape(function () {
        return app.doScript(helper, ScriptLanguage.JAVASCRIPT);
    }),
    shape(function () {
        return app.doScript(function () {
            return /\.jsx$/.test(app.activeScript.name);
        });
    }),
    shape(function () {
        app.activeScript = helper;
        return "written";
    }),
    caught.description === caught.message,
    caught.description,
    made.message,
    made.description
];
helper.remove();
answers;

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

// Conformance case (engine ADR 1326): the script arguments a client sent,
// a value set by the script, a value that is not a string refused, and the
// completion value of an if statement (its branch's value).
var a = app.scriptArgs;
var seen = [a.getValue("job"), a.isDefined("mode"), a.isDefined("nope"), a.getValue("nope"),
    a.getValue("text"), a.getValue("empty"), a.isDefined("empty")];
a.setValue("status", "done");
try {
    a.setValue("job", 7);
} catch (e) {
    seen.push(e.number);
}
a.setValue("job", "43");
seen.push(a.getValue("job"), a.getValue("status"));
if (a.isDefined("status")) {
    seen.join("|");
} else {
    "no status";
}

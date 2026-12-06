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

// Conformance case (engine ADR 1326): errors as a catch block receives
// them. Each shape is [number, name, message, line]; the last two errors'
// messages are the engine's own words, so only their number and name are
// kept.
function shape(f) {
    try {
        f();
        return null;
    } catch (e) {
        return [e.number, e.name, e.message, e.line];
    }
}
function kind(f) {
    try {
        f();
        return null;
    } catch (e) {
        return [e.number, e.name];
    }
}
var shapes = [
    shape(function () { return pagedUndefinedName + 1; }),
    shape(function () { var o; return o.x; }),
    shape(function () { var o = {}; return o.missing(); }),
    shape(function () { var n = 1; return new n(); }),
    shape(function () { throw new Error("own message"); }),
    shape(function () { $.version = "9"; }),
    shape(function () { $.evalFile(File("/paged-missing-script.jsx")); }),
    kind(function () { return new Array(-1); }),
    kind(function () { return decodeURIComponent("%"); })
];
var fileOf;
try {
    pagedAnotherUndefinedName;
} catch (e) {
    fileOf = [e.fileName.replace(/^.*\//, ""), e.line, String(e), e instanceof TypeError];
}
shapes.push(fileOf);
shapes;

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

// Conformance case (engine ADR 1326): what reaches the console, line by
// line, and what $ answers. Ends with an if statement whose branch is the
// completion value.
$.writeln("one");
$.write("t", "wo");
$.write(" more\nthree");
$.writeln();
app.consoleout("from consoleout");
$.writeln(1, true, null);
$.write("tail");
var facts = [typeof $.global, $.global === this, $.level, $.engineName, typeof $.os,
    typeof $.version, typeof $.build, String($), typeof $.hiresTimer, typeof $.sleep(1),
    $.getenv("PAGED_SURELY_UNSET"), $.fileName.replace(/^.*\//, ""), $.line];
if (facts.length > 0) {
    facts;
}

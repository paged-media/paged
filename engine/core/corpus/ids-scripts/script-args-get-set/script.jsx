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

// Conformance case (engine ADR 1364): ScriptArg's get and set, the names a
// cloud capability script reads its one argument with, answer as getValue
// and setValue do. ES3, ASCII.
var a = app.scriptArgs;
var text = a.get("parameters");
var seen = [text === a.getValue("parameters"), text.length, a.get("nope") === ""];
a.set("status", "done");
seen.push(a.getValue("status"), a.get("status"), a.isDefined("status"));
a.setValue("status", "again");
seen.push(a.get("status"));
seen.join("|");

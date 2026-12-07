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

// Conformance case (engine ADR 1343): labels under keys of the script's own
// on a text frame, a page and the document; a missing key reads ""; an
// empty value removes the label; a number is refused.
var work = app.scriptArgs.getValue("work");
var doc = app.open(File(work + "/input/basic.idml"), false);
var out = [];
var frame = doc.textFrames[0];
var page = doc.pages[0];
frame.insertLabel("job", "4711");
page.insertLabel("note", "first page");
doc.insertLabel("client", "ACME");
out.push(frame.extractLabel("job"));
out.push(page.extractLabel("note"));
out.push(doc.extractLabel("client"));
out.push(frame.extractLabel("missing") === "");
out.push(frame.label);
frame.insertLabel("job", "");
out.push("[" + frame.extractLabel("job") + "]");
try {
    frame.insertLabel("n", 5);
    out.push("taken");
} catch (e) {
    out.push(e.number);
}
out;

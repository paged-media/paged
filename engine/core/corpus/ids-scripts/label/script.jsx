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

// Conformance case (engine ADR 1326): every text frame's label, in
// collection order; the unlabelled frame gets one, read back.
var work = app.scriptArgs.getValue("work");
var doc = app.open(File(work + "/input/basic.idml"), false);
var frames = doc.textFrames;
var out = [];
for (var i = 0; i < frames.length; i++) out.push(frames[i].label);
for (var j = 0; j < frames.length; j++) {
    if (frames[j].label === "") {
        frames[j].label = "page-two";
        out.push(frames[j].label);
    }
}
out;

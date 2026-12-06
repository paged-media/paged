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

// Conformance case (engine ADR 1326): find the frame labelled "headline"
// and replace its text with a script argument; the frame's story reads the
// new text back. The state dump holds the document after the write.
var work = app.scriptArgs.getValue("work");
var doc = app.open(File(work + "/input/basic.idml"), false);
var frames = doc.textFrames;
var written = [];
for (var i = 0; i < frames.length; i++) {
    if (frames[i].label === "headline") {
        frames[i].contents = app.scriptArgs.getValue("headline");
        written.push(frames[i].parentStory.contents);
    }
}
written;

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

// Conformance case (engine ADR 1333): the link and font reports of a
// template whose pictures are linked by paths of another machine and found
// in its Links/ folder (one is gone), set in a font of its Document fonts/,
// an installed one and one nobody has. Each line is a link's name and
// status, or a font's family, style and status, sorted. ES3, ASCII.
var work = app.scriptArgs.getValue("work");
var level = app.scriptPreferences.userInteractionLevel;
app.scriptPreferences.userInteractionLevel = UserInteractionLevels.NEVER_INTERACT;
var lines = [];
try {
    var doc = app.open(File(work + "/input/links-fonts.idml"), false);
    var links = doc.links.everyItem().getElements();
    for (var i = 0; i < links.length; i++) {
        var l = links[i];
        lines.push("link " + l.name + " " + String(l.status) + " " + l.linkType + " " + l.size);
    }
    // A font that is not available throws on its style name and location:
    // its name is the family and the style, tab-separated.
    var fonts = doc.fonts.everyItem().getElements();
    for (var k = 0; k < fonts.length; k++) {
        lines.push("font " + fonts[k].name.replace("\t", " / ") + " " + String(fonts[k].status));
    }
    doc.close(SaveOptions.NO);
} finally {
    app.scriptPreferences.userInteractionLevel = level;
}
lines.sort();
lines.join("\n");

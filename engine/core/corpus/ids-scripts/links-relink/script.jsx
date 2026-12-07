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

// Conformance case (engine ADR 1333): relink the template's missing picture
// to a file beside it, embed another (unlink), update a present one, and
// list every link's name and status after. ES3, ASCII.
var work = app.scriptArgs.getValue("work");
var level = app.scriptPreferences.userInteractionLevel;
app.scriptPreferences.userInteractionLevel = UserInteractionLevels.NEVER_INTERACT;
var lines = [];
function find(doc, name) {
    var links = doc.links.everyItem().getElements();
    for (var i = 0; i < links.length; i++) {
        if (links[i].name == name) return links[i];
    }
    return null;
}
try {
    var doc = app.open(File(work + "/input/links-fonts.idml"), false);
    find(doc, "gone.png").relink(File(work + "/input/Links/photo.png"));
    find(doc, "art.eps").unlink();
    find(doc, "photo.jpg").update();
    var links = doc.links.everyItem().getElements();
    for (var i = 0; i < links.length; i++) {
        lines.push(links[i].name + " " + String(links[i].status));
    }
    doc.close(SaveOptions.NO);
} finally {
    app.scriptPreferences.userInteractionLevel = level;
}
lines.sort();
lines.join("\n");

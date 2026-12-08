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

// Conformance case (engine ADR 1349): an anchored rectangle at an insertion
// point and its anchored-object settings.
var work = app.scriptArgs.getValue("work");
var doc = app.open(File(work + "/input/basic.idml"), false);
function byLabel(label) {
    for (var i = 0; i < doc.textFrames.length; i++) {
        if (doc.textFrames[i].label === label) return doc.textFrames[i];
    }
    return null;
}
var s = byLabel("body").parentStory;
var out = [];
var r = s.insertionPoints[5].rectangles.add({ geometricBounds: [0, 0, 20, 40] });
var a = r.anchoredObjectSettings;
out.push(a.anchoredPosition === AnchorPosition.INLINE_POSITION, a.anchorYoffset);
a.anchorYoffset = 4;
out.push(a.anchorYoffset);
// InDesign's text has a character for the anchor, paged's none: the
// rectangle goes again before the state is compared (paged keeps it: an
// anchored frame is not deleted yet, engine ADR 1349's "left").
r.remove();
out;

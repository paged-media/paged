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

// Conformance case (engine ADR 1326, amended by 1327): the specifiers of
// objects read by index, by reference and through their collections. A
// document's id counts up over the application's session, and the ids of
// the objects inside are given when the document is opened (an IDML's Self
// ids are not kept: the semantics probe's ids.idml.*), so every id is
// normalised; the forms are compared (an index, an id, the "//" of a
// reference, the document by its id or by its index).
var work = app.scriptArgs.getValue("work");
var doc = app.open(File(work + "/input/basic.idml"), false);
function spec(o) {
    return o.toSpecifier().replace(/\[@id=[0-9]+\]/g, "[@id=<n>]");
}
var frame = doc.textFrames[0];
[spec(doc), spec(doc.pages[1]), spec(frame), spec(frame.parentStory),
    spec(doc.stories[0]), spec(doc.pages[0].textFrames[0]), spec(frame.parentPage),
    spec(doc.pages[1].parent), spec(frame.parentStory.textContainers[0]),
    spec(app.documents[0]), frame.parentStory.id === doc.stories.itemByID(frame.parentStory.id).id];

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

// Conformance case (engine ADR 1326): the specifiers of objects read by
// index. A document's id counts up over the application's session, so it
// is normalised; ids inside the document are the document's own.
var work = app.scriptArgs.getValue("work");
var doc = app.open(File(work + "/input/basic.idml"), false);
function spec(o) {
    return o.toSpecifier().replace(/document\[@id=[0-9]+\]/g, "document[@id=<n>]");
}
[spec(doc), spec(doc.pages[1]), spec(doc.textFrames[0]), spec(doc.textFrames[0].parentStory)];

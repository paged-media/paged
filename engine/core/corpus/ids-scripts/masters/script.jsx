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

// Conformance case (engine ADRs 1340 and 1341): the master spreads, a
// master added by prefix and name, applied to a page and taken off it.
var work = app.scriptArgs.getValue("work");
var doc = app.open(File(work + "/input/rulers.idml"), false);
var out = [];
out.push("start " + doc.masterSpreads.length + " " + doc.masterSpreads[0].name + " " +
    doc.pages[0].appliedMaster.name + " " + doc.pages[1].appliedMaster.name);
var m = doc.masterSpreads.add({ namePrefix: "B", baseName: "Probe" });
out.push("added " + m.name + " " + doc.masterSpreads.length + " " +
    doc.masterSpreads.itemByName("B-Probe").isValid + " " + m.constructor.name);
doc.pages[1].appliedMaster = m;
out.push("applied " + doc.pages[1].appliedMaster.name + " " + doc.pages[2].appliedMaster.name);
doc.pages[2].appliedMaster = NothingEnum.NOTHING;
out.push("none " + String(doc.pages[2].appliedMaster));
doc.pages[1].appliedMaster = doc.masterSpreads[0];
m.remove();
out.push("removed " + doc.masterSpreads.length + " " + doc.pages[1].appliedMaster.name);
out;

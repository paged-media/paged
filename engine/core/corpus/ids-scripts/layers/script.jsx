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

// Conformance case (engine ADRs 1340 and 1341): a layer added by name, its
// flags read and written, an item moved onto it and listed there, the
// layer removed with its items.
var work = app.scriptArgs.getValue("work");
var doc = app.open(File(work + "/input/rulers.idml"), false);
var out = [];
var first = doc.layers[0];
out.push("start " + doc.layers.length + " " + first.visible + " " + first.locked + " " + first.printable +
    " " + first.pageItems.length);
var top = doc.layers.add({ name: "Probe" });
out.push("added " + top.name + " " + doc.layers.length + " " + doc.layers.itemByName("Probe").isValid +
    " " + top.visible + " " + top.locked + " " + top.printable + " " + top.pageItems.length);
var item = doc.pages[0].rectangles[0].getElements()[0];
item.itemLayer = top;
out.push("moved " + item.itemLayer.name + " " + top.pageItems.length + " " + first.pageItems.length);
doc.pages[1].rectangles[0].itemLayer = "Probe";
out.push("byName " + top.pageItems.length);
top.visible = false;
top.printable = false;
top.locked = true;
out.push("flags " + top.visible + " " + top.printable + " " + top.locked);
top.locked = false;
top.name = "Renamed";
out.push("renamed " + top.name + " " + doc.layers.itemByName("Renamed").isValid);
top.remove();
out.push("removed " + doc.layers.length + " " + item.isValid + " " + doc.rectangles.length);
out;

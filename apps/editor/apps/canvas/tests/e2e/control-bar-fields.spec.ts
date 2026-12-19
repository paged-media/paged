/*
 * This file is part of paged (https://paged.media), the commercial editor
 * for the paged IDML engine.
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

// A control bar field is its label over its control. A control that draws
// nothing now (no font alerts, no preview yet) leaves with its label: the
// rule is globals.css's, so it takes a browser to prove.

import { expect, test } from "@playwright/test";

import { openCanvas } from "../fidelity/canvas-driver";
import { bar, documents } from "../drivers";

test("a bar field whose control draws nothing is gone, its label with it, and back with its control", async ({
  page,
}) => {
  test.setTimeout(240_000);
  await openCanvas(page, { search: "?workspace=direct" });
  await documents.open(page, documents.FIELDWORK);
  const fields = bar.region(page).locator("[data-bar-field]:visible");
  await expect(fields.first()).toBeVisible();

  // What stands in the bar has a control.
  const bare = () =>
    fields.evaluateAll((els) =>
      els
        .filter((el) => el.querySelector("[data-bar-control]:empty"))
        .map((el) => el.textContent),
    );
  expect(await bare()).toEqual([]);

  const id = await fields.first().getAttribute("data-bar-field");
  const field = bar.region(page).locator(`[data-bar-field="${id}"]`);
  const slot = await field.locator("[data-bar-control]").elementHandle();
  const held = await slot!.evaluateHandle((el) => {
    const kept = document.createDocumentFragment();
    kept.append(...el.childNodes);
    return kept;
  });
  await expect(field).toBeHidden();
  await slot!.evaluate((el, kept) => el.append(kept), held);
  await expect(field).toBeVisible();
});

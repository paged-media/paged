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

// Journey: Word footnotes (doc ADRs 611 and 612). A .docx opened with
// File ▸ Open has its footnotes at their references. Cmd+Alt+F at the caret
// opens References on Notes with the insertion point pinned and the focus in
// the note's text (Direct Layout 26.03); Footnote there inserts it at the
// pinned caret, and undo takes it back in one step.

import { expect, test } from "@playwright/test";

import { bar } from "../../drivers";
import {
  collection,
  invoke,
  offsetOf,
  openStructure,
  select,
  texts,
} from "./doc-structure-kit";

test.describe("journey · Word footnotes", () => {
  test.setTimeout(120_000);

  test("a Word user inserts a footnote with Cmd+Alt+F and undoes it @feat:plugin-doc.standalone-open @feat:plugin-doc.edit-context @level:happy", async ({
    page,
  }) => {
    await openStructure(page);
    const notes = () =>
      collection<{ text: string; storyId: string }>(page, "footnotes");
    await expect
      .poll(async () => (await notes()).map((n) => n.text))
      .toEqual(["First note text.", "Second note text."]);

    // The caret after "A closing" (Word's footnote key).
    const at = (await offsetOf(page, "A closing")) + "A closing".length;
    await select(page, at);
    await expect(
      bar
        .region(page)
        .getByRole("combobox", { name: "Paragraph style", exact: true }),
    ).toBeVisible({ timeout: 10_000 });
    const body = await texts(page);
    await page.keyboard.press("Meta+Alt+f");
    const text = page.locator('[data-ref-input="note"]');
    await expect(text, "the note's text has the focus").toBeFocused({
      timeout: 10_000,
    });
    await expect(page.locator("[data-ref-pin]")).toContainText("after “");
    expect(
      (await notes()).length,
      "the key asks for the note's text; it inserts nothing yet",
    ).toBe(2);

    await page.keyboard.type("Third note text.");
    await page.locator('[data-ref-action="footnote"]').click();
    await expect
      .poll(async () => (await notes()).map((n) => n.text).sort())
      .toEqual(["First note text.", "Second note text.", "Third note text."]);
    // The marker stands at the caret: "A closing" is the one paragraph that
    // changed.
    const marked = await texts(page);
    const changed = marked.flatMap((p, i) => (p === body[i] ? [] : [p]));
    expect(changed).toHaveLength(1);
    expect(changed[0]).toMatch(/^A closing[^\w\s]/);

    await invoke(page, "paged.editor.undo");
    await expect.poll(async () => (await notes()).length).toBe(2);
    expect(await texts(page), "one undo step").toEqual(body);
  });
});

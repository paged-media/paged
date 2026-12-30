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

// A document Draw migrates when it opens (old appearance stacks moved onto
// the engine, draw ADR 367) still reads as its file afterwards: the
// migration runs inside `host.document.whileOpening` (editor ADR 1203,
// amendment 3), so the editor's client keeps its save point. The step stays
// in the history.

import { afterEach, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { drawBundle } from "@paged-media/draw";

import { unmountAll } from "../panels/harness";
import { mountModulePanel } from "../panels/support/module-panel";

afterEach(unmountAll);

/** A document an older Draw saved: a rectangle whose appearance stack is
 *  baked into a group (Draw's own fixture). */
const LEGACY = new Uint8Array(
  readFileSync(
    join(
      import.meta.dir,
      "../../../../../../modules/draw/packages/draw-bundle/test/fixtures/legacy/appearance-bake.idml",
    ),
  ),
);

test("a document Draw migrates on open reads as its file; redoing the migration after an undo is an edit", async () => {
  const h = await mountModulePanel(drawBundle, "media.paged.draw.panel.blend", {
    document: LEGACY,
  });
  const steps = async () =>
    (await h.client.undoLog(20)).undo.map((s) => s.label);
  const deadline = Date.now() + 15_000;
  while (!(await steps()).includes("Convert older appearances")) {
    if (Date.now() > deadline) throw new Error("the migration never ran");
    await h.act(() => new Promise((r) => setTimeout(r, 20)));
  }
  await h.settle();
  expect(await steps()).toContain("Convert older appearances");
  expect((await h.client.documentMeta()).dirty).toBe(false);

  // Undo gives the file back as it was; Redo changes it again.
  await h.act(() => h.client.undo());
  expect((await h.client.documentMeta()).dirty).toBe(false);
  await h.act(() => h.client.redo());
  expect((await h.client.documentMeta()).dirty).toBe(true);
}, 60_000);

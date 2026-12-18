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

// The Direct Layout brief's 08.12 over the fake editor and the real image
// engine: an uncommitted pixel edit, the image's own guides cleared from
// Image ▸ Image guides and rulers (the page's guides are the document's and
// stay), then Back to frame. With edits pending Back to frame says what
// leaving does to them and lets the user stay; staying keeps the edited
// layer, the unsaved pixels and the image's state as they were. The host's
// half (the question, its Cancel) is apps/editor's
// test/shell/exit-edit-context.dom.test.tsx.

import { describe, expect, it } from "bun:test";

import { covers } from "@paged-media/test-kit";

import { IMAGE_MENU_ROWS } from "../src/menu-rows";
import { bundleOnFake, C, imageShape } from "./command-kit";

type Exit = { commit: boolean; pending?: string };

describe("Back to frame with pixel edits pending", () => {
  it("DL-08.12 — an uncommitted edit, the image guides cleared alone, Back to frame and Cancel: the edited layer, the unsaved pixels and the page guides survive", async () => {
    covers(
      "command:media.paged.image.command.backToFrame",
      "command:media.paged.image.command.clearGuides",
    );
    const asked: Exit[] = [];
    let stay = true;
    const k = await bundleOnFake({
      shell: {
        // The host: it asks when the bundle says work is pending; Cancel
        // answers false and leaves the context as it was.
        exitEditContext: async (_type: string, opts: Exit) => {
          asked.push(opts);
          return !(opts.pending && stay);
        },
      },
    } as never);
    await k.ingest();
    // An edited layer and an uncommitted pixel edit.
    expect(await k.session.addLayer("Retouch")).toBe(true);
    await k.run(`${C}.rotateCw`);
    expect(k.session.state().uncommitted).toBe(true);

    // Image ▸ Image guides and rulers ▸ Clear image guides: the image's own.
    const clear = IMAGE_MENU_ROWS.find(
      ([, suffix]) => suffix === "clearGuides",
    );
    expect(clear?.[0]).toBe("Image/Image guides and rulers/Clear image guides");
    const ws = k.session.workspace();
    ws.addGuide("vertical", 1);
    ws.addGuide("horizontal", 1);
    await k.run(`${C}.clearGuides`);
    expect(ws.state().info.guides).toEqual([]);
    // Nothing reached the document: its (page) guides are untouched.
    expect(k.docOps()).toEqual([]);

    const before = imageShape(k.session);
    expect(before.layers.map(([name]) => name)).toContain("Retouch");

    // Back to frame: the way out first, with what happens to the edits.
    await k.run(`${C}.backToFrame`);
    expect(asked).toHaveLength(1);
    expect(asked[0]!.commit).toBe(true);
    expect(asked[0]!.pending).toMatch(/unsaved pixel edits are committed/);
    // Cancel: everything stays.
    expect(imageShape(k.session)).toEqual(before);
    expect(k.session.state().uncommitted).toBe(true);
    expect(k.docOps()).toEqual([]);

    // Committed, nothing is pending: Back to frame leaves without asking.
    await k.run(`${C}.commitImage`);
    expect(k.session.state().uncommitted).toBe(false);
    stay = false;
    await k.run(`${C}.backToFrame`);
    expect(asked.at(-1)).toEqual({ commit: true });
    k.dispose();
  });
});

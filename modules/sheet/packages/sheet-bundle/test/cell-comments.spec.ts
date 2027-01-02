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

// The comments of a workbook that is a document of its own (sheet ADR 546),
// over the real engine.

import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "bun:test";

import { openWorkbook } from "../src/import-xlsx";
import { createWorkbookSession } from "../src/session";
import { fakeBundleHost } from "./fake-host";

const HERE = dirname(fileURLToPath(import.meta.url));
const built = existsSync(join(HERE, "..", "bin", "sheet_js_bg.wasm"));

describe.skipIf(!built)(
  `the comments of a workbook${built ? "" : " (unavailable: the sheet wasm)"}`,
  () => {
    const open = async () => {
      const stored = new Map<string, unknown>();
      const s = createWorkbookSession(
        fakeBundleHost({
          supports: () => false,
          document: {},
          storage: {
            get: <T>(key: string) => stored.get(key) as T | undefined,
            set: (key: string, value: unknown) => void stored.set(key, value),
          },
        }),
        { detached: true },
      );
      await s.newWorkbook();
      s.setGridSelection(2, 1, 1, 1);
      return { s, comments: s.cellComments! };
    };
    const texts = (c: Awaited<ReturnType<typeof open>>["comments"]) =>
      c.thread()?.comments.map((x) => x.text);

    it("one thread a cell, each change a step, and the file has it", async () => {
      const { s, comments } = await open();
      expect(comments.thread()).toBeNull();
      comments.setAuthor("Ada");
      const before = s.editRevision();
      expect(comments.say(" Is this net? ").ok).toBe(true);
      expect(s.editRevision()).not.toBe(before);
      expect(comments.thread()!.comments[0]!.displayName).toBe("Ada");
      const reply = await s.startCellComment("Gross.");
      expect(reply.ok).toBe(true);
      expect(texts(comments)).toEqual(["Is this net?", "Gross."]);

      const [root, answer] = comments.thread()!.comments;
      expect(comments.reword(answer!.id, "Net.").ok).toBe(true);
      expect(comments.resolve(true).ok).toBe(true);
      expect(comments.thread()!.resolved).toBe(true);

      const again = await open();
      await openWorkbook(again.s, s.saveXlsx()!, "comments.xlsx");
      again.s.setGridSelection(2, 1, 1, 1);
      expect(texts(again.comments)).toEqual(["Is this net?", "Net."]);
      expect(again.comments.thread()!.resolved).toBe(true);

      expect(comments.delete(root!.id).ok).toBe(true);
      expect(comments.thread()).toBeNull();
      expect(comments.delete(root!.id)).toMatchObject({ ok: false });

      // Back through all of it, one change at a time.
      expect(s.undoCellEdit()).toBe(true);
      expect(comments.thread()!.resolved).toBe(true);
      s.undoCellEdit();
      expect(comments.thread()!.resolved).toBe(false);
      s.undoCellEdit();
      expect(texts(comments)).toEqual(["Is this net?", "Gross."]);
      s.undoCellEdit();
      s.undoCellEdit();
      expect(comments.thread()).toBeNull();
      expect(s.canUndoCellEdit()).toBe(false);
      s.redoCellEdit();
      expect(texts(comments)).toEqual(["Is this net?"]);
    });

    it("a note of the file is read where it is", async () => {
      const { s, comments } = await open();
      expect(comments.note()).toBeNull();
      s.state().engine!.setNote!(0, 2, 1, "Bo", "Without VAT");
      expect(comments.note()).toEqual({ author: "Bo", text: "Without VAT" });
      s.selectCell(0, 0);
      expect(comments.note()).toBeNull();
    });

    it("another cell has another thread", async () => {
      const { s, comments } = await open();
      comments.say("here");
      s.selectCell(0, 0);
      expect(comments.thread()).toBeNull();
      comments.say("there");
      expect(texts(comments)).toEqual(["there"]);
      s.selectCell(2, 1);
      expect(texts(comments)).toEqual(["here"]);
    });
  },
);

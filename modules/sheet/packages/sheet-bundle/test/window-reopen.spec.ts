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

// A window (sheet ADR 510) of an earlier session is found as it was left: over
// every frame its story runs through, and without the rows it gave up because
// the document's own header band takes room of its frame. `paged` reads the
// page the same way.

import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  setDefaultTimeout,
} from "bun:test";

import type { BundleHost } from "@paged-media/plugin-api";
import type { HeadlessHost } from "@paged-media/plugin-sdk";
import { parseBinding } from "@paged-media/sheet-host-model";

import { createWorkbookSession, type WorkbookSession } from "../src";
import { REFRESH_DEBOUNCE_MS } from "../src/session";
import { countingHost, Tally } from "./perf/counting-host";
import {
  ENGINE_BUILT,
  authorWorkbook,
  blankPageIdml,
  exportedTableRows,
  openHost,
  settle,
  sheetHost,
  withSceneChannel,
} from "./perf/workload";

/** Wait out the debounces a document change starts and the writes after. */
async function quiet(): Promise<void> {
  await new Promise((r) => setTimeout(r, 8 * REFRESH_DEBOUNCE_MS));
  for (let i = 0; i < 10; i++) await settle();
}

describe.skipIf(!ENGINE_BUILT)(
  "a window of an earlier session is found as it was left [sheet.plugin.persistence]",
  () => {
    setDefaultTimeout(60_000);
    let h: HeadlessHost;
    let host: BundleHost;
    const sessions: WorkbookSession[] = [];

    beforeEach(async () => {
      h = await openHost();
      await h.load(blankPageIdml());
      host = withSceneChannel(sheetHost(h)).host;
    });
    afterEach(() => {
      for (const s of sessions.splice(0)) s.dispose();
      h?.dispose();
    });

    /** A 40-row workbook with A1:C5 placed as a window frame; its frame and
     *  the frame's geometry. */
    async function placed() {
      const s = createWorkbookSession(host);
      sessions.push(s);
      await s.import(
        await authorWorkbook(40, 6, (r, c) => `r${r}c${c}`),
        "w.xlsx",
      );
      s.setRange("A1:C5");
      const frame = (await s.lowerSelection())!;
      await quiet();
      const [g] = await host.document.elementGeometry([
        { kind: "textFrame", id: frame },
      ]);
      return { s, frame, g: g as typeof g & { storyId: string } };
    }

    async function apply(op: string, args: object) {
      const done = await host.document.mutate({ op, args } as never);
      if (!done.applied) throw new Error(`${op}: ${JSON.stringify(done)}`);
      return done;
    }
    const boundRange = async (frame: string) =>
      parseBinding(
        await host.document.getMetadata({
          kind: "textFrame",
          id: frame,
        } as never),
      )?.data.range;
    const overset = async (story: string) =>
      (await host.document.frameChain(story)).some((l) => l.overflow);

    /** Leave the document, come back, and look at what the session wrote. */
    async function reopened(s: WorkbookSession) {
      await s.flushPersist();
      s.dispose();
      const t = new Tally();
      const back = createWorkbookSession(countingHost(host, t).host);
      sessions.push(back);
      expect(await back.restore()).toBe(true);
      await quiet();
      return { back, wrote: t.work.mutations };
    }

    /** The placed frame's story goes on in a second frame of its size. */
    async function linked() {
      const at = await placed();
      const [top, left, bottom, right] = at.g.bounds;
      const made = await apply("insertTextFrame", {
        pageId: at.g.pageId,
        bounds: [bottom + 40, left, bottom + 40 + (bottom - top), right],
      });
      const next = (made.createdId as { id: string }).id;
      await apply("linkFrames", { from: at.frame, to: next });
      await quiet();
      return at;
    }
    /** The document gives the table a header band of its own. */
    async function band(storyId: string) {
      const [table] = await host.objects.query(`story:${storyId} > table`);
      const tableId = table!.slice("table:".length);
      await apply("insertHeaderRow", { storyId, tableId });
      await apply("setRowHeight", { storyId, tableId, row: 0, height: 24 });
      await quiet();
    }

    it("over linked frames, it still fills them all", async () => {
      const { s, frame } = await linked();
      const [range, tables] = [
        await boundRange(frame),
        await exportedTableRows(h),
      ];
      expect(range).toBe("A1:C10");

      const { back, wrote } = await reopened(s);
      expect(wrote, "the reopen wrote to the document").toEqual([]);
      expect(await exportedTableRows(h)).toEqual(tables);

      // The next edit keeps the rows of both frames.
      expect(back.editCell(0, 0, 0, "first")).toBe(true);
      await back.refreshPlacements();
      await quiet();
      expect(await boundRange(frame)).toBe(range!);
      expect((await exportedTableRows(h))[0]!.rows).toBe(tables[0]!.rows);
    });

    it("a frame that grew with its table shows the rows it showed", async () => {
      const { s, frame, g } = await placed();
      await band(g.storyId);
      expect(await boundRange(frame)).toBe("A1:C5");
      const { wrote } = await reopened(s);
      expect(wrote, "the reopen wrote to the document").toEqual([]);
      expect(await boundRange(frame)).toBe("A1:C5");
    });

    it("rows that did not fit under the document's band stay out, and an edit does not bring them back", async () => {
      const { s, frame, g } = await linked();
      await band(g.storyId);
      expect(await overset(g.storyId)).toBe(false);
      const range = await boundRange(frame);
      expect(range).not.toBe("A1:C10");
      const tables = await exportedTableRows(h);

      const { back, wrote } = await reopened(s);
      expect(wrote, "the reopen wrote to the document").toEqual([]);
      expect(back.editCell(0, 1, 0, "second")).toBe(true);
      await back.refreshPlacements();
      await quiet();
      expect(await overset(g.storyId)).toBe(false);
      expect(await boundRange(frame)).toBe(range!);
      expect(await exportedTableRows(h)).toEqual(tables);
    });

    it("the workbook changed since the page was written: what does not fit is left out again", async () => {
      const { s, frame, g } = await linked();
      await band(g.storyId);
      const range = await boundRange(frame);
      expect(s.editCell(0, 1, 0, "second")).toBe(true);
      const { wrote } = await reopened(s);
      expect(wrote).not.toEqual([]);
      expect(await overset(g.storyId)).toBe(false);
      expect(await boundRange(frame)).toBe(range!);
    });
  },
);

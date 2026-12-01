// Sheet ADR 534 amendment (2026-12-01) — the page refresh ANOTHER document
// change provokes belongs to that change's undo step: a window frame resized
// (by its handle or `resizeFrame`) re-fits its window, a frame linked after
// it makes the window fill both, a document style the mapping names appears.
// Each case waits until the refresh has written the page, whenever it runs,
// and only then undoes ONCE: the change and the refresh both go back, and
// redo brings both forward. An undo that comes before the refresh ran leaves
// nothing to write: the redo stack is kept.
//
// Real engine: skipped without the wasm artifact, FAILS under
// REQUIRE_REAL_ENGINE=1 (the engine-real.spec.ts dual gate).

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
import {
  ENGINE_BUILT,
  WASM,
  authorWorkbook,
  blankPageIdml,
  exportedIdmlParts,
  exportedTableCells,
  exportedTableRows,
  openHost,
  resizeByHandle,
  settle,
  sheetHost,
  withSceneChannel,
} from "./perf/workload";

if (process.env.REQUIRE_REAL_ENGINE === "1" && !ENGINE_BUILT) {
  describe("provoked refreshes join the change's step (wasm artifact) — REQUIRED", () => {
    it("FAILS: REQUIRE_REAL_ENGINE=1 but the wasm artifact is missing", () => {
      throw new Error(`REQUIRE_REAL_ENGINE=1 but ${WASM} is missing`);
    });
  });
}

/** Poll `read` until it answers `want` (5 s at most); its last answer. */
async function until<T>(read: () => Promise<T>, want: T): Promise<T> {
  let last = await read();
  for (let i = 0; i < 250 && !Bun.deepEquals(last, want); i++) {
    await new Promise((r) => setTimeout(r, 20));
    last = await read();
  }
  return last;
}

/** Wait out every debounce a document change starts (the checks, then the
 *  refresh they schedule) and the writes behind them. */
async function quiet(): Promise<void> {
  await new Promise((r) => setTimeout(r, 4 * REFRESH_DEBOUNCE_MS));
  for (let i = 0; i < 10; i++) await settle();
}

/** `row:col` → the paragraph style each table cell's text sits in. */
async function cellParagraphStyles(
  h: HeadlessHost,
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const [name, xml] of await exportedIdmlParts(h)) {
    if (!name.startsWith("Stories/")) continue;
    for (const c of xml.matchAll(
      /<Cell\b[^>]*\bName="(\d+):(\d+)"[^>]*>([\s\S]*?)<\/Cell>/g,
    )) {
      const p =
        /<ParagraphStyleRange\b[^>]*AppliedParagraphStyle="([^"]*)"/.exec(c[3]);
      out.set(`${c[2]}:${c[1]}`, p?.[1] ?? "");
    }
  }
  return out;
}

describe.skipIf(!ENGINE_BUILT)(
  "a refresh another document change provokes is part of that change's undo step [sheet.edit.undo]",
  () => {
    setDefaultTimeout(60_000);
    let h: HeadlessHost;
    let host: BundleHost;
    let s: WorkbookSession | null = null;

    beforeEach(async () => {
      h = await openHost();
      await h.load(blankPageIdml());
      host = withSceneChannel(sheetHost(h)).host;
    });
    afterEach(() => {
      s?.dispose();
      s = null;
      h?.dispose();
    });

    /** A 40-row workbook with A1:C5 placed as a window frame (the session
     *  on `on`, the host by default). */
    async function placed(
      on: BundleHost = host,
    ): Promise<{ s: WorkbookSession; frame: string }> {
      const session = createWorkbookSession(on);
      s = session;
      await session.import(
        await authorWorkbook(40, 6, (r, c) => `r${r}c${c}`),
        "w.xlsx",
      );
      session.setRange("A1:C5");
      const frame = await session.lowerSelection();
      expect(frame).not.toBeNull();
      await quiet();
      return { s: session, frame: frame! };
    }

    const boundRange = async (frame: string) =>
      parseBinding(
        await host.document.getMetadata({
          kind: "textFrame",
          id: frame,
        } as never),
      )?.data.range ?? null;
    const heightOf = async (frame: string) => {
      const [g] = await host.document.elementGeometry([
        { kind: "textFrame", id: frame },
      ]);
      return Math.round(g!.bounds[2] - g!.bounds[0]);
    };
    const row8 = async () => (await exportedTableCells(h))[0]?.get("8:0");
    const redoDepth = async () => (await host.document.undoLog()).redoLen;
    const undoDepth = async () => (await host.document.undoLog()).undoLen;
    /** Twice as tall, through the mutate door. */
    const doubleHeight = async (frame: string, h0: number) => {
      const [g] = await host.document.elementGeometry([
        { kind: "textFrame", id: frame },
      ]);
      const [top, left, bottom, right] = g!.bounds;
      const r = await host.document.mutate({
        op: "resizeFrame",
        args: { frameId: frame, bounds: [top, left, bottom + h0, right] },
      });
      expect(r.applied).toBe(true);
    };

    for (const how of ["handle", "resizeFrame"] as const) {
      it(`a window frame resized (${how}) re-fits in the resize's step: one undo takes back both, redo replays both`, async () => {
        const { frame } = await placed();
        const h0 = await heightOf(frame);
        expect(await boundRange(frame)).toBe("A1:C5");
        expect(await row8()).toBeUndefined();
        const steps = await undoDepth();

        // Twice as tall: about twice the rows fit.
        if (how === "handle") await resizeByHandle(h, frame, "south", [0, h0]);
        else await doubleHeight(frame, h0);
        expect(await heightOf(frame)).toBe(2 * h0);
        // The re-fit has run, whenever: the window shows more rows.
        expect(await until(row8, "r8c0")).toBe("r8c0");
        await quiet();
        const fitted = await boundRange(frame);
        expect(fitted).not.toBe("A1:C5");
        // ONE step: the resize, the re-fit inside it.
        expect(await undoDepth()).toBe(steps + 1);

        await host.document.undo();
        expect(await until(() => heightOf(frame), h0)).toBe(h0);
        expect(await until(() => boundRange(frame), "A1:C5")).toBe("A1:C5");
        expect(await row8()).toBeUndefined();
        // Nothing writes after the undo: the redo is still there.
        await quiet();
        expect(await redoDepth()).toBe(1);

        await host.document.redo();
        expect(await until(() => heightOf(frame), 2 * h0)).toBe(2 * h0);
        expect(await until(() => boundRange(frame), fitted)).toBe(fitted);
        expect(await row8()).toBe("r8c0");
        await quiet();
        expect(await boundRange(frame)).toBe(fitted);
      });
    }

    it("after that undo, the next edit refreshes the window the history restored, in place", async () => {
      const { s, frame } = await placed();
      const h0 = await heightOf(frame);
      const [table] = await exportedTableRows(h);
      await resizeByHandle(h, frame, "south", [0, h0]);
      expect(await until(row8, "r8c0")).toBe("r8c0");
      await quiet();
      await host.document.undo();
      expect(await until(() => boundRange(frame), "A1:C5")).toBe("A1:C5");
      await quiet();

      expect(s.editCell(0, 2, 0, "changed")).toBe(true);
      await s.refreshPlacements();
      await settle();
      const cells = (await exportedTableCells(h))[0]!;
      expect(cells.get("2:0")).toBe("changed");
      expect(cells.get("8:0")).toBeUndefined();
      expect(await boundRange(frame)).toBe("A1:C5");
      // The same table, refreshed in place.
      expect((await exportedTableRows(h)).map((t) => t.self)).toEqual([
        table!.self,
      ]);
    });

    it("an undo before the re-fit ran writes nothing after it: the redo replays the resize", async () => {
      const { frame } = await placed();
      const h0 = await heightOf(frame);
      await doubleHeight(frame, h0);
      // At once, inside the refresh's debounce.
      await host.document.undo();
      await quiet();
      expect(await heightOf(frame)).toBe(h0);
      expect(await boundRange(frame)).toBe("A1:C5");
      expect(await redoDepth()).toBe(1);

      await host.document.redo();
      expect(await until(() => heightOf(frame), 2 * h0)).toBe(2 * h0);
      await quiet();
      // The redo is the history's too: nothing was written after it.
      expect(await redoDepth()).toBe(0);
      expect(await boundRange(frame)).toBe("A1:C5");
    });

    it("on a host that cannot join a step, the re-fit is a step of its own, as before", async () => {
      const unjoined = new Proxy(host, {
        get(o, p, r) {
          if (p === "supports")
            return (f: string) =>
              f !== "document.mutate.amend@1" && o.supports(f);
          return Reflect.get(o, p, r) as unknown;
        },
      });
      const { frame } = await placed(unjoined);
      const h0 = await heightOf(frame);
      const steps = await undoDepth();
      await doubleHeight(frame, h0);
      expect(await until(row8, "r8c0")).toBe("r8c0");
      await quiet();
      expect(await undoDepth()).toBeGreaterThan(steps + 1);
      // One undo takes back the page's re-fit alone.
      await host.document.undo();
      expect(await until(() => boundRange(frame), "A1:C5")).toBe("A1:C5");
      expect(await heightOf(frame)).toBe(2 * h0);
    });

    it("a frame linked after a window frame: the window over both joins the link's step", async () => {
      const { frame } = await placed();
      const [g] = await host.document.elementGeometry([
        { kind: "textFrame", id: frame },
      ]);
      const [top, left, bottom, right] = g!.bounds;
      const made = await host.document.mutate({
        op: "insertTextFrame",
        args: {
          pageId: g!.pageId!,
          bounds: [bottom + 40, left, bottom + 40 + (bottom - top), right],
        },
      });
      if (!made.applied) throw new Error("insertTextFrame was refused");
      const next = (made.createdId as { id: string }).id;
      const storyId = (g as { storyId?: string }).storyId!;
      const linked = async () =>
        (await host.document.frameChain(storyId)).map((l) => l.frameId);
      expect(
        (
          await host.document.mutate({
            op: "linkFrames",
            args: { from: frame, to: next },
          })
        ).applied,
      ).toBe(true);
      // The chain read, then the refresh: the table flows into both.
      expect(await until(row8, "r8c0")).toBe("r8c0");
      await quiet();
      const both = await boundRange(frame);

      await host.document.undo();
      expect(await until(linked, [frame])).toEqual([frame]);
      expect(await until(() => boundRange(frame), "A1:C5")).toBe("A1:C5");
      expect(await row8()).toBeUndefined();
      await quiet();
      expect(await redoDepth()).toBe(1);

      await host.document.redo();
      expect(await until(linked, [frame, next])).toEqual([frame, next]);
      expect(await until(() => boundRange(frame), both)).toBe(both);
      expect(await row8()).toBe("r8c0");
    });

    it("a document style the mapping names, made later: the placed table takes it in the style's step", async () => {
      const session = createWorkbookSession(host);
      s = session;
      await session.import(
        await authorWorkbook(3, 2, (r, c) => `r${r}c${c}`),
        "w.xlsx",
      );
      session.setRange("A1:B1");
      expect(session.setStyle({ namedStyle: "Heading 1" }).ok).toBe(true);
      session.setRange("A1:B3");
      const LATER = "ParagraphStyle/Later";
      expect(session.setDocStyleMapping("Heading 1", { para: LATER }).ok).toBe(
        true,
      );
      expect((await session.setDocStylesEnabled(true)).ok).toBe(true);
      expect(await session.lowerSelection()).not.toBeNull();
      await quiet();
      const styleOf00 = async () =>
        (await cellParagraphStyles(h)).get("0:0") ?? "";
      // The document lacks it: the workbook's look stands in.
      expect(await styleOf00()).not.toBe(LATER);
      const fallback = await styleOf00();

      const made = await host.document.mutate({
        op: "createParagraphStyle",
        args: { selfId: LATER, name: "Later" },
      });
      expect(made.applied).toBe(true);
      expect(await until(styleOf00, LATER)).toBe(LATER);
      await quiet();
      const hasLater = async () =>
        (
          await host.document.collection<{ selfId: string }>("paragraphStyles")
        ).some((p) => p.selfId === LATER);

      await host.document.undo();
      expect(await until(hasLater, false)).toBe(false);
      expect(await until(styleOf00, fallback)).toBe(fallback);
      await quiet();
      expect(await redoDepth()).toBe(1);

      await host.document.redo();
      expect(await until(hasLater, true)).toBe(true);
      expect(await until(styleOf00, LATER)).toBe(LATER);
    });
  },
);

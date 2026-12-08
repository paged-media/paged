// Sheet ADR 534, amendment 2 — an undo that overtakes a write through the
// object model, over a REAL headless host (core via canvas-wasm, real undo,
// real labels and parts) and the REAL sheet engine wasm.
//
// A write is readable as soon as its planner applied it to the workbook in
// memory; it becomes an undo step only when the registry has written its
// parts and committed its label, and its page refresh joins that step after.
// The editor orders a user's undo after the writes in flight (the client's
// history hold), so a Cmd-Z right after a rename takes the rename back. The
// bundle keeps its own guarantees whenever an undo lands, wherever it comes
// from: each case below orders ONE undo at one point of a rename — before
// its commit, between its commit and its refresh, and inside its refresh —
// and checks that the workbook is the version the document's label names
// and that the placed frame's binding is what the history left.
//
// DUAL-GATED like the other real-engine suites: skipped without the wasm
// artifact locally, FAILED under REQUIRE_REAL_ENGINE=1 (CI).

import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  setDefaultTimeout,
} from "bun:test";

import type { HeadlessHost } from "@paged-media/plugin-sdk";
import type {
  BundleHost,
  MutateOptions,
  MutationInput,
  ObjectValue,
} from "@paged-media/plugin-api";
import { parseBinding } from "@paged-media/sheet-host-model";

import { contributeObjectModel } from "../src/object-model";
import type { ObjectBridge } from "../src/object-bridge";
import { createWorkbookSession, type WorkbookSession } from "../src/session";

import {
  authorWorkbook,
  blankPageIdml,
  ENGINE_BUILT,
  openHost,
  settle,
  sheetHost,
} from "./perf/workload";

const P = "plugin:media.paged.sheet";

if (process.env.REQUIRE_REAL_ENGINE === "1" && !ENGINE_BUILT) {
  describe("an undo that overtakes a write (wasm artifact) — REQUIRED", () => {
    it("FAILS: REQUIRE_REAL_ENGINE=1 but the wasm artifact is missing", () => {
      throw new Error("build it with `bash scripts/build-wasm.sh`");
    });
  });
}

const val = (v: ObjectValue): unknown => (v.kind === "value" ? v.value : v);

/** Where the undo lands in the rename. */
type Moment = "beforeCommit" | "beforeRefresh" | "duringRefresh";

describe.skipIf(!ENGINE_BUILT)(
  "an undo that overtakes a write through the object model [sheet.edit.undo]",
  () => {
    setDefaultTimeout(60_000);
    let h: HeadlessHost;
    let host: BundleHost;
    let s: WorkbookSession;
    let om: { dispose(): void };
    /** The moment the next undo is ordered at (null: none armed). */
    let armed: Moment | null = null;
    /** Whether the armed undo ran, and where. */
    let ran: Moment | null = null;

    /** Run the armed undo at `moment`, once. */
    async function undoAt(moment: Moment): Promise<void> {
      if (armed !== moment) return;
      armed = null;
      ran = moment;
      await host.document.undo();
    }

    beforeEach(async () => {
      armed = ran = null;
      h = await openHost();
      await h.load(blankPageIdml());
      host = sheetHost(h);
      // The session writes its page refresh through this view: the undo
      // ordered "during the refresh" runs before the refresh's first join.
      const document = new Proxy(host.document, {
        get: (target, key) =>
          key === "mutate"
            ? async (m: MutationInput, options?: MutateOptions) => {
                if (options?.amend !== undefined) await undoAt("duringRefresh");
                return target.mutate(m, options);
              }
            : Reflect.get(target, key),
      });
      const sessionHost = new Proxy(host, {
        get: (target, key) =>
          key === "document" ? document : Reflect.get(target, key),
      });
      s = createWorkbookSession(sessionHost);
      // "Before the commit": the registry writes the version's parts (the
      // planner applied the rename in memory, and reads already answer it),
      // then commits the label. The undo lands there, and the version follow
      // it starts reads the label and finishes before the commit does.
      const parts = host.parts;
      const write = parts.write.bind(parts);
      parts.write = async (path, bytes) => {
        await write(path, bytes);
        // A version's meta part (.json) follows its bytes: once one is
        // stored, the follow can load that version.
        if (armed === "beforeCommit" && path.endsWith(".json")) {
          await undoAt("beforeCommit");
          await settle();
        }
      };
      // The object model's door into the session: "before the refresh" is
      // the moment the commit hands the refresh its step.
      const real = s.objectBridge();
      const bridge: ObjectBridge = {
        ...real,
        async refreshInStep(appliedSeq) {
          await undoAt("beforeRefresh");
          return real.refreshInStep(appliedSeq);
        },
      };
      const view = new Proxy(s, {
        get: (target, key) =>
          key === "objectBridge" ? () => bridge : Reflect.get(target, key),
      });
      om = contributeObjectModel(host, view);
      await s.import(
        await authorWorkbook(3, 3, (r, c) => String(r * 3 + c + 1)),
        "book.xlsx",
      );
    });
    afterEach(() => {
      om?.dispose();
      s?.dispose();
      h?.dispose();
    });

    async function place(): Promise<string> {
      const r = (await h.objects.invoke(
        "media.paged.sheet.command.lowerToFrame",
        { range: "Sheet1!A1:C3" },
      )) as { frame: string };
      await settle();
      return r.frame;
    }

    const frameId = (frame: string) =>
      ({ kind: "textFrame", id: frame.replace(/^textFrame:/, "") }) as never;
    const boundSheet = async (frame: string) =>
      parseBinding(await host.document.getMetadata(frameId(frame)))?.data
        .sheet ?? null;
    const sheetNames = async () =>
      Promise.all(
        (await h.objects.query(`${P}/sheet`)).map(async (a) =>
          val(await h.objects.get(a, "name")),
        ),
      );
    /** The version the document's label names (null: no label). */
    const labelled = async () =>
      ((await host.document.getDocumentMetadata())?.data as { wb?: string })
        ?.wb ?? null;
    const version = async () =>
      val(await h.objects.get(`${P}/workbook/main`, "version"));
    const redoDepth = async () => (await host.document.undoLog()).redoLen;
    /** Every follow-up of the write and the undo has run. */
    const quiet = async () => {
      for (let i = 0; i < 10; i++) await settle();
    };

    async function renameWithUndo(moment: Moment): Promise<string> {
      const frame = await place();
      expect(await boundSheet(frame)).toBe("Sheet1");
      armed = moment;
      await h.objects.set(`${P}/sheet/Sheet1`, "name", "Renamed");
      await quiet();
      expect(ran).toBe(moment);
      return frame;
    }

    it("an undo between the commit and its refresh takes the rename back, page and all; the redo is kept", async () => {
      const frame = await renameWithUndo("beforeRefresh");
      expect(await sheetNames()).toEqual(["Sheet1"]);
      expect(await boundSheet(frame)).toBe("Sheet1");
      expect(await labelled()).toBeNull();
      // The refresh wrote nothing after the undo: no step that would have
      // cleared the redo stack.
      expect(await redoDepth()).toBe(1);
      await host.document.redo();
      await quiet();
      expect(await sheetNames()).toEqual(["Renamed"]);
      expect(await version()).toBe(await labelled());
    });

    it("an undo inside the refresh takes the rename back, page and all; the redo is kept", async () => {
      const frame = await renameWithUndo("duringRefresh");
      expect(await sheetNames()).toEqual(["Sheet1"]);
      expect(await boundSheet(frame)).toBe("Sheet1");
      expect(await labelled()).toBeNull();
      expect(await redoDepth()).toBe(1);
      await host.document.redo();
      await quiet();
      expect(await sheetNames()).toEqual(["Renamed"]);
      expect(await version()).toBe(await labelled());
    });

    it("an undo before the commit takes back the step before it; the workbook is still the version the label names", async () => {
      await renameWithUndo("beforeCommit");
      // The undo reached the document before the rename was a step, so it
      // took back the step before it, and the rename's commit landed after
      // it. Whenever the object model followed the label meanwhile, the
      // workbook ends as the version the label names: the renamed one.
      const wb = await labelled();
      expect(wb).not.toBeNull();
      expect(await version()).toBe(wb);
      expect(await sheetNames()).toEqual(["Renamed"]);
    });
  },
);

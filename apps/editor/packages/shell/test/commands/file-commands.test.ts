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

// File ▸ Open…, File ▸ New and File ▸ New from a brief… — the shell's
// file commands, run through the registry against a recording client.
//
// What they promise: Open routes a file a plugin importer claims to that
// importer (no discard prompt — an importer need not replace anything) and
// every other file through the one IDML load path; New mints a blank US
// Letter page. Both ASK before discarding an edited document, ask nothing
// when there is no document, and stop on "no". A load that fails says so
// in the status line and leaves no half-open document.

import {
  resetAiAvailability,
  setAiAvailability,
} from "../../src/ai/availability";
import { afterEach, describe, expect, test } from "bun:test";

import { covers, stubGlobal, unstubAllGlobals } from "@paged-media/test-kit";

import { createCommandRegistry } from "../../src/registries/command";
import { createImporterRegistry } from "../../src/registries/document-io";
import {
  buildNewDocumentCommand,
  buildNewFromBriefCommand,
  buildOpenIdmlCommand,
  dropFile,
  dropFileAs,
  PLACE_DROPPED_COMMAND,
} from "../../src/state/commands/file-commands";
import {
  allowImportReplace,
  takePendingImportSource,
} from "../../src/state/import-source";
import { isPicture } from "../../src/state/drop-intent";
import { createEditorScope } from "../../src/state/editor-scope";
import { documentRecordOf } from "../../src/state/document-context";
import { openFailureKey } from "../../src/state/document-loader";
import {
  getOpenFileHandle,
  importedSourceName,
} from "../../src/state/open-file-handle";
import { operationFeedbackOf } from "../../src/state/operation-feedback";
import { replaceDeclinedError } from "../../src/state/replace-guard";

const SFNT = new Uint8Array([0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 9]);

interface Calls {
  [name: string]: unknown[][];
}

function harness(opts: {
  dirty?: boolean;
  noDocument?: boolean;
  confirm?: boolean;
  loadFails?: boolean;
  font?: boolean;
  pages?: string[];
}) {
  const calls: Calls = {};
  const log =
    (name: string) =>
    (...args: unknown[]) => {
      (calls[name] ??= []).push(args);
    };
  const handle = {
    docId: "d1",
    pageCount: (opts.pages ?? ["p1"]).length,
    pageIds: opts.pages ?? ["p1"],
    pageSizesPt: (opts.pages ?? ["p1"]).map(() => [612, 792]),
  };
  const client = {
    async documentMeta() {
      log("documentMeta")();
      if (opts.noDocument) throw new Error("noDocument");
      return { dirty: opts.dirty ?? false };
    },
    async newBlankDocument(w: number, h: number, font?: Uint8Array) {
      log("newBlankDocument")(w, h, font ?? null);
      if (opts.loadFails) throw new Error("engine said no");
      return handle;
    },
    // What the library keeps of a file that is no package.
    exportPaged: async () => new Uint8Array(),
    async loadDocument(bytes: Uint8Array, font?: Uint8Array) {
      log("loadDocument")(Array.from(bytes), font ?? null);
      if (opts.loadFails) throw new Error("not an IDML package");
      return handle;
    },
    markSaved() {
      log("markSaved")();
    },
    async requestSnapshot(pageId: string, width: number) {
      log("requestSnapshot")(pageId, width);
      return { pageId, pngBytes: [1, 2, 3], widthPx: width, heightPx: 1 };
    },
  };
  let snapshots = new Map<string, string>();
  const editor = {
    client,
    scope: createEditorScope(),
    registries: {
      importers: createImporterRegistry(),
      commands: null as unknown as ReturnType<typeof createCommandRegistry>,
    },
    document: {
      handle: (opts.noDocument ? null : handle) as typeof handle | null,
      setHandle: (h: typeof handle) => {
        log("setHandle")(h);
        editor.document.handle = h;
      },
      setSourceName: log("setSourceName"),
      setLoading: log("setLoading"),
      setSnapshotsReady: log("setSnapshotsReady"),
      setSnapshots: (fn: (m: Map<string, string>) => Map<string, string>) => {
        snapshots = fn(snapshots);
      },
      resetForNewDocument: log("resetForNewDocument"),
    },
  };
  const statuses: string[] = [];
  const warnings: string[] = [];
  const prompts: string[] = [];
  stubGlobal("confirm", (message: string) => {
    prompts.push(message);
    return opts.confirm ?? false;
  });
  stubGlobal("fetch", async () =>
    opts.font
      ? new Response(SFNT, { status: 200 })
      : new Response("<html>", { status: 404 }),
  );
  let picked: File | null = null;
  const registry = createCommandRegistry(() => editor);
  editor.registries.commands = registry;
  const sinks = {
    setStatus: (s: string) => void statuses.push(s),
    pushWarning: (w: string) => void warnings.push(w),
  };
  registry.register(
    buildOpenIdmlCommand({ pickFile: async () => picked, ...sinks }),
  );
  registry.register(buildNewDocumentCommand(sinks));
  return {
    registry,
    editor,
    calls,
    statuses,
    warnings,
    prompts,
    snapshots: () => snapshots,
    pick(file: File | null) {
      picked = file;
    },
  };
}

afterEach(() => unstubAllGlobals());

const idml = (name = "Brochure.idml") =>
  new File([new Uint8Array([80, 75, 3, 4])], name, {
    type: "application/vnd.adobe.indesign-idml-package",
  });

describe("File ▸ New (paged.file.new)", () => {
  test("a clean document: a blank US Letter page, set up like an opened file", async () => {
    covers("command:paged.file.new");
    const h = harness({ font: true });
    await h.registry.invoke("paged.file.new");
    expect(h.calls.newBlankDocument).toEqual([[612, 792, SFNT]]);
    expect(h.calls.resetForNewDocument).toHaveLength(1);
    expect(h.calls.setSourceName).toEqual([[null]]);
    expect(h.calls.setHandle?.[0]?.[0]).toMatchObject({ pageIds: ["p1"] });
    expect(h.calls.requestSnapshot).toEqual([["p1", 256]]);
    expect([...h.snapshots().keys()]).toEqual(["p1"]);
    expect(h.calls.setSnapshotsReady).toEqual([[true]]);
    expect(h.prompts).toEqual([]);
    expect(h.warnings).toEqual([]);
    expect(h.statuses.at(-1)).toBe("loaded 1 page");
  });

  test("an edited document is not discarded without asking; 'no' keeps it", async () => {
    covers("command:paged.file.new");
    const h = harness({ dirty: true, confirm: false });
    await h.registry.invoke("paged.file.new");
    expect(h.prompts).toHaveLength(1);
    expect(h.prompts[0]).toMatch(
      /^This document has unsaved edits\. Creating a new document will discard them\./,
    );
    expect(h.calls.newBlankDocument).toBeUndefined();
    expect(h.calls.resetForNewDocument).toBeUndefined();
  });

  test("an edited document and 'yes': replaced", async () => {
    covers("command:paged.file.new");
    const h = harness({ dirty: true, confirm: true });
    await h.registry.invoke("paged.file.new");
    expect(h.prompts).toHaveLength(1);
    expect(h.calls.newBlankDocument).toHaveLength(1);
  });

  test("no document open: nothing to lose, no prompt", async () => {
    covers("command:paged.file.new");
    const h = harness({ noDocument: true });
    await h.registry.invoke("paged.file.new");
    expect(h.prompts).toEqual([]);
    expect(h.calls.newBlankDocument).toHaveLength(1);
  });

  test("a missing default font is said out loud, and the document still opens", async () => {
    covers("command:paged.file.new");
    const h = harness({ font: false });
    await h.registry.invoke("paged.file.new");
    expect(h.calls.newBlankDocument).toEqual([[612, 792, null]]);
    expect(h.warnings).toEqual([
      "default font unavailable — text in documents with missing fonts will not render",
    ]);
  });

  test("an engine failure leaves no handle and says so", async () => {
    covers("command:paged.file.new");
    const h = harness({ loadFails: true });
    await h.registry.invoke("paged.file.new");
    expect(h.calls.setHandle).toBeUndefined();
    expect(h.calls.setLoading?.at(-1)).toEqual([null]);
    expect(h.statuses.at(-1)).toBe(
      "new document failed: Error: engine said no",
    );
  });

  test("the size is configurable (a solo app's artboard)", async () => {
    covers("command:paged.file.new");
    const h = harness({});
    const r = createCommandRegistry(() => h.editor);
    r.register(
      buildNewDocumentCommand({
        setStatus: () => {},
        pushWarning: () => {},
        defaultSizePt: [800, 600],
      }),
    );
    await r.invoke("paged.file.new");
    expect(h.calls.newBlankDocument?.[0]?.slice(0, 2)).toEqual([800, 600]);
  });
});

describe("File ▸ Open… (paged.file.openIdml)", () => {
  test("a cancelled picker does nothing at all", async () => {
    covers("command:paged.file.openIdml");
    const h = harness({ dirty: true });
    h.pick(null);
    await h.registry.invoke("paged.file.openIdml");
    expect(h.calls).toEqual({});
    expect(h.prompts).toEqual([]);
  });

  test("an IDML file loads through the one load path, named after the file", async () => {
    covers("command:paged.file.openIdml");
    const h = harness({ font: true, pages: ["p1", "p2"] });
    h.pick(idml());
    await h.registry.invoke("paged.file.openIdml");
    expect(h.calls.loadDocument).toEqual([[[80, 75, 3, 4], SFNT]]);
    expect(h.calls.setSourceName).toEqual([["Brochure"]]);
    expect(h.calls.requestSnapshot).toEqual([
      ["p1", 256],
      ["p2", 256],
    ]);
    expect(h.statuses.at(-1)).toBe("loaded 2 pages");
  });

  test("replacing an edited document asks first, naming the file; 'no' keeps it", async () => {
    covers("command:paged.file.openIdml");
    const h = harness({ dirty: true, confirm: false });
    h.pick(idml("Annual.idml"));
    await h.registry.invoke("paged.file.openIdml");
    expect(h.prompts[0]).toMatch(/Opening Annual\.idml will discard them/);
    expect(h.calls.loadDocument).toBeUndefined();
  });

  test("a file a plugin importer claims goes to the importer, without a discard prompt", async () => {
    covers("command:paged.file.openIdml");
    const h = harness({ dirty: true, confirm: false });
    const seen: unknown[] = [];
    let parked: string | null = "unset";
    h.editor.registries.importers.register({
      id: "t.sheet",
      title: "Spreadsheet",
      extensions: [".xlsx"],
      async import(request: {
        name: string;
        bytes: Uint8Array;
        mimeType?: string;
      }) {
        // The open orchestration reads the parked name while the import runs.
        parked = takePendingImportSource(h.editor.scope);
        seen.push({ ...request, bytes: Array.from(request.bytes) });
      },
    } as never);
    h.pick(
      new File([new Uint8Array([7, 7])], "Budget.xlsx", { type: "x/xlsx" }),
    );
    await h.registry.invoke("paged.file.openIdml");
    expect(seen).toEqual([
      {
        name: "Budget.xlsx",
        bytes: [7, 7],
        mimeType: "x/xlsx",
        intent: "open",
      },
    ]);
    expect(parked).toBe("Budget.xlsx");
    expect(takePendingImportSource(h.editor.scope)).toBeNull();
    expect(h.prompts).toEqual([]);
    expect(h.calls.loadDocument).toBeUndefined();
    expect(h.statuses).toEqual([
      "importing Budget.xlsx via Spreadsheet…",
      "imported Budget.xlsx",
    ]);
  });

  test("a file with nothing in it is refused at the door: no importer, no question, no document made for it", async () => {
    covers("command:paged.file.openIdml");
    for (const name of ["empty.csv", "empty.docx", "empty.png", "empty.idml"])
      for (const noDocument of [false, true]) {
        const h = harness({ dirty: true, noDocument });
        const ran: string[] = [];
        h.editor.registries.importers.register({
          id: "t.any",
          title: "Any",
          extensions: [".csv", ".docx", ".png"],
          async import(request: { name: string }) {
            ran.push(request.name);
          },
        } as never);
        h.pick(new File([], name));
        await h.registry.invoke("paged.file.openIdml");
        const { toasts } = operationFeedbackOf(h.editor.scope).snapshot();
        expect(toasts.map((x) => x.text.sentence)).toEqual([
          `Could not open ${name}: the file is empty. Nothing changed.`,
        ]);
        expect([ran, h.prompts, h.warnings]).toEqual([[], [], []]);
        expect(h.calls.newBlankDocument).toBeUndefined();
        expect(h.calls.loadDocument).toBeUndefined();
      }
  });

  test("a file the platform cannot read is a failed open, not an unhandled error", async () => {
    covers("command:paged.file.openIdml");
    for (const name of ["gone.idml", "gone.docx", "gone.png"]) {
      const h = harness({ dirty: true });
      const file = new File([new Uint8Array(8)], name);
      const refuse = () =>
        Promise.reject(new DOMException("moved", "NotReadableError"));
      file.arrayBuffer = refuse;
      file.slice = () => ({ arrayBuffer: refuse }) as unknown as Blob;
      h.pick(file);
      await h.registry.invoke("paged.file.openIdml");
      const { toasts } = operationFeedbackOf(h.editor.scope).snapshot();
      expect(toasts[0]?.text.sentence).toStartWith(
        `Could not open ${name}: the file could not be read`,
      );
      expect(toasts[0]?.report.detail).toContain("moved");
      expect(h.prompts).toEqual([]);
      expect(h.calls.loadDocument).toBeUndefined();
    }
  });

  test("an importer's failure is said in its own words, the error behind Details, and the parked name is cleared", async () => {
    covers("command:paged.file.openIdml");
    const h = harness({});
    h.editor.registries.importers.register({
      id: "t.bad",
      title: "Broken",
      extensions: [".bad"],
      async import() {
        throw new Error("the workbook is damaged.", {
          cause: new Error("zip: no EOCD"),
        });
      },
    } as never);
    h.pick(new File([new Uint8Array([1])], "x.bad"));
    await h.registry.invoke("paged.file.openIdml");
    const { toasts } = operationFeedbackOf(h.editor.scope).snapshot();
    expect(toasts.map((x) => x.text.sentence)).toEqual([
      "Could not open x.bad: the workbook is damaged. Nothing changed.",
    ]);
    expect(toasts[0]!.report.detail).toBe("Error: zip: no EOCD");
    // One that had written something first is not said to have changed
    // nothing.
    Object.assign(h.editor.client, {
      documentRevision: { docId: "d1", revision: 1 },
      isCurrent: () => false,
    });
    await h.registry.invoke("paged.file.openIdml");
    expect(
      operationFeedbackOf(h.editor.scope).snapshot().toasts[0]!.text.change,
    ).toBe("");
    expect(takePendingImportSource(h.editor.scope)).toBeNull();
  });

  test("UXI-FIL-001: an importer that could not open its document leaves the failure in Problems, and a later open of that file takes it out", async () => {
    covers("command:paged.file.openIdml");
    const h = harness({});
    const client = h.editor.client as { openDocument?: string };
    client.openDocument = "d1";
    let damaged = true;
    h.editor.registries.importers.register({
      id: "t.package",
      title: "Package",
      extensions: [".pkg"],
      // It words its own failure (the loader's entry in Problems says the
      // same) and does not throw, as paged.publish's IDML importer.
      async import(request: { name: string }) {
        allowImportReplace(h.editor.scope);
        if (!damaged) {
          client.openDocument = "d2";
          return;
        }
        operationFeedbackOf(h.editor.scope).report({
          action: `open ${request.name}`,
          outcome: "recoverable-failure",
          document: "unchanged",
          key: openFailureKey(request.name),
          channel: "problem",
        });
      },
    } as never);
    const problems = () =>
      operationFeedbackOf(h.editor.scope)
        .snapshot()
        .problems.map((p) => p.key);
    h.pick(new File([new Uint8Array([1])], "x.pkg"));
    await h.registry.invoke("paged.file.openIdml");
    expect(problems()).toEqual([openFailureKey("x.pkg")]);
    expect(h.calls.markSaved).toBeUndefined();
    expect(h.statuses.at(-1)).toBe("import failed: x.pkg via Package");
    damaged = false;
    await h.registry.invoke("paged.file.openIdml");
    expect(problems()).toEqual([]);
  });

  test("a file the engine cannot load fails the open in the status line", async () => {
    covers("command:paged.file.openIdml");
    const h = harness({ loadFails: true });
    h.pick(idml());
    await h.registry.invoke("paged.file.openIdml");
    expect(h.calls.setHandle).toBeUndefined();
    expect(h.statuses.at(-1)).toBe("load failed: Error: not an IDML package");
    // UXI-FIL-001 (F-02): said where it is seen, and nothing was reset or
    // renamed: the open document is the one on screen.
    expect(h.warnings).toContain(
      "Brochure.idml could not be opened: the file is damaged or uses something Paged cannot read. The open document is unchanged.",
    );
    expect(h.calls.resetForNewDocument).toBeUndefined();
    expect(h.calls.setSourceName).toBeUndefined();
  });

  test("UXI-FIL-001: a file that is no package is refused before anything is asked or loaded", async () => {
    covers("command:paged.file.openIdml");
    const h = harness({ dirty: true, confirm: true });
    h.pick(new File([new Uint8Array([104, 105])], "notes.txt"));
    await h.registry.invoke("paged.file.openIdml");
    expect(h.prompts).toEqual([]);
    expect(h.calls.loadDocument).toBeUndefined();
    expect(h.calls.resetForNewDocument).toBeUndefined();
    expect(h.warnings).toEqual([
      "notes.txt was not opened: it is not a Paged or IDML document. The open document is unchanged.",
    ]);
  });
});

describe("a resolved drop does what its label said (editor ADR 1205)", () => {
  const sinks = (h: ReturnType<typeof harness>) => ({
    setStatus: (s: string) => void h.statuses.push(s),
    pushWarning: (w: string) => void h.warnings.push(w),
  });
  const png = () =>
    new File([new Uint8Array([1, 2, 3])], "photo.png", { type: "image/png" });

  test("UXI-T64: a refusal reports its reason and changes nothing", async () => {
    covers("command:paged.file.openIdml");
    const h = harness({ dirty: true });
    await dropFileAs(
      h.editor as never,
      new File([new Uint8Array([1])], "notes.txt"),
      { clientX: 1, clientY: 1 },
      {
        intent: "reject",
        label: "Paged cannot open .txt files",
        reason: "It opens Paged and InDesign (IDML) documents.",
        provisional: false,
      },
      sinks(h),
    );
    expect(h.warnings).toEqual([
      "Paged cannot open .txt files. It opens Paged and InDesign (IDML) documents.",
    ]);
    expect(h.calls.documentMeta).toBeUndefined();
    expect(h.calls.loadDocument).toBeUndefined();
  });

  test("a picture for the frame under the pointer goes to Place with that frame", async () => {
    covers("command:paged.insert.placeImage");
    const h = harness({});
    const placed: unknown[] = [];
    h.registry.register({
      id: PLACE_DROPPED_COMMAND,
      title: "Place",
      handler: (_p: unknown, payload: unknown) => void placed.push(payload),
    });
    await dropFileAs(
      h.editor as never,
      png(),
      { clientX: 5, clientY: 6 },
      {
        intent: "place-in-frame",
        frame: { kind: "rectangle", id: "uHit" },
        label: "Place photo.png in this frame",
        reason: null,
        provisional: false,
      },
      sinks(h),
    );
    expect(placed).toEqual([
      {
        file: {
          name: "photo.png",
          bytes: new Uint8Array([1, 2, 3]),
          mimeType: "image/png",
        },
        at: { clientX: 5, clientY: 6 },
        into: { kind: "rectangle", id: "uHit" },
      },
    ]);
  });

  test("UXI-T63: a document over an edited one opens through the replace question", async () => {
    covers("command:paged.file.openIdml");
    const h = harness({ dirty: true, confirm: false });
    await dropFileAs(
      h.editor as never,
      idml(),
      { clientX: 5, clientY: 6 },
      {
        intent: "replace-document",
        label: "Open Brochure.idml in place of this document",
        reason: "You will be asked to save your changes first.",
        provisional: false,
      },
      sinks(h),
    );
    // Asked, answered Cancel (the platform confirm's false): nothing loads.
    expect(h.prompts.length).toBe(1);
    expect(h.calls.loadDocument).toBeUndefined();
  });
});

describe("File ▸ New from a brief… (paged.file.newFromBrief)", () => {
  test("opens the assistant's brief view and touches no document", async () => {
    covers("command:paged.file.newFromBrief");
    let opened = 0;
    const r = createCommandRegistry(() => null);
    r.register(buildNewFromBriefCommand(() => void opened++));
    await r.invoke("paged.file.newFromBrief");
    expect(opened).toBe(1);
  });

  // UX audit F-25 (ADR 252): with no AI service the command is not
  // offered — the palette hides it, the menu greys it — and does nothing.
  test("F-25: offered only while the AI service is not known to be missing", async () => {
    covers("command:paged.file.newFromBrief");
    let opened = 0;
    const r = createCommandRegistry(() => null);
    r.register(buildNewFromBriefCommand(() => void opened++));
    const when = r.get("paged.file.newFromBrief")?.when as
      ((state: unknown) => boolean) | undefined;
    try {
      resetAiAvailability();
      expect(when?.(null)).toBe(true);
      setAiAvailability("available");
      expect(when?.(null)).toBe(true);
      setAiAvailability("unavailable");
      expect(when?.(null)).toBe(false);
      await r.invoke("paged.file.newFromBrief");
      expect(opened).toBe(0);
    } finally {
      resetAiAvailability();
    }
  });
});

// UX audit F-03 (ADR 258): a picture dropped on an open document is placed
// where it lands, as InDesign does; anything else, or a drop with no
// document, opens as before.
describe("a file dropped on the canvas (F-03)", () => {
  const png = () =>
    new File([new Uint8Array([1, 2, 3])], "photo.png", {
      type: "image/png",
    });

  // The engine's list (engine ADR 1537), so a camera's DNG and an AVIF are
  // pictures here as they are everywhere.
  test("pictures place, artwork and documents do not", () => {
    const places = (name: string, type = "") => isPicture({ name, type });
    expect(places("a.png", "image/png")).toBe(true);
    for (const name of ["a.JPG", "layers.psd", "a.avif", "a.dng", "a.jxl"])
      expect([name, places(name)]).toEqual([name, true]);
    for (const name of ["a.svg", "a.pdf", "a.ai", "a.eps", "a.dxf"])
      expect([name, places(name)]).toEqual([name, false]);
    expect(places("doc.idml")).toBe(false);
    expect(places("book.xlsx")).toBe(false);
    // The Place command puts artwork into a frame, all but a DXF.
    for (const name of ["a.png", "a.svg", "a.pdf", "a.ai", "a.eps"])
      expect([name, isPicture({ name, type: "" }, true)]).toEqual([name, true]);
    expect(isPicture({ name: "a.dxf", type: "" }, true)).toBe(false);
  });

  const editor = (pageCount: number | null) => {
    const placed: unknown[] = [];
    const imported: string[] = [];
    const commands = createCommandRegistry(() => null);
    commands.register({
      id: PLACE_DROPPED_COMMAND,
      title: "Place image…",
      handler: (_e, payload) => void placed.push(payload),
    });
    const importers = createImporterRegistry();
    importers.register({
      id: "t.png",
      title: "PNG",
      extensions: [".png"],
      import: async (f: { name: string }) => void imported.push(f.name),
    } as never);
    const e = {
      scope: createEditorScope(),
      document: {
        handle: pageCount === null ? null : { pageCount },
      },
      registries: { commands, importers },
    };
    return { e: e as never, placed, imported };
  };
  const sinks = { setStatus: () => {}, pushWarning: () => {} };

  test("a picture dropped on an open document is placed at the drop point", async () => {
    covers("command:paged.insert.placeImage");
    const { e, placed, imported } = editor(2);
    await dropFile(e, png(), { clientX: 30, clientY: 40 }, sinks);
    expect(imported).toEqual([]);
    expect(placed).toHaveLength(1);
    const [payload] = placed as Array<{
      file: { name: string; bytes: Uint8Array; mimeType: string };
      at: { clientX: number; clientY: number };
    }>;
    expect(payload.at).toEqual({ clientX: 30, clientY: 40 });
    expect(payload.file.name).toBe("photo.png");
    expect([...payload.file.bytes]).toEqual([1, 2, 3]);
  });

  test("a picture with nothing in it is not placed, and the refusal says so", async () => {
    const { e, placed, imported } = editor(2);
    const at = { clientX: 30, clientY: 40 };
    const empty = new File([], "photo.png", { type: "image/png" });
    await dropFile(e, empty, at, sinks);
    await dropFileAs(
      e,
      empty,
      at,
      {
        intent: "place",
        label: "Place photo.png",
        reason: null,
        provisional: false,
      },
      sinks,
    );
    expect([placed, imported]).toEqual([[], []]);
    const { scope } = e as { scope: ReturnType<typeof createEditorScope> };
    const { toasts } = operationFeedbackOf(scope).snapshot();
    expect(toasts.map((x) => [x.text.sentence, x.count])).toEqual([
      ["Could not place photo.png: the file is empty. Nothing changed.", 2],
    ]);
  });
});

// UX audit F-03, no document open (ADR 262): every accepted file gives a
// document. A picture is one to the engine, a page of its size (engine ADR
// 1537); a file whose importer only adds content (a workbook) gets a US
// Letter document and is imported into it; an importer that opens a
// document of its own (Word, PowerPoint, PDF, IDML) is left to do so.
describe("a file opened with no document (F-03)", () => {
  const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  const picture = (name = "photo.png", type = "image/png") =>
    new File([new Uint8Array(PNG)], name, { type });
  const importerInto = (
    h: ReturnType<typeof harness>,
    ext: string,
    opens: boolean,
  ) => {
    const runs: Array<string | null> = [];
    h.editor.registries.importers.register({
      id: `t${ext}`,
      title: ext,
      extensions: [ext],
      async import() {
        runs.push(h.editor.document.handle?.docId ?? null);
        // An importer that opens a document goes through the open
        // orchestration, which marks the import session.
        if (opens) allowImportReplace(h.editor.scope);
      },
    } as never);
    return runs;
  };
  const sinks = { setStatus: () => {}, pushWarning: () => {} };

  test("a picture opens as the engine's document of it, however it arrives", async () => {
    covers("command:paged.file.openIdml");
    for (const how of ["dropped", "File ▸ Open…"] as const) {
      const h = harness({ noDocument: true });
      const imported = importerInto(h, ".png", false);
      if (how === "dropped") {
        const at = { clientX: 30, clientY: 40 };
        await dropFile(h.editor as never, picture(), at, sinks);
      } else {
        h.pick(picture());
        await h.registry.invoke("paged.file.openIdml");
      }
      expect(h.calls.loadDocument?.map((c) => c[0])).toEqual([PNG]);
      expect(h.calls.newBlankDocument).toBeUndefined();
      expect(imported).toEqual([]);
      expect(h.prompts).toEqual([]);
      // Named after the picture, and never saved over it.
      expect(h.calls.setSourceName?.at(-1)).toEqual(["photo"]);
      expect(importedSourceName(h.editor.scope)).toBe("photo.png");
      expect(getOpenFileHandle(h.editor.scope)).toBeNull();
    }
  });

  test("with a document open, a picture that is opened is a document too, never a preview beside it (ADR 262, amended)", async () => {
    const h = harness({ dirty: true, confirm: true });
    const imported = importerInto(h, ".png", false);
    await dropFile(h.editor as never, picture(), null, sinks);
    expect(h.prompts).toHaveLength(1);
    expect(h.calls.loadDocument).toHaveLength(1);
    expect(imported).toEqual([]);
  });

  test("where that would replace an edited document, 'no' keeps it", async () => {
    const h = harness({ dirty: true, confirm: false });
    await dropFile(h.editor as never, picture(), null, sinks);
    expect(h.prompts).toHaveLength(1);
    expect(h.calls.loadDocument).toBeUndefined();
  });

  test("a drawing goes to its importer with a document open, and is a document without one", async () => {
    const svg = () => picture("art.svg", "image/svg+xml");
    const over = harness({});
    const into = importerInto(over, ".svg", false);
    await dropFile(over.editor as never, svg(), null, sinks);
    expect(into).toEqual(["d1"]);
    expect(over.calls.loadDocument).toBeUndefined();

    const empty = harness({ noDocument: true });
    const none = importerInto(empty, ".svg", false);
    await dropFile(empty.editor as never, svg(), null, sinks);
    expect(none).toEqual([]);
    expect(empty.calls.loadDocument).toHaveLength(1);
  });

  test("a PDF, an Illustrator file and a DXF go to their readers", async () => {
    for (const ext of [".pdf", ".ai", ".dxf"]) {
      const h = harness({ noDocument: true });
      const runs = importerInto(h, ext, true);
      await dropFile(h.editor as never, picture(`art${ext}`, ""), null, sinks);
      expect([ext, runs]).toEqual([ext, [null]]);
      expect(h.calls.loadDocument).toBeUndefined();
    }
  });

  test("a workbook gets a US Letter document and is imported into it", async () => {
    covers("command:paged.file.openIdml");
    const h = harness({ noDocument: true });
    const runs = importerInto(h, ".xlsx", false);
    h.pick(new File([new Uint8Array([7])], "Budget.xlsx"));
    await h.registry.invoke("paged.file.openIdml");
    // Once with nothing open (it lands in its panel), once into the new
    // document, where it places its range.
    expect(runs).toEqual([null, "d1"]);
    expect(h.calls.newBlankDocument?.map((c) => c.slice(0, 2))).toEqual([
      [612, 792],
    ]);
    expect(h.prompts).toEqual([]);
  });

  test("that document has the size of the profile's own", async () => {
    const h = harness({ noDocument: true });
    importerInto(h, ".xlsx", false);
    const budget = new File([new Uint8Array([7])], "Budget.xlsx");
    await dropFile(h.editor as never, budget, null, {
      ...sinks,
      defaultSizePt: [1400, 900],
    });
    expect(h.calls.newBlankDocument?.map((c) => c.slice(0, 2))).toEqual([
      [1400, 900],
    ]);
  });

  test("a workbook chosen while another file still loads goes into that file once it lands, and only there", async () => {
    const h = harness({ noDocument: true });
    const runs: Array<string | null> = [];
    h.editor.registries.importers.register({
      id: "t.xlsx",
      title: "Excel",
      extensions: [".xlsx"],
      async import() {
        // The other file's load lands while the workbook imports.
        h.editor.document.handle = {
          ...(h.editor.document.handle ?? {}),
          docId: "other",
          pageCount: 1,
          pageIds: ["p1"],
          pageSizesPt: [[612, 792]],
        } as typeof h.editor.document.handle;
        runs.push(h.editor.document.handle?.docId ?? null);
      },
    } as never);
    h.pick(new File([new Uint8Array([7])], "Budget.xlsx"));
    await h.registry.invoke("paged.file.openIdml");
    expect(runs).toEqual(["other"]);
    expect(h.calls.newBlankDocument).toBeUndefined();
  });

  test("an importer that opens its own document is not given a blank one", async () => {
    const h = harness({ noDocument: true });
    const runs = importerInto(h, ".docx", true);
    h.pick(new File([new Uint8Array([7])], "Letter.docx"));
    await h.registry.invoke("paged.file.openIdml");
    expect(runs).toEqual([null]);
    expect(h.calls.newBlankDocument).toBeUndefined();
  });

  test("with a document open, a workbook only goes to its importer", async () => {
    const h = harness({});
    const runs = importerInto(h, ".xlsx", false);
    h.pick(new File([new Uint8Array([7])], "Budget.xlsx"));
    await h.registry.invoke("paged.file.openIdml");
    expect(runs).toEqual(["d1"]);
    expect(h.calls.newBlankDocument).toBeUndefined();
  });

  test("F-08: a document an importer opened reads clean once the import settled", async () => {
    covers("command:paged.file.openIdml");
    const h = harness({ noDocument: true });
    // The importer builds the opened document with mutations after the
    // open (paged.doc's styles and pour); the open itself is no edit.
    const marks: number[] = [];
    h.editor.registries.importers.register({
      id: "t.docx",
      title: "Word",
      extensions: [".docx"],
      async import() {
        allowImportReplace(h.editor.scope);
        marks.push(h.calls.markSaved?.length ?? 0);
      },
    } as never);
    h.pick(new File([new Uint8Array([7])], "Letter.docx"));
    await h.registry.invoke("paged.file.openIdml");
    // Marked after the importer finished, not before.
    expect(marks).toEqual([0]);
    expect(h.calls.markSaved).toHaveLength(1);
  });

  test("F-08: a workbook's minted document reads clean; one added to an open document does not", async () => {
    const fresh = harness({ noDocument: true });
    importerInto(fresh, ".xlsx", false);
    fresh.pick(new File([new Uint8Array([7])], "Budget.xlsx"));
    await fresh.registry.invoke("paged.file.openIdml");
    expect(fresh.calls.markSaved).toHaveLength(1);
    // The workbook names it and is its source, never where it saves.
    expect(documentRecordOf(fresh.editor.scope).sourceName()).toBe("Budget");
    expect(importedSourceName(fresh.editor.scope)).toBe("Budget.xlsx");
    expect(getOpenFileHandle(fresh.editor.scope)).toBeNull();

    // Into the user's own document the range IS an edit.
    const open = harness({});
    importerInto(open, ".xlsx", false);
    open.pick(new File([new Uint8Array([7])], "Budget.xlsx"));
    await open.registry.invoke("paged.file.openIdml");
    expect(open.calls.markSaved).toBeUndefined();
    expect(documentRecordOf(open.editor.scope).sourceName()).toBeNull();
  });

  test("F-08: an import the user declined or that failed marks nothing", async () => {
    const h = harness({ dirty: true });
    h.editor.registries.importers.register({
      id: "t.docx",
      title: "Word",
      extensions: [".docx"],
      async import() {
        throw replaceDeclinedError();
      },
    } as never);
    h.pick(new File([new Uint8Array([7])], "Letter.docx"));
    await h.registry.invoke("paged.file.openIdml");
    expect(h.calls.markSaved).toBeUndefined();
  });

  test("a picture the engine cannot read says so and opens nothing", async () => {
    const h = harness({ noDocument: true, loadFails: true });
    await dropFile(h.editor as never, picture("broken.png"), null, {
      ...sinks,
      pushWarning: (w) => void h.warnings.push(w),
    });
    expect(h.calls.setHandle).toBeUndefined();
    expect(h.warnings.join()).toContain("broken.png could not be opened");
  });
});

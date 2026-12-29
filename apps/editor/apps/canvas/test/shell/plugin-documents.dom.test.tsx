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

// A plugin under several open documents (editor ADR 1250, decision 10;
// extensions ADR 1117), in the Direct Layout shell over the real engine:
// which document its doors address the moment the user switches, what it
// is told, where work that outlasts a switch lands, and what it had the
// editor show for a document.

import { act, cleanup, fireEvent } from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";
import { useEffect, useLayoutEffect, useRef } from "react";

import type {
  BundleHost,
  DocumentOpenedEvent,
  ElementId,
} from "@paged-media/plugin-api";
import { createBundleHost } from "@paged-media/plugin-sdk";
import {
  closeDocument,
  closeDocumentTab,
  documentSessionsOf,
  editorShown,
  useOwnEditorScope,
  usePaged,
} from "@paged-media/shell";

import {
  useOutputWatch,
  useSourceModules,
} from "../../src/panels/output/export-center/sources";
import { createOpenDocuments } from "../../src/plugins/plugin-open-documents";
import { createWillSaveRegistry } from "../../src/plugins/plugin-will-save";
import {
  countingHandle,
  disposeFileShell,
  mountFileShell,
  settle,
  type FileShell,
} from "./support/file-shell";

afterEach(() => {
  cleanup();
  disposeFileShell();
});

/** The editor's own wiring of one bundle's host (`app/plugin-bundles.tsx`),
 *  handed to the test. */
function Plugin({ onHost }: { onHost(host: BundleHost): void }) {
  const paged = usePaged();
  const scope = useOwnEditorScope();
  const live = useRef(paged);
  useLayoutEffect(() => {
    live.current = paged;
  });
  useEffect(() => {
    const willSave = createWillSaveRegistry();
    const documents = createOpenDocuments(scope, () => live.current, willSave);
    const { host, dispose } = createBundleHost(
      () => editorShown(live.current) as never,
      {
        id: "media.paged.test",
        name: "test",
        version: "1.0.0",
        apiVersion: "^0.2",
        capabilities: {
          document: { read: "broad", write: "broad" },
          rendering: ["overlay"],
        },
        contributes: {
          views: ["media.paged.test.view"],
        },
      },
      {
        openDocuments: documents.backend,
        willSave,
      },
    );
    onHost(host);
    return () => {
      dispose();
      documents.dispose();
    };
  }, [scope, onHost]);
  return null;
}

/** What the export surfaces know of the modules' own files. */
function Outputs({
  onModules,
}: {
  onModules(modules: readonly string[]): void;
}) {
  useOutputWatch();
  const modules = useSourceModules();
  useLayoutEffect(() => onModules(modules));
  return null;
}

const tab = (name: string) =>
  [...document.querySelectorAll<HTMLElement>("[data-dl-document-tab]")].find(
    (t) => t.textContent === name,
  )!;

async function show(name: string) {
  await act(async () => {
    fireEvent.click(tab(name));
  });
  await settle();
}

const bytesOf = async (h: { getFile(): Promise<File> }) =>
  new Uint8Array(await (await h.getFile()).arrayBuffer());

/** A and B open, B on screen, with a plugin that saw both open. */
async function both(): Promise<{
  s: FileShell;
  host: BundleHost;
  a: string;
  b: string;
  opens: DocumentOpenedEvent[];
}> {
  let host!: BundleHost;
  const onHost = (h: BundleHost) => {
    host = h;
  };
  const s = await mountFileShell({
    several: true,
    children: <Plugin onHost={onHost} />,
  });
  const opens: DocumentOpenedEvent[] = [];
  host.document.onDidOpen((e) => opens.push(e));
  await s.open(s.a);
  const a = host.document.activeId()!;
  await s.open(s.b);
  return { s, host, a, b: host.document.activeId()!, opens };
}

async function addFrame(host: BundleHost): Promise<ElementId> {
  const [page] = await host.document.collection<{ selfId: string }>("pages");
  const out = await host.document.mutate({
    op: "insertTextFrame",
    args: { pageId: page!.selfId, bounds: [10, 10, 60, 60] },
  });
  if (!out.applied) throw new Error(String(out.error));
  return out.createdId!;
}

const undoSteps = async (host: BundleHost) =>
  (await host.document.undoLog())?.undoLen;

describe("a plugin under several open documents", () => {
  test("it hears each document once as new, and again as one come back to", async () => {
    const { s, host, a, b, opens } = await both();
    expect(a).not.toBe(b);
    expect(opens.map((e) => [e.docId, e.returning])).toEqual([
      [a, undefined],
      [b, undefined],
    ]);
    expect(opens[1]!.pageIds).toHaveLength(2);
    await show("A");
    expect(host.document.activeId()).toBe(a);
    expect(opens.at(-1)).toMatchObject({ docId: a, returning: true });
    // The last one closed: there is none, and nothing opened.
    const sessions = documentSessionsOf(s.scope);
    const heard: Array<string | null> = [];
    host.document.onDidChangeActive((e) => heard.push(e.docId));
    for (const { key } of sessions.snapshot().open)
      await act(() => sessions.drop(key));
    await settle();
    expect(host.document.activeId()).toBeNull();
    expect(heard).toEqual([b, null]);
  });

  test("its doors address the new document as soon as it is on screen", async () => {
    const { s, host, a } = await both();
    let seen: number | undefined;
    host.document.onDidOpen(() => {
      // Before React has drawn the switch.
      void host.document
        .collection("pages")
        .then((pages) => (seen = pages.length));
    });
    await show("A");
    expect(host.document.activeId()).toBe(a);
    expect(seen).toBe(1);
    expect(await s.pageCount()).toBe(1);
  });

  test("before another document comes, it writes what it still holds into this one", async () => {
    const { host, a, b } = await both();
    const written: Array<[string | null, true | undefined]> = [];
    host.document.onWillSave(async (e) => {
      await Promise.resolve();
      written.push([host.document.activeId(), e.switching]);
      await addFrame(host);
    });
    await show("A");
    expect(written).toEqual([[b, true]]);
    expect(await undoSteps(host.forDocument(b)!)).toBe(1);
    expect(await undoSteps(host.forDocument(a)!)).toBe(0);
  });

  test("what it cannot write there keeps the document on screen until the person says so", async () => {
    const { s, host, a, b } = await both();
    host.document.onWillSave(async () => {
      throw new Error("The frame is locked.");
    });
    await show("A");
    expect(host.document.activeId()).toBe(b);
    expect(document.body.textContent).toContain("The frame is locked.");
    await s.click("unprepared-keep");
    expect(host.document.activeId()).toBe(b);
    await show("A");
    await s.click("unprepared-proceed");
    await settle();
    expect(host.document.activeId()).toBe(a);
  });

  test("what it still holds is an edit the close asks about", async () => {
    const { s, host, b } = await both();
    let held = true;
    host.document.onWillSave(async (e) => {
      if (!held) return;
      held = false;
      expect(e.switching).toBe(true);
      await addFrame(host);
    });
    const sessions = documentSessionsOf(s.scope);
    await act(async () => {
      void closeDocumentTab(s.live(), sessions.snapshot().active.key);
    });
    await settle();
    expect(s.dialog()).not.toBeNull();
    await s.click("replace-document-keep");
    expect(host.document.activeId()).toBe(b);
  });

  test("what it cannot write keeps the document open when the person goes on editing", async () => {
    const { s, host, b } = await both();
    host.document.onWillSave(async () => {
      throw new Error("The frame is locked.");
    });
    const open = () => documentSessionsOf(s.scope).snapshot().open.length;
    await act(async () => {
      void closeDocument(s.editor());
    });
    await settle();
    expect(document.body.textContent).toContain("The frame is locked.");
    await s.click("unprepared-keep");
    expect(open()).toBe(2);
    expect(host.document.activeId()).toBe(b);

    await act(async () => {
      void closeDocument(s.editor());
    });
    await settle();
    await s.click("unprepared-proceed");
    await settle();
    expect(open()).toBe(1);
  });

  test("work begun in one document lands there, with its selection, while another is on screen", async () => {
    const { s, host, a, b } = await both();
    const here = host.forDocument(b)!;
    await show("A");
    let made!: ElementId;
    await act(async () => {
      made = await addFrame(here);
      await here.selection.set([made]);
    });
    await settle();
    expect(await undoSteps(here)).toBe(1);
    expect(await undoSteps(host)).toBe(0);
    expect(s.probe.selection).toEqual([]);
    expect(host.selection.get()).toEqual([]);
    await show("B");
    expect(s.probe.selection).toEqual([made]);
    // A change in A is not one in B.
    let changes = 0;
    host.document.onDidChange(() => changes++);
    await act(async () => {
      await addFrame(host.forDocument(a)!);
    });
    expect(changes).toBe(0);
    await act(async () => {
      await addFrame(host);
    });
    expect(changes).toBe(1);
  });

  test("what it has the editor show is the document's: its view, its kind, its drawing", async () => {
    const { s, host } = await both();
    host.contribute.view({
      id: "media.paged.test.view",
      title: "Sorter",
      render: () => <p data-test-view>the slides of this document</p>,
    });
    const grid = host.overlay.layer("grid");
    const view = () => document.querySelector("[data-test-view]");
    const context = () => s.registries.documentContext.get()?.type ?? null;
    await act(async () => {
      s.registries.documentContext.set(host.manifest.id, "deck");
      host.shell.showView("media.paged.test.view");
      grid.set([
        { kind: "line", pageId: "p", from: [0, 0], to: [9, 9] } as never,
      ]);
    });
    await settle();
    const drawn = () =>
      (
        s.registries.commands.liveEditor!() as ReturnType<typeof usePaged>
      ).overlaySignals.overlayLayers.map((l) => l.shapes.length);
    expect(view() === null).toBe(false);
    expect(context()).toBe("deck");
    expect(drawn()).toEqual([1]);
    await show("A");
    expect(view() === null).toBe(true);
    expect(context()).toBeNull();
    expect(drawn()).toEqual([]);
    await show("B");
    expect(view() === null).toBe(false);
    expect(context()).toBe("deck");
    expect(drawn()).toEqual([1]);
    await act(async () => grid.dispose());
    expect(drawn()).toEqual([]);
  });

  test("two publications of its kind: each offers its file format, and one of no kind does not", async () => {
    const seen: { modules: readonly string[] } = { modules: [] };
    const onModules = (modules: readonly string[]) => {
      seen.modules = modules;
    };
    const s = await mountFileShell({
      several: true,
      children: <Outputs onModules={onModules} />,
    });
    const { documentContext } = s.registries;
    // A module says what a document is as soon as it is on screen, so from
    // one deck to the next the kind never changes.
    let decks = true;
    const off = documentSessionsOf(s.scope).switched.subscribe(() => {
      if (decks) documentContext.set("media.paged.slide", "deck");
    });
    await act(async () => {
      documentContext.set("media.paged.slide", "deck");
    });
    await s.open(s.a);
    expect(seen.modules).toEqual(["media.paged.slide"]);
    await s.open(s.b);
    expect(seen.modules).toEqual(["media.paged.slide"]);
    decks = false;
    await s.open(countingHandle("C.paged", await bytesOf(s.a)));
    expect(seen.modules).toEqual([]);
    await show("B");
    expect(seen.modules).toEqual(["media.paged.slide"]);
    off();
  });
});

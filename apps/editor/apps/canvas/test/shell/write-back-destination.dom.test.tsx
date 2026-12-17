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

// Where Save writes (editor ADR 1248): Direct Layout R01 and A5. The whole
// PagedShell in happy-dom over the real engine, File ▸ Open through the
// platform's file picker (stubbed with file handles that count their
// writes), the replace question, and the app's own save (`savePagedFile`)
// as the question's Save.
//
// R01: file A is open and edited; B is picked to replace it. Until B's load
// lands, A stays the destination: a cancelled question, a failed load, a
// cancelled picker or the input fallback change nothing, and Save in the
// question writes A to A's file. B's handle sees no write and B's identity
// is declared only once its load landed.
//
// A5: an imported source (an IDML package) is never written: its first save
// asks for a `.paged` destination, which every later save writes to.

import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";
import { useEffect } from "react";

import { CanvasClient } from "@paged-media/client";
import {
  PagedShell,
  createEditorScope,
  documentSaver,
  getOpenFileHandle,
  setDocumentSaver,
  setDocumentSourceSink,
  useRegistries,
  type DestinationChoice,
  type DocumentSource,
  type EditorScope,
  type ModeContribution,
  type ShellRegistries,
} from "@paged-media/shell";
import { covers, gestureFixture } from "@paged-media/test-kit";

import { savePagedFile } from "../../src/app/save-paged";
import { EngineWorker, headlessEngine } from "../panels/engine-worker";

const MODES: ModeContribution[] = [
  {
    id: "design",
    title: "Design",
    icon: "mode-design",
    order: 0,
    slots: { left: "test.left" },
  },
];

const OPEN = "paged.file.openIdml";

function Capture({ onRegistries }: { onRegistries(r: ShellRegistries): void }) {
  const registries = useRegistries();
  useEffect(() => {
    onRegistries(registries);
  }, [registries, onRegistries]);
  return null;
}

const disposers: Array<() => void> = [];
afterEach(() => {
  for (const d of disposers.splice(0)) d();
  cleanup();
});

async function settle() {
  for (let i = 0; i < 8; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
}

/** A file handle as `showOpenFilePicker` / `showSaveFilePicker` hand them
 *  out, counting every write it is asked for. */
interface CountingHandle {
  readonly name: string;
  /** `createWritable` calls: a write was begun. */
  opened: number;
  /** `write` calls: bytes reached the file. */
  writes: number;
  getFile(): Promise<File>;
  queryPermission(): Promise<PermissionState>;
  createWritable(): Promise<{
    write(data: BufferSource | Blob): Promise<void>;
    close(): Promise<void>;
  }>;
  isSameEntry(other: unknown): Promise<boolean>;
}

function countingHandle(name: string, bytes: Uint8Array): CountingHandle {
  const h: CountingHandle = {
    name,
    opened: 0,
    writes: 0,
    getFile: async () => new File([bytes.slice()], name),
    queryPermission: async () => "granted",
    createWritable: async () => {
      h.opened += 1;
      return {
        write: async () => {
          h.writes += 1;
        },
        close: async () => undefined,
      };
    },
    isSameEntry: async (other) => other === h,
  };
  return h;
}

/** What the platform's open picker answers next: a handle, a cancel
 *  (`AbortError`), or a picker that cannot run (the input fallback). */
type PickerAnswer = CountingHandle | "abort" | "unusable";

/** The platform's open picker, answering `next()`; happy-dom reports
 *  automation, under which the shell never calls a native picker, so the
 *  test says it is a person's browser. */
function stubOpenPicker(next: () => PickerAnswer): void {
  const g = globalThis as { showOpenFilePicker?: unknown };
  const before = g.showOpenFilePicker;
  g.showOpenFilePicker = async () => {
    const answer = next();
    if (answer === "abort")
      throw new DOMException("The user aborted a request.", "AbortError");
    if (answer === "unusable")
      throw new DOMException(
        "Must be handling a user gesture.",
        "SecurityError",
      );
    return [answer];
  };
  Object.defineProperty(navigator, "webdriver", {
    configurable: true,
    value: false,
  });
  disposers.push(() => {
    g.showOpenFilePicker = before;
    delete (navigator as unknown as { webdriver?: boolean }).webdriver;
  });
}

async function mountShell() {
  const { worker } = await headlessEngine();
  const engine = new EngineWorker(worker);
  const client = new CanvasClient({
    workerFactory: () => engine as unknown as Worker,
  });
  // The bytes of two `.paged` files: A of one page, B of two.
  await client.newBlankDocument(612, 792, undefined, { pages: 2 });
  const bBytes = await client.exportPaged();
  await client.newBlankDocument(612, 792);
  const aBytes = await client.exportPaged();

  const scope: EditorScope = createEditorScope();
  // The identity store (editor ADR 264): which source each landed load
  // declared.
  const declared: DocumentSource[] = [];
  setDocumentSourceSink(scope, {
    declare: (_docId, source) => void declared.push(source),
    written: () => undefined,
  });
  // The app's save, as the replace question's Save and Cmd+S run it.
  const downloads: string[] = [];
  let choose: (name: string) => Promise<DestinationChoice> = async () => ({
    kind: "unavailable",
  });
  const asked: string[] = [];
  disposers.push(
    setDocumentSaver(scope, () =>
      savePagedFile({
        scope,
        client,
        willSave: { run: async () => ({ failed: [], timedOut: [] }) },
        sourceName: null,
        download: (_bytes, name) => void downloads.push(name),
        chooseDestination: (name) => {
          asked.push(name);
          return choose(name);
        },
      }),
    ),
  );

  let registries: ShellRegistries | null = null;
  let view!: ReturnType<typeof render>;
  await act(async () => {
    view = render(
      <PagedShell
        client={client}
        scope={scope}
        panels={[
          { id: "test.left", title: "Left", component: () => <p>left</p> },
        ]}
        modes={MODES}
        initialMode="design"
        canvasComponent={() => <div data-test-canvas />}
      >
        <Capture onRegistries={(r) => (registries = r)} />
      </PagedShell>,
    );
  });
  await settle();
  if (!registries) throw new Error("PagedShell did not publish registries");
  const r: ShellRegistries = registries;

  let answer: PickerAnswer = "abort";
  stubOpenPicker(() => answer);

  const s = {
    client,
    scope,
    view,
    declared,
    downloads,
    asked,
    a: countingHandle("A.paged", aBytes),
    b: countingHandle("B.paged", bBytes),
    /** The file the open document saves to. */
    destination: () => getOpenFileHandle(scope),
    pageCount: async () => (await client.documentMeta()).pageCount,
    dirty: async () => (await client.documentMeta()).dirty,
    answerSaveQuestion(next: (name: string) => Promise<DestinationChoice>) {
      choose = next;
    },
    /** File ▸ Open…, the picker answering `next`; resolves once the open
     *  is over. Its replace question is answered by `whileOpen`. */
    async open(next: PickerAnswer, whileOpen?: () => Promise<void>) {
      answer = next;
      let done = false;
      let invocation!: Promise<unknown>;
      await act(async () => {
        invocation = r.commands.invoke(OPEN).finally(() => {
          done = true;
        });
      });
      await settle();
      if (whileOpen) await whileOpen();
      await act(async () => {
        await invocation;
      });
      await settle();
      expect(done).toBe(true);
    },
    /** An edit: the document now has unsaved changes. */
    async edit() {
      const handle = await client.documentMeta();
      const pages = (await client.collection("pages")) as Array<{
        selfId: string;
      }>;
      const reply = await client.mutate({
        op: "insertFrame",
        args: { pageId: pages[0]!.selfId, bounds: [20, 20, 80, 80] },
      } as never);
      expect(reply.kind).toBe("mutationApplied");
      expect(handle.pageCount).toBeGreaterThan(0);
      expect(await s.dirty()).toBe(true);
    },
    /** Cmd+S: the save the editor registered. */
    async save() {
      await act(async () => {
        await documentSaver(scope)!();
      });
      await settle();
    },
    dialog: () =>
      document.querySelector('[data-testid="replace-document-dialog"]'),
    async click(id: string) {
      const b = document.querySelector<HTMLButtonElement>(
        `[data-testid="${id}"]`,
      );
      if (!b) throw new Error(`no ${id} button`);
      await act(async () => {
        fireEvent.click(b);
      });
      await settle();
    },
  };
  return s;
}

/** The shell with file A (`A.paged`, one page) open from its handle and
 *  edited: A is the destination, and the document has unsaved edits. */
async function withEditedA() {
  const s = await mountShell();
  await s.open(s.a);
  expect(s.destination()).toBe(s.a);
  expect(await s.pageCount()).toBe(1);
  await s.edit();
  return s;
}

const declaredHandles = (declared: readonly DocumentSource[]) =>
  declared.flatMap((d) => (d.kind === "fileHandle" ? [d.handle] : []));

describe("Direct Layout R01: the file Save writes to is bound when the load lands", () => {
  test("DL-R01 — Cancel in the replace question: A stays the destination, B sees no write and no identity", async () => {
    covers("command:paged.file.openIdml");
    const s = await withEditedA();
    await s.open(s.b, async () => {
      expect(s.dialog()?.textContent).toContain("Opening B.paged");
      await s.click("replace-document-keep");
    });
    expect(s.destination()).toBe(s.a);
    expect([await s.pageCount(), await s.dirty()]).toEqual([1, true]);
    expect(declaredHandles(s.declared)).not.toContain(s.b);
    // The next save goes to A, never to B.
    await s.save();
    expect([s.a.writes, s.b.opened, s.b.writes]).toEqual([1, 0, 0]);
  });

  test("DL-R01 — a failed load of B: A stays the destination, and a save writes A to A's file", async () => {
    covers("command:paged.file.openIdml");
    const s = await withEditedA();
    // A ZIP's first bytes and nothing the engine can read.
    const broken = countingHandle(
      "Broken.paged",
      new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3, 4, 5, 6, 7, 8]),
    );
    await s.open(broken, () => s.click("replace-document-discard"));
    // The engine kept A: one page, still edited.
    expect([await s.pageCount(), await s.dirty()]).toEqual([1, true]);
    expect(s.destination()).toBe(s.a);
    expect(declaredHandles(s.declared)).not.toContain(broken);
    await s.save();
    expect([s.a.writes, broken.opened, broken.writes]).toEqual([1, 0, 0]);
  });

  test("DL-R01 — Save in the replace question writes A to A's file; only the landed load makes B the destination", async () => {
    covers("command:paged.file.openIdml");
    const s = await withEditedA();
    await s.open(s.b, async () => {
      // The question's Save runs while B is picked and not yet loaded.
      await s.click("replace-document-save");
      expect([s.a.writes, s.b.opened, s.b.writes]).toEqual([1, 0, 0]);
    });
    // B replaced A: two pages, clean, and B's identity and destination.
    expect([await s.pageCount(), await s.dirty()]).toEqual([2, false]);
    expect(s.destination()).toBe(s.b);
    expect(s.declared.at(-1)).toMatchObject({
      kind: "fileHandle",
      handle: s.b,
    });
    // From now on Save writes B; A is left alone.
    await s.edit();
    await s.save();
    expect([s.a.writes, s.b.writes]).toEqual([1, 1]);
  });

  test("DL-R01 — a cancelled picker or the input fallback leaves A the destination", async () => {
    covers("command:paged.file.openIdml");
    const s = await withEditedA();
    // The platform picker cancelled (an AbortError).
    await s.open("abort");
    expect(s.destination()).toBe(s.a);
    // A picker that cannot run falls back to `<input type=file>`; that
    // chooser is cancelled too.
    await s.open("unusable", async () => {
      const input = document.querySelector<HTMLInputElement>(
        "input[data-paged-file-chooser]",
      );
      expect(input).not.toBeNull();
      await act(async () => {
        input!.dispatchEvent(new Event("cancel"));
      });
    });
    expect(s.destination()).toBe(s.a);
    expect([await s.pageCount(), await s.dirty()]).toEqual([1, true]);
    await s.save();
    expect(s.a.writes).toBe(1);
  });
});

describe("Direct Layout A5: Save never overwrites an imported source", () => {
  const idml = () =>
    countingHandle("Targets.idml", gestureFixture("targets").slice());

  test("the first save of an opened IDML asks for a .paged destination, and later saves write there", async () => {
    covers("command:paged.file.openIdml");
    const s = await mountShell();
    const source = idml();
    await s.open(source);
    expect(await s.pageCount()).toBe(2);
    // The IDML package is no destination.
    expect(s.destination()).toBeNull();
    const chosen = countingHandle("Targets.paged", new Uint8Array());
    s.answerSaveQuestion(async () => ({ kind: "picked", handle: chosen }));
    await s.edit();
    await s.save();
    expect(s.asked).toEqual(["Targets.paged"]);
    expect([source.opened, source.writes, chosen.writes]).toEqual([0, 0, 1]);
    expect(s.destination()).toBe(chosen);
    expect(await s.dirty()).toBe(false);
    // The second save asks nothing and writes the chosen file again.
    await s.edit();
    await s.save();
    expect(s.asked).toHaveLength(1);
    expect([source.writes, chosen.writes]).toEqual([0, 2]);
    expect(s.downloads).toEqual([]);
  });

  test("a cancelled destination question saves nothing and writes nothing", async () => {
    covers("command:paged.file.openIdml");
    const s = await mountShell();
    const source = idml();
    await s.open(source);
    s.answerSaveQuestion(async () => ({ kind: "cancelled" }));
    await s.edit();
    await s.save();
    expect(s.asked).toHaveLength(1);
    expect([source.opened, source.writes]).toEqual([0, 0]);
    expect(s.downloads).toEqual([]);
    expect(await s.dirty()).toBe(true);
    expect(s.destination()).toBeNull();
  });

  test("where the platform cannot ask, the save downloads a .paged and the IDML stays untouched", async () => {
    covers("command:paged.file.openIdml");
    const s = await mountShell();
    const source = idml();
    await s.open(source);
    await s.edit();
    await s.save();
    expect(s.asked).toHaveLength(1);
    expect([source.opened, source.writes]).toEqual([0, 0]);
    expect(s.downloads).toHaveLength(1);
    expect(s.downloads[0]).toMatch(/\.paged$/);
  });
});

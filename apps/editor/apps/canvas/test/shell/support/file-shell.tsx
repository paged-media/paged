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

// The whole PagedShell in happy-dom over the real engine, with the
// platform's file pickers stubbed by file handles that count their writes,
// and the app's own save (`savePagedFile`) as Cmd+S and the replace
// question's Save. Shared by the tests of where Save writes (R01, A5) and
// of the save's dialogs (Direct Layout 13.11, 13.12, 13.14).

import { act, fireEvent, render } from "@testing-library/react";
import { expect } from "bun:test";
import { useEffect, useLayoutEffect, type ReactNode } from "react";

import { CanvasClient, type Camera, type ElementId } from "@paged-media/client";
import {
  MULTIPLE_DOCUMENTS_FEATURE,
  createEditorScope,
  documentSaver,
  getOpenFileHandle,
  liveDocumentOf,
  setDocumentSaver,
  setDocumentSourceSink,
  setSaveDoors,
  useCamera,
  useRegistries,
  useSelection,
  type DestinationChoice,
  type DocumentSource,
  type EditorScope,
  type ModeContribution,
  type ShellRegistries,
  usePaged,
  type PagedEditor,
} from "@paged-media/shell";

import {
  savePagedCopy,
  savePagedFile,
  savePagedToLibrary,
  type SaveMode,
  type SavePagedContext,
} from "../../../src/app/save-paged";
import { EngineWorker, headlessEngine } from "../../panels/engine-worker";
import { TestShell } from "../../support/test-shell";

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

function LiveEditor({ onEditor }: { onEditor(editor: PagedEditor): void }) {
  const editor = usePaged();
  useLayoutEffect(() => onEditor(editor));
  return null;
}

/** What the shell shows now: the selection and the camera, with the
 *  setters a test drives them by. */
interface Probe {
  selection: ElementId[];
  select: (ids: ElementId[]) => void;
  camera: Camera | null;
  setCamera: (c: Camera) => void;
  /** Go there as a navigation does: the place left is recorded. */
  navigate: (c: Camera) => void;
}

function Capture({
  onRegistries,
  onProbe,
}: {
  onRegistries(r: ShellRegistries): void;
  /** Hands the latest selection and camera out, after each render. */
  onProbe(p: Probe): void;
}) {
  const registries = useRegistries();
  const selection = useSelection();
  const camera = useCamera();
  useEffect(() => {
    onRegistries(registries);
  }, [registries, onRegistries]);
  useLayoutEffect(() => {
    onProbe({
      selection: selection.elementSelection,
      select: selection.setElementSelection,
      camera: camera.camera,
      setCamera: camera.setCamera,
      navigate: (to) => {
        camera.navigation.record(camera.peekCamera(), to);
        camera.setCamera(to);
      },
    });
  });
  return null;
}

export async function settle() {
  for (let i = 0; i < 8; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
}

/** A file handle as `showOpenFilePicker` / `showSaveFilePicker` hand them
 *  out, counting every write it is asked for. The file keeps its
 *  `lastModified` until it is written (by the editor, or `touch` from
 *  elsewhere). */
export interface CountingHandle {
  readonly name: string;
  /** `createWritable` calls: a write was begun. */
  opened: number;
  /** `write` calls: bytes reached the file. */
  writes: number;
  /** `requestPermission` calls. */
  asked: number;
  /** What `queryPermission` answers, and `requestPermission` grants. */
  permission: PermissionState;
  grant: PermissionState;
  /** Something other than the editor wrote the file. */
  touch(): void;
  getFile(): Promise<File>;
  queryPermission(): Promise<PermissionState>;
  requestPermission(): Promise<PermissionState>;
  createWritable(): Promise<{
    write(data: BufferSource | Blob): Promise<void>;
    close(): Promise<void>;
  }>;
  isSameEntry(other: unknown): Promise<boolean>;
}

let clock = 1_000;

export function countingHandle(
  name: string,
  bytes: Uint8Array,
): CountingHandle {
  let file = new File([bytes.slice()], name, { lastModified: ++clock });
  const h: CountingHandle = {
    name,
    opened: 0,
    writes: 0,
    asked: 0,
    permission: "granted",
    grant: "granted",
    touch: () => {
      file = new File([bytes.slice(), new Uint8Array([1])], name, {
        lastModified: ++clock,
      });
    },
    getFile: async () => file,
    queryPermission: async () => h.permission,
    requestPermission: async () => {
      h.asked += 1;
      h.permission = h.grant;
      return h.grant;
    },
    createWritable: async () => {
      h.opened += 1;
      if (h.permission !== "granted")
        throw new DOMException("Not allowed", "NotAllowedError");
      let written = new Uint8Array();
      return {
        write: async (data) => {
          h.writes += 1;
          written = new Uint8Array(
            await (data instanceof Blob
              ? data.arrayBuffer()
              : new Blob([data as BlobPart]).arrayBuffer()),
          );
        },
        close: async () => {
          file = new File([written], name, { lastModified: ++clock });
        },
      };
    },
    isSameEntry: async (other) => other === h,
  };
  return h;
}

/** What the platform's open picker answers next: a handle, a cancel
 *  (`AbortError`), or a picker that cannot run (the input fallback). */
export type PickerAnswer = CountingHandle | "abort" | "unusable";

const disposers: Array<() => void> = [];

/** Undo every stub of the last mount (`afterEach`). */
export function disposeFileShell(): void {
  for (const d of disposers.splice(0)) d();
}

/** The platform's open picker, answering `next()`; happy-dom reports
 *  automation, under which the shell never calls a native picker, so the
 *  test says it is a person's browser. */
function stubOpenPicker(next: (options: unknown) => PickerAnswer): void {
  const g = globalThis as { showOpenFilePicker?: unknown };
  const before = g.showOpenFilePicker;
  g.showOpenFilePicker = async (options: unknown) => {
    const answer = next(options);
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

/** The platform's save picker, answering `next(suggestedName)`; absent
 *  until a test answers it (the browser that can only download). */
function stubSavePicker(
  next: (name: string) => Promise<DestinationChoice>,
): void {
  const g = globalThis as { showSaveFilePicker?: unknown };
  const before = g.showSaveFilePicker;
  g.showSaveFilePicker = async (o: { suggestedName: string }) => {
    const answer = await next(o.suggestedName);
    if (answer.kind === "cancelled")
      throw new DOMException("The user aborted a request.", "AbortError");
    if (answer.kind === "unavailable")
      throw new DOMException("Not allowed here.", "SecurityError");
    return answer.handle;
  };
  disposers.push(() => {
    g.showSaveFilePicker = before;
  });
}

export async function mountFileShell(
  options: {
    /** More of the app, mounted inside the shell (a dialog). */
    children?: ReactNode;
    /** The Direct Layout shell, with several documents open at once
     *  (editor ADR 1250). */
    several?: boolean;
  } = {},
) {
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
  let choose: ((name: string) => Promise<DestinationChoice>) | null = null;
  const asked: string[] = [];
  // The document on screen: the only one, or the active one of several.
  const live = () => liveDocumentOf({ client, scope });
  let shown!: PagedEditor;
  const onEditor = (e: PagedEditor) => {
    shown = e;
  };
  const context = (mode: SaveMode = "save"): SavePagedContext => ({
    scope,
    client: live().client,
    willSave: { run: async () => ({ failed: [], timedOut: [] }) },
    sourceName: null,
    download: (_bytes, name) => void downloads.push(name),
    mode,
  });
  disposers.push(setDocumentSaver(scope, () => savePagedFile(context())));
  disposers.push(
    setSaveDoors(scope, {
      retry: () => savePagedFile(context("retry")),
      overwrite: () => savePagedFile(context("overwrite")),
      saveCopy: () => savePagedCopy(context()),
      toLibrary: (name) => savePagedToLibrary(context(), name),
    }),
  );

  let registries: ShellRegistries | null = null;
  let view!: ReturnType<typeof render>;
  const probe: Probe = {
    selection: [],
    select: () => undefined,
    camera: null,
    setCamera: () => undefined,
    navigate: () => undefined,
  };
  await act(async () => {
    view = render(
      <TestShell
        client={client}
        scope={scope}
        panels={[
          { id: "test.left", title: "Left", component: () => <p>left</p> },
        ]}
        modes={MODES}
        {...(options.several
          ? {
              features: { [MULTIPLE_DOCUMENTS_FEATURE]: true },
            }
          : {})}
      >
        <Capture
          onRegistries={(r) => (registries = r)}
          onProbe={(p) => Object.assign(probe, p)}
        />
        <LiveEditor onEditor={onEditor} />
        {options.children}
      </TestShell>,
    );
  });
  await settle();
  if (!registries) throw new Error("PagedShell did not publish registries");
  const r: ShellRegistries = registries;

  let answer: PickerAnswer = "abort";
  /** What each open picker was asked with. */
  const picks: unknown[] = [];
  stubOpenPicker((options) => {
    picks.push(options);
    return answer;
  });

  const query = <T extends Element = HTMLElement>(id: string) =>
    document.querySelector<T>(`[data-testid="${id}"]`);
  const s = {
    client,
    /** The engine's end: what was sent to it, and for which document. */
    engine,
    scope,
    view,
    registries: r,
    probe,
    declared,
    downloads,
    asked,
    a: countingHandle("A.paged", aBytes),
    b: countingHandle("B.paged", bBytes),
    /** The file the open document saves to. */
    destination: () => getOpenFileHandle(scope),
    live,
    /** The editor as its components have it (`usePaged`), for a command
     *  that takes it. */
    editor: () => shown,
    pageCount: async () => (await live().client.documentMeta()).pageCount,
    dirty: async () => (await live().client.documentMeta()).dirty,
    /** The platform's save picker answers `next` from now on (it is
     *  absent until this is called: a browser that can only download). */
    answerSaveQuestion(next: (name: string) => Promise<DestinationChoice>) {
      if (!choose)
        stubSavePicker((name) => {
          asked.push(name);
          return choose!(name);
        });
      choose = next;
    },
    picks,
    /** What the platform's open picker answers from now on. */
    answerOpenPicker(next: PickerAnswer) {
      answer = next;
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
    /** An edit: the document now has unsaved changes. Answers the frame
     *  it inserted. */
    async edit(): Promise<ElementId | null> {
      const { client: on } = live();
      const pages = (await on.collection("pages")) as Array<{
        selfId: string;
      }>;
      const reply = await on.mutate({
        op: "insertFrame",
        args: { pageId: pages[0]!.selfId, bounds: [20, 20, 80, 80] },
      } as never);
      expect(reply.kind).toBe("mutationApplied");
      expect(await s.dirty()).toBe(true);
      return (
        (reply as { payload?: { createdId?: ElementId | null } }).payload
          ?.createdId ?? null
      );
    },
    /** Cmd+S: the save the editor registered. `whileSaving` answers the
     *  dialogs it opens (Save a working copy). */
    async save(whileSaving?: () => Promise<void>) {
      let saving!: Promise<void>;
      await act(async () => {
        saving = Promise.resolve(documentSaver(scope)!());
      });
      await settle();
      if (whileSaving) await whileSaving();
      await act(async () => {
        await saving;
      });
      await settle();
    },
    /** Run a promise-returning action and answer the dialogs it opens. */
    async run(action: () => Promise<unknown>, meanwhile?: () => Promise<void>) {
      let running!: Promise<unknown>;
      await act(async () => {
        running = action();
      });
      await settle();
      if (meanwhile) await meanwhile();
      await act(async () => {
        await running;
      });
      await settle();
    },
    query,
    dialog: () => query("replace-document-dialog"),
    workingCopy: () => query("working-copy-dialog"),
    conflict: () => query("file-conflict-dialog"),
    async click(id: string) {
      const b = query<HTMLButtonElement>(id);
      if (!b) throw new Error(`no ${id} button`);
      await act(async () => {
        fireEvent.click(b);
      });
      await settle();
    },
  };
  return s;
}

export type FileShell = Awaited<ReturnType<typeof mountFileShell>>;

/** The shell with file A (`A.paged`, one page) open from its handle and
 *  edited: A is the destination, and the document has unsaved edits. */
export async function withEditedA(): Promise<FileShell> {
  const s = await mountFileShell();
  await s.open(s.a);
  expect(s.destination()).toBe(s.a);
  expect(await s.pageCount()).toBe(1);
  await s.edit();
  return s;
}

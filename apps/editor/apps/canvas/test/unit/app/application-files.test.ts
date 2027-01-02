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

// An application's own document through the file doors (editor ADR 1266):
// New, Open, Save, Save as, a copy and a host's save, over a module that
// keeps its document itself. "Saved" is the revision a destination took.

import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { memoryFs, memoryLiveness, type RepoFs } from "@paged-media/repository";
import {
  createDocumentKindRegistry,
  createEditorScope,
  documentRecordOf,
  dropFileAs,
  getOpenFileHandle,
  kindDocumentDirty,
  kindDocumentOf,
  onKindDocument,
  openInApplication,
  operationFeedbackOf,
  pendWriteBackHandle,
  recoveryOffers,
  restoreCheckpoint,
  saveStateOf,
  saveTargetOf,
  setApplication,
  writeCheckpoint,
  type PagedEditor,
  type WritableFileHandle,
} from "@paged-media/shell";
import { covers } from "@paged-media/test-kit";
import { takeNextOrigin } from "../../../../../packages/shell/src/state/save-status";
import { kindQuestions } from "../../../../../packages/shell/src/state/kind-save-questions";

import { BOOK_KIND, bookKind } from "../../support/book-kind";
import { startRecovery } from "../../../src/app/recovery-start";
import { saveCopyCommands } from "../../../src/app/save-doors";
import {
  savePagedAs,
  savePagedCopy,
  savePagedFile,
  type SavePagedContext,
} from "../../../src/app/save-paged";

const KIND = BOOK_KIND;

/** A file on disk that keeps what is written to it. */
function diskFile(name: string, during?: () => void) {
  const file = { text: null as string | null, fails: false };
  const handle: WritableFileHandle = {
    name,
    queryPermission: async () => "granted",
    createWritable: async () => ({
      async write(data) {
        if (file.fails) throw new DOMException("gone", "NotFoundError");
        during?.();
        file.text = await new Response(data as BodyInit).text();
      },
      close: async () => undefined,
    }),
  };
  return Object.assign(file, { handle });
}

const fileOf = (name: string, text: string, on?: WritableFileHandle) => {
  const file = new File([text], name);
  return on ? pendWriteBackHandle(file, on) : file;
};

function application(options: { registered?: boolean } = {}) {
  const scope = createEditorScope();
  setApplication(scope, { id: "book", documentKind: KIND });
  const documentKinds = createDocumentKindRegistry();
  const { book, kind } = bookKind();
  if (options.registered !== false) documentKinds.register(kind);
  const client = {
    documentMeta: async () => {
      throw new Error("no document");
    },
    editMark: 0,
    markSaved() {},
  };
  const editor = {
    scope,
    client,
    registries: { documentKinds },
  } as unknown as PagedEditor;
  const warnings: string[] = [];
  const sinks = {
    setStatus: () => {},
    pushWarning: (w: string) => void warnings.push(w),
  };
  const downloads: string[] = [];
  const said: string[] = [];
  const feedback = operationFeedbackOf(scope);
  const { report } = feedback;
  feedback.report = (r) => {
    if (r.reason) said.push(r.reason);
    return report(r);
  };
  const save = (extra: Partial<SavePagedContext> = {}): SavePagedContext => ({
    scope,
    client: client as unknown as SavePagedContext["client"],
    willSave: { run: async () => ({ failed: [], timedOut: [] }) },
    sourceName: documentRecordOf(scope).sourceName(),
    download: (bytes, name) =>
      void downloads.push(`${name}=${new TextDecoder().decode(bytes)}`),
    ...extra,
  });
  return {
    scope,
    editor,
    sinks,
    book,
    kind,
    documentKinds,
    warnings,
    downloads,
    said,
    save,
    create: (request = {}) => openInApplication(editor, request, sinks),
    open: (file: File, request = {}) =>
      openInApplication(editor, { file, ...request }, sinks),
    dirty: () => kindDocumentDirty(kindDocumentOf(scope)),
    questions: kindQuestions(scope),
  };
}

type App = ReturnType<typeof application>;

/** Answer the next question once it is asked. */
async function answerNext(app: App, answer: unknown) {
  for (let i = 0; i < 50 && !app.questions.current(); i++)
    await new Promise((r) => setTimeout(r, 1));
  const pending = app.questions.current();
  if (!pending) throw new Error("nothing was asked");
  (pending.answer as (a: unknown) => void)(answer);
  return pending.request;
}

const confirmed: string[] = [];
let agree = true;
const platformConfirm = globalThis.confirm;
beforeEach(() => {
  confirmed.length = 0;
  agree = true;
  globalThis.confirm = (text) => {
    confirmed.push(String(text));
    return agree;
  };
});
afterEach(() => {
  globalThis.confirm = platformConfirm;
});

describe("opening", () => {
  test("an application starts with a new, clean document that has no file", async () => {
    const app = application();
    expect(await app.create({ yields: true })).toBe("opened");
    expect(app.book.opened).toEqual(["new"]);
    expect(kindDocumentOf(app.scope)).toMatchObject({
      name: null,
      format: { id: "book" },
    });
    expect(app.dirty()).toBe(false);
    expect(saveTargetOf(app.scope)).toEqual({ kind: "ask", source: null });
  });

  test("a kind that begins with a choice gets no blank document, but the one asked for", async () => {
    const app = application();
    app.kind.start = () => null;
    expect(await app.create({ yields: true })).toBe("yielded");
    expect(app.book.opened).toEqual([]);
    expect(await app.create()).toBe("opened");
    expect(app.book.opened).toEqual(["new"]);
  });

  test("the start's blank document never takes the place of an open one", async () => {
    const app = application();
    const opened = app.open(fileOf("a.book", "A"));
    await opened;
    expect(await app.create({ yields: true })).toBe("yielded");
    expect(app.book.opened).toEqual(["a.book"]);
    const early = application();
    await Promise.all([
      early.create({ yields: true }),
      early.open(fileOf("a.book", "A")),
    ]);
    expect(kindDocumentOf(early.scope)?.name).toBe("a.book");
    expect(confirmed).toEqual([]);
  });

  test("files open one after the other: the last one asked for stays", async () => {
    const app = application();
    await Promise.all([
      app.open(fileOf("a.book", "A")),
      app.open(fileOf("b.book", "B")),
    ]);
    expect(kindDocumentOf(app.scope)?.name).toBe("b.book");
    expect(app.book.text).toBe("B");
    expect(documentRecordOf(app.scope).sourceName()).toBe("b");
  });

  test("another format and a damaged file leave the open document", async () => {
    const app = application();
    await app.open(fileOf("a.book", "A"));
    app.book.type("A, edited");
    expect(await app.open(fileOf("photo.png", "x"))).toBe("failed");
    expect(app.warnings[0]).toContain(".book, .txt, .tpl");
    expect(await app.open(fileOf("b.book", "damaged"))).toBe("failed");
    expect(app.warnings[1]).toContain("the file is damaged.");
    expect(kindDocumentOf(app.scope)?.name).toBe("a.book");
    expect(app.dirty()).toBe(true);
    // Only the file that could open asked about the unsaved edit.
    expect(confirmed).toHaveLength(1);
  });

  test("unsaved work is asked about, and kept when the answer is no", async () => {
    const app = application();
    await app.create();
    app.book.typing = "typed, not entered";
    agree = false;
    expect(await app.open(fileOf("b.book", "B"))).toBe("kept");
    expect(app.book.text).toBe("typed, not entered");
  });

  test("an entry that cannot go in keeps the document, and says why", async () => {
    const app = application();
    await app.create();
    app.book.refuses = "the formula is not finished";
    expect(await app.create()).toBe("kept");
    expect(app.book.opened).toEqual(["new"]);
    expect(app.said).toEqual(["the formula is not finished"]);
  });

  test("a file dropped for the open document goes into it, and into no other", async () => {
    const app = application();
    await app.create();
    const took: string[] = [];
    let refuses = false;
    app.kind.takes = {
      label: "Put the picture in",
      accepts: () => true,
      take: async (file, at) => {
        if (refuses) throw new Error("this page is full");
        took.push(`${file.name} ${file.bytes.length} at ${at.clientX}`);
      },
    };
    const drop = (file: File) =>
      dropFileAs(
        app.editor,
        file,
        { clientX: 12, clientY: 8 },
        { intent: "take", label: "", reason: null, provisional: false },
        app.sinks,
      );
    await drop(fileOf("logo.png", "abc"));
    expect(took).toEqual(["logo.png 3 at 12"]);
    // A file of nothing, and a refusal, are said.
    await drop(fileOf("empty.png", ""));
    refuses = true;
    await drop(fileOf("logo.png", "abc"));
    expect(app.said).toEqual(["the file is empty", "this page is full"]);
    // Another document comes while the file is read: it is not for that one.
    refuses = false;
    const slow = fileOf("logo.png", "abc");
    const read = slow.arrayBuffer.bind(slow);
    slow.arrayBuffer = async () => {
      await app.create();
      return read();
    };
    await drop(slow);
    expect(took).toHaveLength(1);
  });

  test("a template makes an untitled document that saves as the kind's first format", async () => {
    const app = application();
    await app.open(fileOf("invoice.tpl", "T", diskFile("invoice.tpl").handle));
    expect(app.book.opened).toEqual(["new from invoice.tpl"]);
    expect(kindDocumentOf(app.scope)).toMatchObject({
      name: null,
      format: { id: "book" },
    });
    expect(getOpenFileHandle(app.scope)).toBeNull();
  });

  test("the module's document opens once the module is there; without it, that is said", async () => {
    const app = application({ registered: false });
    setApplication(
      app.scope,
      { id: "book", documentKind: KIND },
      { ready: async () => void app.documentKinds.register(app.kind) },
    );
    expect(await app.create()).toBe("opened");
    const without = application({ registered: false });
    expect(await without.create()).toBe("failed");
    expect(without.warnings[0]).toContain("not ready");
  });

  test("an editor whose host keeps .paged files leaves them to the editor", async () => {
    const app = application();
    setApplication(
      app.scope,
      { id: "book", documentKind: KIND },
      { pagedFiles: true },
    );
    expect(await app.create()).toBe("paged");
  });
});

describe("saving", () => {
  test("a file is written back, and only the revision it took is saved", async () => {
    const app = application();
    const disk = diskFile("a.book", () => app.book.type("typed meanwhile"));
    await app.open(fileOf("a.book", "A", disk.handle));
    app.book.type("first");
    expect(app.dirty()).toBe(true);
    await savePagedFile(app.save());
    expect(disk.text).toBe("book:first");
    expect(saveStateOf(app.scope).get().saved?.where).toEqual([
      { kind: "file", name: "a.book" },
    ]);
    expect(app.dirty()).toBe(true);
    expect(saveStateOf(app.scope).get().dirty).toBe(true);
  });

  test("what is being typed is saved with it; what cannot go in saves nothing", async () => {
    const app = application();
    const disk = diskFile("a.book");
    await app.open(fileOf("a.book", "A", disk.handle));
    app.book.typing = "entered by the save";
    await savePagedFile(app.save());
    expect(disk.text).toBe("book:entered by the save");
    expect(app.dirty()).toBe(false);
    app.book.type("more");
    app.book.refuses = "the formula is not finished";
    await savePagedFile(app.save());
    expect(disk.text).toBe("book:entered by the save");
    expect(app.dirty()).toBe(true);
  });

  test("a file that does not take the bytes leaves the document unsaved", async () => {
    const app = application();
    const disk = diskFile("a.book");
    await app.open(fileOf("a.book", "A", disk.handle));
    app.book.type("work");
    disk.fails = true;
    await savePagedFile(app.save());
    expect(app.dirty()).toBe(true);
    expect(app.downloads).toEqual([]);
    disk.fails = false;
    await savePagedFile(app.save({ mode: "retry" }));
    expect(disk.text).toBe("book:work");
    expect(app.dirty()).toBe(false);
  });

  test("a new document's first save asks; called off, it stays unsaved", async () => {
    const app = application();
    await app.create();
    app.book.type("work");
    let saving = savePagedFile(app.save());
    expect(await answerNext(app, null)).toMatchObject({
      question: "name",
      purpose: "save",
      formats: [{ id: "book" }],
    });
    await saving;
    expect(app.dirty()).toBe(true);
    saving = savePagedFile(app.save());
    await answerNext(app, {
      format: app.kind.formats[0],
      fileName: "Novel.book",
    });
    await saving;
    expect(app.downloads).toEqual(["Novel.book=book:work"]);
    expect(app.dirty()).toBe(false);
    expect(kindDocumentOf(app.scope)?.name).toBe("Novel.book");
    // The browser can only download: later saves ask nothing.
    app.book.type("more");
    await savePagedFile(app.save());
    expect(app.downloads[1]).toBe("Novel.book=book:more");
  });

  test("a format that loses something says what before it is written, once", async () => {
    const app = application();
    const disk = diskFile("a.txt");
    await app.open(fileOf("a.txt", "A", disk.handle));
    app.book.type("one");
    let saving = savePagedFile(app.save());
    expect(await answerNext(app, "cancel")).toMatchObject({
      question: "losses",
      losses: ["Bold text"],
    });
    await saving;
    expect(disk.text).toBeNull();
    expect(app.dirty()).toBe(true);
    expect(saveStateOf(app.scope).get().running).toBeNull();
    saving = savePagedFile(app.save());
    await answerNext(app, "write");
    await saving;
    expect(disk.text).toBe("txt:one");
    app.book.type("two");
    await savePagedFile(app.save());
    expect(disk.text).toBe("txt:two");
  });

  test("Choose another format asks for a name and keeps the file as it was", async () => {
    const app = application();
    const disk = diskFile("a.txt");
    await app.open(fileOf("a.txt", "A", disk.handle));
    app.book.type("one");
    const saving = savePagedFile(app.save());
    await answerNext(app, "other-format");
    expect(
      await answerNext(app, {
        format: app.kind.formats[0],
        fileName: "a.book",
      }),
    ).toMatchObject({ purpose: "save-as" });
    await saving;
    expect(disk.text).toBeNull();
    expect(app.downloads).toEqual(["a.book=book:one"]);
    expect(kindDocumentOf(app.scope)).toMatchObject({
      name: "a.book",
      format: { id: "book" },
    });
  });

  test("Save as, called off, keeps the file; Save a copy changes nothing", async () => {
    const app = application();
    const disk = diskFile("a.book");
    await app.open(fileOf("a.book", "A", disk.handle));
    app.book.type("one");
    let saving = savePagedAs(app.save());
    await answerNext(app, null);
    await saving;
    expect(getOpenFileHandle(app.scope)).toBe(disk.handle);
    saving = savePagedCopy(app.save());
    await answerNext(app, {
      format: app.kind.formats[0],
      fileName: "a-copy.book",
    });
    await saving;
    expect(app.downloads).toEqual(["a-copy.book=book:one"]);
    expect(app.dirty()).toBe(true);
    expect(getOpenFileHandle(app.scope)).toBe(disk.handle);
    expect(saveStateOf(app.scope).get().saved).toBeNull();
  });

  test("File ▸ Save as… is an application's command, and a host that stores the document has none", async () => {
    covers("command:paged.file.saveAs");
    const app = application();
    const disk = diskFile("a.book");
    await app.open(fileOf("a.book", "A", disk.handle));
    app.book.type("one");
    const commands = (scope: unknown, actions = {}) =>
      saveCopyCommands({
        instance: {
          scope,
          actions,
          services: { willSave: app.save().willSave },
        },
        client: app.save().client,
        sourceName: "a.book",
        failed: (_what: string, err: unknown) => {
          throw err;
        },
      } as never).filter((c) => c.id === "paged.file.saveAs");
    const [saveAs] = commands(app.scope);
    const offered = (c: typeof saveAs) => (c.when as () => boolean)();
    expect(offered(saveAs)).toBe(true);
    // Its key names it in every editor, and there it declines.
    const [elsewhere] = commands(createEditorScope());
    expect(offered(elsewhere)).toBe(false);
    const [stored] = commands(app.scope, { save: () => {} });
    expect(offered(stored)).toBe(false);
    const saving = saveAs.handler(null as never, undefined);
    await answerNext(app, null);
    await saving;
    expect(disk.text).toBeNull();
    expect(app.dirty()).toBe(true);
  });

  test("a host's file in another format gets a name, and no file here", async () => {
    const app = application();
    const picked = diskFile("a.book");
    const picker = globalThis as { showSaveFilePicker?: unknown };
    picker.showSaveFilePicker = async () => picked.handle;
    const got: string[] = [];
    const hostSave: SavePagedContext["hostSave"] = (file) =>
      void got.push(`${file.name} ${file.format?.id}`);
    try {
      await app.open(fileOf("a.txt", "A"));
      app.book.type("one");
      const saving = savePagedFile(app.save({ hostSave }));
      await answerNext(app, "other-format");
      await answerNext(app, {
        format: app.kind.formats[0],
        fileName: "a.book",
      });
      await saving;
    } finally {
      delete picker.showSaveFilePicker;
    }
    expect(got).toEqual(["a book"]);
    expect(picked.text).toBeNull();
    expect(app.dirty()).toBe(false);
  });

  test("a host that asked for the files gets the file, its format and its revision", async () => {
    const app = application();
    await app.open(fileOf("a.book", "A"));
    app.book.type("one");
    const got: unknown[] = [];
    await savePagedFile(
      app.save({
        hostSave: ({ bytes, ...rest }) =>
          void got.push({ text: new TextDecoder().decode(bytes), ...rest }),
      }),
    );
    expect(got).toEqual([
      {
        text: "book:one",
        name: "a",
        revision: 1,
        format: {
          id: "book",
          extension: ".book",
          mimeType: "application/x-book",
        },
      },
    ]);
    expect(app.dirty()).toBe(false);
    app.book.type("two");
    const refused = savePagedFile(
      app.save({
        hostSave: () => {
          throw new Error("offline");
        },
      }),
    );
    await expect(refused).rejects.toThrow("offline");
    expect(app.dirty()).toBe(true);
  });
});

describe("a save that takes its time", () => {
  /** Writing the document takes until `go` is called. */
  function slowly(app: App) {
    let go = () => {};
    const waits = new Promise<void>((r) => (go = r));
    const { serialize } = app.kind;
    app.kind.serialize = async (format) => {
      const written = await serialize(format);
      await waits;
      return written;
    };
    return go;
  }

  async function edited(name = "a.book") {
    const app = application();
    const a = diskFile(name);
    const b = diskFile("b.book");
    await app.open(fileOf(name, "A", a.handle));
    app.book.type("A, edited");
    return {
      app,
      a,
      b,
      openB: (r = {}) => app.open(fileOf("b.book", "B", b.handle), r),
    };
  }

  test("New and Open wait for it, and ask about nothing it stored", async () => {
    const { app, a, b, openB } = await edited();
    const go = slowly(app);
    const saving = savePagedFile(app.save());
    const opening = openB();
    await new Promise((r) => setTimeout(r, 5));
    expect(kindDocumentOf(app.scope)?.name).toBe("a.book");
    go();
    await saving;
    expect(await opening).toBe("opened");
    expect(a.text).toBe("book:A, edited");
    expect(b.text).toBeNull();
    expect(confirmed).toEqual([]);
    expect(kindDocumentOf(app.scope)?.name).toBe("b.book");
  });

  test("a document a host loads meanwhile gets neither its text nor its state", async () => {
    for (const held of ["while it is written", "at the question"]) {
      const { app, a, b, openB } = await edited(
        held === "at the question" ? "a.txt" : "a.book",
      );
      const go = held === "at the question" ? () => {} : slowly(app);
      const saving = savePagedFile(app.save());
      await new Promise((r) => setTimeout(r, 5));
      await openB({ agreed: true });
      app.book.type("B, edited");
      go();
      if (held === "at the question") await answerNext(app, "write");
      await saving;
      expect(a.text).toBeNull();
      expect(b.text).toBeNull();
      expect(app.dirty()).toBe(true);
      expect(app.said).toEqual([
        "another document was opened before it was written",
      ]);
    }
  });

  test("a file chosen for it is not the next document's", async () => {
    const { app, b, openB } = await edited();
    let landed: Promise<unknown> = Promise.resolve();
    const chosen = diskFile("c.book", () => {
      landed = openB({ agreed: true });
    });
    const picker = globalThis as { showSaveFilePicker?: unknown };
    picker.showSaveFilePicker = async () => chosen.handle;
    try {
      await savePagedAs(app.save());
      await landed;
    } finally {
      delete picker.showSaveFilePicker;
    }
    expect(chosen.text).toBe("book:A, edited");
    expect(getOpenFileHandle(app.scope)).toBe(b.handle);
    expect(kindDocumentOf(app.scope)?.name).toBe("b.book");
  });

  test("a second save of the file waits for the first", async () => {
    const { app, a } = await edited();
    const go = slowly(app);
    const first = savePagedFile(app.save());
    await new Promise((r) => setTimeout(r, 5));
    app.book.type("A, edited twice");
    const second = savePagedFile(app.save());
    go();
    await first;
    expect(a.text).toBe("book:A, edited");
    await second;
    expect(a.text).toBe("book:A, edited twice");
    expect(app.dirty()).toBe(false);
  });
});

describe("recovery", () => {
  /** What the shell's save-state controller tells the store. */
  function followSaveState(app: App) {
    const store = saveStateOf(app.scope);
    let key: string | null = null;
    onKindDocument(app.scope, () => {
      const doc = kindDocumentOf(app.scope);
      if (doc && doc.key !== key) {
        key = doc.key;
        store.dispatch({
          type: "opened",
          origin:
            takeNextOrigin(app.scope) ??
            (doc.name ? { kind: "opened", name: doc.name } : { kind: "blank" }),
          at: Date.now(),
        });
      }
      store.dispatch({ type: "dirty", dirty: kindDocumentDirty(doc) });
    });
  }

  async function started(fs: RepoFs, id = "book") {
    const app = application();
    setApplication(app.scope, { id, documentKind: KIND });
    followSaveState(app);
    const close = await startRecovery(
      app.scope,
      () => ({ key: "t:1", stable: false }),
      { fs: async () => fs, liveness: memoryLiveness() },
    );
    const keep = () =>
      writeCheckpoint(app.scope, app.editor.client, {
        reason: "idle",
        name: documentRecordOf(app.scope).sourceName() ?? "Untitled",
        pages: null,
      });
    return { ...app, keep, crash: () => close!({ keep: true }) };
  }

  test("work from a crashed application comes back unsaved, with no file", async () => {
    const fs = memoryFs();
    const first = await started(fs);
    await first.open(fileOf("plan.txt", "P", diskFile("plan.txt").handle));
    expect(await first.keep()).toBeNull();
    first.book.type("P, edited");
    first.book.typing = "half a word";
    const kept = await first.keep();
    // Text loses its bold, so the copy is a book; the entry stays open.
    expect(kept?.document.application).toEqual({
      id: "book",
      extension: ".book",
    });
    expect(kept?.edits).toBe(1);
    expect(first.book.typing).toBe("half a word");
    await first.crash();

    const next = await started(fs);
    await next.create({ yields: true });
    const offer = recoveryOffers(next.scope).current()!;
    expect(offer.document.name).toBe("plan");
    expect(await restoreCheckpoint(next.editor, offer, next.sinks)).toBe(true);
    expect(next.book.text).toBe("book:P, edited");
    expect(kindDocumentOf(next.scope)?.name).toBeNull();
    expect(getOpenFileHandle(next.scope)).toBeNull();
    expect(next.dirty()).toBe(true);
    expect(documentRecordOf(next.scope).sourceName()).toContain("plan");
    // The copy is this session's now, and was offered once.
    expect(recoveryOffers(next.scope).current()).toBeNull();
    await next.crash();
    const third = await started(fs);
    expect(recoveryOffers(third.scope).list()).toHaveLength(1);
  });

  test("a copy that is slow to come back never takes a file opened meanwhile", async () => {
    const fs = memoryFs();
    const first = await started(fs);
    await first.open(fileOf("plan.txt", "P", diskFile("plan.txt").handle));
    first.book.type("P, edited");
    await first.keep();
    await first.crash();
    const next = await started(fs);
    await next.create({ yields: true });
    const offer = recoveryOffers(next.scope).current()!;
    const late = restoreCheckpoint(next.editor, offer, next.sinks);
    await next.open(fileOf("b.book", "B", diskFile("b.book").handle));
    await late;
    expect(next.book.text).toBe("B");
    expect(kindDocumentOf(next.scope)?.name).toBe("b.book");
    expect(next.dirty()).toBe(false);
  });

  test("another application is not offered it, and a save ends it", async () => {
    const fs = memoryFs();
    const first = await started(fs);
    await first.open(fileOf("a.book", "A", diskFile("a.book").handle));
    first.book.type("edited");
    await first.keep();
    await first.crash();
    const other = await started(fs, "sheet");
    expect(recoveryOffers(other.scope).list()).toEqual([]);
    await other.crash();
    const again = await started(fs);
    expect(recoveryOffers(again.scope).list()).toHaveLength(1);
    await restoreCheckpoint(
      again.editor,
      recoveryOffers(again.scope).current()!,
      again.sinks,
    );
    const saving = savePagedFile(again.save());
    await answerNext(again, {
      format: again.kind.formats[0],
      fileName: "a.book",
    });
    await saving;
    expect(again.dirty()).toBe(false);
    await new Promise((r) => setTimeout(r, 5));
    await again.crash();
    const last = await started(fs);
    expect(recoveryOffers(last.scope).list()).toEqual([]);
  });
});

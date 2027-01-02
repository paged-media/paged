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

// An application whose documents are pages in the editor's engine (a Word
// document, a deck; editor ADRs 1266 and 1267): New, Open and Save ask the
// module, while the engine's own revision says what is unsaved.

import { describe, expect, test } from "bun:test";

import { memoryFs, memoryLiveness } from "@paged-media/repository";
import type {
  DocumentFormat,
  DocumentKindContribution,
  NewDocumentAnswers,
} from "@paged-media/plugin-api";
import {
  adoptKindDocument,
  attachUnpreparedSurface,
  createDocumentKindRegistry,
  createEditorScope,
  currentUnprepared,
  documentRecordOf,
  getOpenFileHandle,
  kindDocumentOf,
  openInApplication,
  operationFeedbackOf,
  pendWriteBackHandle,
  saveStateOf,
  setApplication,
  setToolWork,
  writeCheckpoint,
  type PagedEditor,
  type WritableFileHandle,
} from "@paged-media/shell";

import { kindQuestions } from "../../../../../packages/shell/src/state/kind-save-questions";
import { setContextResolver } from "../../../../../packages/shell/src/state/replace-guard";
import { startRecovery } from "../../../src/app/recovery-start";
import {
  savePagedFile,
  type SavePagedContext,
} from "../../../src/app/save-paged";

const KIND = "media.paged.test.documentKind.letter";
const format = (
  id: string,
  more: Partial<DocumentFormat> = {},
): DocumentFormat => ({
  id,
  label: id,
  extensions: [`.${id}`],
  mimeType: `application/x-${id}`,
  ...more,
});

/** An editor whose engine holds one document, and a module that fills it. */
function application() {
  const scope = createEditorScope();
  setApplication(scope, { id: "letters", documentKind: KIND });
  let opened = 0;
  const made: Array<NewDocumentAnswers | undefined> = [];
  const engine = {
    text: "",
    editMark: 0,
    saved: 0,
    macros: false,
    refuses: null as string | null,
    type(text: string) {
      engine.text = text;
      engine.editMark += 1;
    },
    show(text: string) {
      engine.text = text;
      engine.editMark = 0;
      documentRecordOf(scope).setHandle({
        docId: `doc-${++opened}`,
      } as unknown as Parameters<
        ReturnType<typeof documentRecordOf>["setHandle"]
      >[0]);
    },
  };
  const client = {
    get editMark() {
      return engine.editMark;
    },
    get editsSinceOpen() {
      return engine.editMark;
    },
    markSaved: (mark = engine.editMark) => void (engine.saved = mark),
    documentMeta: async () => {
      throw new Error("no document");
    },
    exportPaged: async () => new TextEncoder().encode(engine.text),
  };
  const kind: DocumentKindContribution = {
    id: KIND,
    title: "Letter",
    formats: [
      format("docx"),
      format("docm"),
      format("dotx", { save: false, template: true }),
      format("rtf", { save: false, template: false }),
    ],
    savesAs: (id) => (id === "docm") === engine.macros,
    async newDocument(template, answers) {
      made.push(answers);
      engine.show(template ? new TextDecoder().decode(template.bytes) : "");
    },
    async open(file) {
      const text = new TextDecoder().decode(file.bytes);
      if (text === "damaged") throw new Error("the file is damaged");
      engine.macros = file.name.endsWith(".docm");
      if (text !== "nothing") engine.show(text);
      // The engine took it, and the module cannot go on with it.
      if (text === "unusable") throw new Error("it has no address");
    },
    finishEdit: async () => undefined,
    async serialize(id) {
      if (engine.refuses) throw new Error(engine.refuses);
      return {
        bytes: new TextEncoder().encode(`${id}:${engine.text}`),
        losses: [],
      };
    },
    startAt: async () =>
      engine.text === "" ? { storyId: "s", start: 0, end: 0 } : null,
  };
  const documentKinds = createDocumentKindRegistry();
  documentKinds.register(kind);
  const tools: string[] = [];
  const carets: unknown[] = [];
  const editor = {
    scope,
    client,
    registries: {
      documentKinds,
      documentContext: { get: () => ({ type: "letter" }) },
      editContexts: {
        get: () => ({ entryMode: "tool", toolIds: ["type", "select"] }),
      },
    },
    tool: { setBaseTool: (id: string) => void tools.push(id) },
    document: {
      resetForNewDocument: () => {},
      setHandle: (h: null) => documentRecordOf(scope).setHandle(h),
    },
    selection: { setElementSelection() {}, setElementGeometry() {} },
    contentSelection: {
      setContentSelection: (at: unknown) => void carets.push(at),
    },
  } as unknown as PagedEditor;
  const warnings: string[] = [];
  const sinks = {
    setStatus: () => {},
    pushWarning: (w: string) => void warnings.push(w),
  };
  const save = (extra: Partial<SavePagedContext> = {}): SavePagedContext => ({
    scope,
    client: client as unknown as SavePagedContext["client"],
    willSave: { run: async () => ({ failed: [], timedOut: [] }) },
    sourceName: documentRecordOf(scope).sourceName(),
    download: () => {
      throw new Error("nothing is downloaded");
    },
    ...extra,
  });
  return {
    scope,
    client,
    engine,
    kind,
    made,
    tools,
    carets,
    warnings,
    questions: kindQuestions(scope),
    create: (request = {}) => openInApplication(editor, request, sinks),
    open: (file: File) => openInApplication(editor, { file }, sinks),
    save: (extra?: Partial<SavePagedContext>) => savePagedFile(save(extra)),
    dirty: () => engine.editMark !== engine.saved,
    title: () => documentRecordOf(scope).sourceName(),
  };
}

function diskFile(name: string, during?: () => void) {
  const disk = { text: null as string | null };
  const handle: WritableFileHandle = {
    name,
    queryPermission: async () => "granted",
    createWritable: async () => ({
      async write(data) {
        during?.();
        disk.text = await new Response(data as BodyInit).text();
      },
      close: async () => undefined,
    }),
  };
  return Object.assign(disk, { handle });
}
const fileOf = (name: string, text: string, on?: WritableFileHandle) => {
  const file = new File([text], name);
  return on ? pendWriteBackHandle(file, on) : file;
};

/** The next question of the save, answered with `answer`. */
async function answerNext(
  app: ReturnType<typeof application>,
  answer: unknown,
) {
  for (let i = 0; i < 50 && !app.questions.current(); i++)
    await new Promise((r) => setTimeout(r, 1));
  const pending = app.questions.current()!;
  (pending.answer as (a: unknown) => void)(answer);
  return pending.request;
}

describe("a document of the application in the engine", () => {
  test("a new one is untitled and saved, and the next key goes into its text", async () => {
    const app = application();
    expect(await app.create()).toBe("opened");
    expect(kindDocumentOf(app.scope)).toMatchObject({
      key: "doc-1",
      name: null,
      format: { id: "docx" },
    });
    expect(app.title()).toBeNull();
    expect(app.dirty()).toBe(false);
    expect(app.tools).toEqual(["type"]);
    expect(app.carets).toEqual([{ storyId: "s", start: 0, end: 0 }]);
  });

  test("one that begins nowhere in particular keeps the tool in hand", async () => {
    const app = application();
    await app.open(fileOf("a.docx", "A"));
    expect([app.tools, app.carets]).toEqual([[], []]);
  });

  test("its file is written back, and what was typed meanwhile is unsaved", async () => {
    const app = application();
    const disk = diskFile("a.docx", () => app.engine.type("typed meanwhile"));
    await app.open(fileOf("a.docx", "A", disk.handle));
    app.engine.type("first");
    await app.save();
    expect(disk.text).toBe("docx:first");
    expect(app.dirty()).toBe(true);
    await app.save();
    expect(disk.text).toBe("docx:typed meanwhile");
  });

  test("a stroke painted while it is written is unsaved", async () => {
    const app = application();
    let painted = false;
    const contexts = setContextResolver(app.scope, {
      resolve: async () => true,
      dirty: () => false,
      unsaved: () => painted,
      open: () => true,
      leave: async () => true,
      clear: () => undefined,
    });
    const disk = diskFile("a.docx", () => (painted = true));
    await app.open(fileOf("a.docx", "A", disk.handle));
    saveStateOf(app.scope).dispatch({
      type: "opened",
      origin: { kind: "opened", name: "a.docx" },
      at: 1,
    });
    app.engine.type("one");
    await app.save();
    expect(disk.text).toBe("docx:one");
    expect(saveStateOf(app.scope).get().dirty).toBe(true);
    contexts();
  });

  test("a path being drawn goes in first; one that cannot keeps the save, the document and the path", async () => {
    const app = application();
    const disk = diskFile("a.docx");
    await app.open(fileOf("a.docx", "A", disk.handle));
    let path: string | null = "a path";
    let breaks = true;
    setToolWork(app.scope, {
      busy: () => path !== null,
      finish: async () => {
        if (breaks) throw new Error("The engine did not answer.");
        app.engine.type(path!);
        path = null;
      },
    });
    await app.save();
    expect(disk.text).toBeNull();
    expect(await app.create()).toBe("kept");
    expect(app.engine.text).toBe("A");
    expect(path).toBe("a path");
    const said = operationFeedbackOf(app.scope).snapshot().log;
    expect(said).toHaveLength(2);
    expect(said[0]).toMatchObject({
      outcome: "recoverable-failure",
      reason:
        "The engine did not answer. It is still being drawn: try again, or discard it with Esc",
    });
    breaks = false;
    await app.save();
    expect(disk.text).toBe("docx:a path");
    expect(app.dirty()).toBe(false);
  });

  test("without the work a module could not finish it is saved as a copy", async () => {
    const app = application();
    const disk = diskFile("a.docx");
    await app.open(fileOf("a.docx", "A", disk.handle));
    app.engine.type("one");
    const shown = attachUnpreparedSurface(app.scope);
    const downloads: string[] = [];
    const saving = app.save({
      willSave: {
        run: async () => ({ failed: ["a module"], timedOut: [] }),
      },
      download: (bytes, name) =>
        void downloads.push(`${name}=${new TextDecoder().decode(bytes)}`),
    });
    for (let i = 0; i < 50 && !currentUnprepared(app.scope); i++)
      await new Promise((r) => setTimeout(r, 1));
    currentUnprepared(app.scope)!.answer("proceed");
    expect(
      await answerNext(app, {
        format: app.kind.formats[0],
        fileName: "a-copy.docx",
      }),
    ).toMatchObject({ purpose: "copy" });
    await saving;
    expect(downloads).toEqual(["a-copy.docx=docx:one"]);
    expect(disk.text).toBeNull();
    expect(app.dirty()).toBe(true);
    shown();
  });

  test("a save that fails says why, and keeps the file and the work", async () => {
    const app = application();
    const disk = diskFile("a.docx");
    await app.open(fileOf("a.docx", "A", disk.handle));
    app.engine.type("work");
    app.engine.refuses = "the writer stumbled";
    // The command that saves says so.
    await expect(app.save()).rejects.toThrow("the writer stumbled");
    expect(saveStateOf(app.scope).get().failure).toMatchObject({
      detail: "the writer stumbled",
    });
    expect(disk.text).toBeNull();
    expect(app.dirty()).toBe(true);
    app.engine.refuses = null;
    await app.save();
    expect(disk.text).toBe("docx:work");
    expect(app.dirty()).toBe(false);
  });

  test("a template has neither its name nor its file; rich text keeps its name", async () => {
    const app = application();
    const on = diskFile("x").handle;
    await app.open(fileOf("letter.dotx", "Dear", on));
    expect(app.engine.text).toBe("Dear");
    expect(app.title()).toBeNull();
    expect(getOpenFileHandle(app.scope)).toBeNull();

    await app.open(fileOf("memo.rtf", "Memo", on));
    expect(app.title()).toBe("memo");
    expect(kindDocumentOf(app.scope)).toMatchObject({
      name: null,
      format: { id: "docx" },
    });
    expect(getOpenFileHandle(app.scope)).toBeNull();
    const saving = app.save();
    const asked = await answerNext(app, null);
    expect(asked).toMatchObject({ formats: [{ id: "docx" }] });
    await saving;
  });

  test("a document with macros is offered no format that loses them", async () => {
    const app = application();
    await app.open(fileOf("m.docm", "M"));
    expect(kindDocumentOf(app.scope)?.format.id).toBe("docm");
    const saving = app.save();
    const asked = await answerNext(app, null);
    expect(asked).toMatchObject({ formats: [{ id: "docm" }] });
    await saving;
  });

  test("a damaged file, or one that shows nothing, leaves the document open", async () => {
    const app = application();
    await app.open(fileOf("a.docx", "A"));
    for (const text of ["damaged", "nothing"]) {
      expect(await app.open(fileOf("b.docx", text))).toBe("failed");
      expect(kindDocumentOf(app.scope)).toMatchObject({
        key: "doc-1",
        name: "a.docx",
      });
      expect(app.engine.text).toBe("A");
    }
    expect(app.warnings).toHaveLength(2);
  });

  test("the blank document of the launch never replaces one that is open", async () => {
    const app = application();
    app.engine.show("from a link");
    expect(await app.create({ yields: true })).toBe("yielded");
    expect(app.engine.text).toBe("from a link");
  });

  test("its recovery copy is its pages, and says what file they are", async () => {
    const app = application();
    await app.open(fileOf("m.docm", "M"));
    const close = await startRecovery(
      app.scope,
      () => ({ key: "t:1", stable: false }),
      { fs: async () => memoryFs(), liveness: memoryLiveness() },
    );
    const store = saveStateOf(app.scope);
    store.dispatch({ type: "opened", origin: { kind: "blank" }, at: 0 });
    app.engine.type("work");
    store.dispatch({ type: "dirty", dirty: true });
    const kept = await writeCheckpoint(app.scope, app.client, {
      reason: "idle",
      name: "m",
      pages: 1,
    });
    expect(kept?.document.application).toEqual({
      id: "letters",
      format: "docm",
    });
    await close?.();
  });

  test("pages that came back from a crash are the application's again", async () => {
    const app = application();
    app.engine.show("recovered");
    adoptKindDocument(app.scope, app.kind, "docm");
    // Without macros it is no .docm.
    expect(kindDocumentOf(app.scope)).toMatchObject({
      key: "doc-1",
      name: null,
      format: { id: "docx" },
    });
    const saving = app.save();
    expect(await answerNext(app, null)).toMatchObject({
      formats: [{ id: "docx" }],
    });
    await saving;
  });

  test("one the module could not go on with leaves none open, and says so", async () => {
    const app = application();
    await app.open(fileOf("a.docx", "A"));
    expect(await app.open(fileOf("b.docx", "unusable"))).toBe("failed");
    expect(app.warnings).toEqual([
      "b.docx could not be opened: it has no address. No document is open now.",
    ]);
    expect(documentRecordOf(app.scope).handle()).toBeNull();
    expect(kindDocumentOf(app.scope)).toBeNull();
    // The work of the one that is gone is no reason to ask now.
    app.engine.type("left in the engine");
    expect(await app.open(fileOf("c.docx", "C"))).toBe("opened");
  });
});

describe("New, where the kind asks what it is to be", () => {
  function asking() {
    const app = application();
    app.kind.newForm = () => ({ title: "New letter", fields: [] });
    return app;
  }

  test("makes what was answered, and nothing when called off", async () => {
    const app = asking();
    const off = app.create();
    expect(await answerNext(app, null)).toMatchObject({
      question: "new",
      kindId: KIND,
      form: { title: "New letter" },
    });
    expect(await off).toBe("kept");
    expect(app.made).toEqual([]);

    const going = app.create();
    await answerNext(app, { width: 200 });
    expect(await going).toBe("opened");
    expect(app.made).toEqual([{ width: 200 }]);
  });

  test("does not ask a script, a host or the launch, nor for a file", async () => {
    const app = asking();
    await app.create({ yields: true });
    await app.create({ agreed: true });
    await app.create({ answers: { width: 7 } });
    await app.open(fileOf("letter.dotx", "Dear"));
    expect(app.questions.current()).toBeNull();
    expect(app.made).toEqual([undefined, undefined, { width: 7 }, undefined]);
  });
});

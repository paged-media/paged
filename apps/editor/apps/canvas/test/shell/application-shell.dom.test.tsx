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

// The whole PagedShell as an application with documents of its own (editor
// ADR 1266): it starts with one, its centre and its status row are there
// without a page, Close leads to the start screen, and the name, the dirty
// mark and the unload question are the document's.

import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";
import { useLayoutEffect } from "react";

import type { CanvasClient } from "@paged-media/client";
import type {
  DocumentKindContribution,
  NewDocumentAnswers,
} from "@paged-media/plugin-api";
import {
  applicationStage,
  closeDocument,
  createEditorScope,
  historyKindOf,
  kindDocumentOf,
  loadDocumentFile,
  openDocumentIn,
  openFile,
  saveStateOf,
  setApplication,
  usePaged,
  useRegistries,
  type ApplicationSpec,
  type ModeContribution,
  type PagedEditor,
  type ShellRegistries,
} from "@paged-media/shell";

import { EngineWorker, headlessEngine } from "../panels/engine-worker";
import { CanvasClient as Client } from "@paged-media/client";
import { BOOK_KIND, bookKind } from "../support/book-kind";
import { settle, testClient, TestShell } from "../support/test-shell";

const CONTEXT = "media.paged.test.context.book";
const MODES: ModeContribution[] = [
  {
    id: "design",
    title: "Book",
    icon: "mode-design",
    order: 0,
    slots: { left: "test.left", canvas: "panel:test.book" },
  },
];

const PAGE_MODES: ModeContribution[] = [
  { ...MODES[0]!, slots: { left: "test.left" } },
];

afterEach(cleanup);

/** The same application with its document in the editor's engine: a letter is
 *  the pages a blank document has. */
async function letters() {
  const blank = await (await testClient()).exportPaged();
  return (editor: () => PagedEditor): DocumentKindContribution => {
    // As the host's door does it: the bytes carry a name, a new one's too.
    const show = async (name: string) =>
      void (await openDocumentIn(
        editor(),
        (target) =>
          loadDocumentFile(
            target.client,
            new File([blank.slice()], name),
            target.callbacks(sinks, { remember: false }),
          ),
        { now: true },
      ));
    return {
      id: BOOK_KIND,
      title: "Letter",
      formats: [
        { id: "ltr", label: "Letter", extensions: [".ltr"], mimeType: "" },
        {
          id: "ltt",
          label: "Letter template",
          extensions: [".ltt"],
          mimeType: "",
          save: false,
        },
      ],
      newDocument: () => show("Letter.ltr"),
      open: (file) => show(file.name),
      finishEdit: async () => undefined,
      serialize: async () => ({ bytes: new Uint8Array(1), losses: [] }),
    };
  };
}

/** The module comes in after the shell, as a downloaded one does;
 *  `missing`: it never does. */
async function mountApplication(
  options: {
    missing?: boolean;
    spec?: Partial<ApplicationSpec>;
    /** What this book has beside the usual ones. */
    kind?: Partial<DocumentKindContribution>;
    /** In place of the book: a kind of pages in the engine. */
    pages?: (editor: () => PagedEditor) => DocumentKindContribution;
  } = {},
) {
  const { worker } = await headlessEngine();
  const client: CanvasClient = new Client({
    workerFactory: () => new EngineWorker(worker) as unknown as Worker,
  });
  const scope = createEditorScope();
  let settled!: () => void;
  const ready = new Promise<void>((r) => (settled = r));
  const spec = { id: "book", documentKind: BOOK_KIND, ...options.spec };
  setApplication(scope, spec, { ready: () => ready });
  const live: { editor?: PagedEditor; registries?: ShellRegistries } = {};
  const { book, kind: own } = bookKind();
  const kind = options.pages?.(() => live.editor!) ?? {
    ...own,
    ...options.kind,
  };
  function Capture() {
    const editor = usePaged();
    const registries = useRegistries();
    useLayoutEffect(() => {
      live.editor = editor;
      live.registries = registries;
    });
    return null;
  }
  await act(async () => {
    render(
      <TestShell
        client={client}
        scope={scope}
        application={spec}
        modes={options.pages ? PAGE_MODES : MODES}
        panels={[
          { id: "test.left", title: "Left", component: () => <p>left</p> },
          {
            id: "test.book",
            title: "Book",
            component: () => <p data-book-page="">the book</p>,
          },
        ]}
      >
        <Capture />
      </TestShell>,
    );
  });
  await settle();
  const arrive = async () => {
    await act(async () => {
      if (!options.missing) live.registries!.documentKinds.register(kind);
      settled();
    });
    await settle();
  };
  return {
    scope,
    book,
    arrive,
    editor: () => live.editor!,
    registries: live.registries!,
    q: (selector: string) => document.querySelector<HTMLElement>(selector),
  };
}

/** The docks that are closed: each leaves a button that opens it. */
const closed = () =>
  [...document.querySelectorAll<HTMLElement>("[data-dl-show-dock]")].map(
    (b) => b.dataset.dlShowDock,
  );

const START = "[data-application-start]";
const sinks = { setStatus: () => {}, pushWarning: () => {} };

describe("an application's shell", () => {
  test("it starts with a document once its module is there, and shows no page furniture", async () => {
    const app = await mountApplication();
    expect(app.q(START)?.dataset.applicationStart).toBe("starting");
    expect(app.q("[data-book-page]")).toBeNull();
    await app.arrive();
    expect(app.book.opened).toEqual(["new"]);
    expect(app.q("[data-book-page]")).not.toBeNull();
    expect(app.q(START)).toBeNull();
    expect(app.q("[data-loading-stage]")?.dataset.loadingStage).toBe("ready");
    expect(saveStateOf(app.scope).get().document?.origin.kind).toBe("blank");
    // Its module hears that it keeps the files here.
    expect(app.registries.documentKinds.active(BOOK_KIND)).toBe(true);
    expect(app.registries.documentKinds.active("media.paged.other")).toBe(
      false,
    );
    // No blank Letter page was made behind it.
    expect(app.editor().document.handle).toBeNull();
  });

  test("its status row stands under the centre while the page is hidden", async () => {
    const app = await mountApplication();
    await app.arrive();
    await act(async () => {
      app.registries.statusItems.register({
        id: "test.sum",
        scope: { editContext: CONTEXT },
        render: () => <span>Sum: 3</span>,
      });
      app.registries.documentContext.set("media.paged.test", CONTEXT);
    });
    await settle();
    expect(app.q('[data-status-item="test.sum"]')?.textContent).toBe("Sum: 3");
  });

  test("Close asks about unsaved work, then shows the start screen; New and Open lead back", async () => {
    const app = await mountApplication();
    await app.arrive();
    await act(async () => app.book.type("work"));
    expect(saveStateOf(app.scope).get().dirty).toBe(true);
    const close = async (answer: "keep" | "discard") => {
      let closing!: Promise<boolean>;
      await act(async () => {
        closing = closeDocument(app.editor());
      });
      await settle();
      const q = app.q(`[data-testid="replace-document-${answer}"]`)!;
      await act(async () => void q.click());
      await act(async () => void (await closing));
      await settle();
    };
    await close("keep");
    expect(app.book.text).toBe("work");
    expect(kindDocumentOf(app.scope)).not.toBeNull();
    await close("discard");
    expect(applicationStage(app.scope)).toBe("none");
    expect(app.q(START)?.textContent).toContain(".book, .txt, .tpl");
    expect(app.q("[data-book-page]")).toBeNull();
    fireEvent.click(
      app.q('[data-application-start-command="paged.file.new"]')!,
    );
    await settle();
    expect(app.book.opened).toEqual(["new", "new"]);
    expect(app.q("[data-book-page]")).not.toBeNull();
    await act(async () => {
      await openFile(app.editor(), new File(["T"], "plan.txt"), sinks);
    });
    await settle();
    expect(saveStateOf(app.scope).get().document?.origin).toEqual({
      kind: "opened",
      name: "plan.txt",
    });
    expect(app.q("[data-document-chip]")?.textContent).toBe("plan");
  });

  test("leaving the page asks about an entry still being typed, and not about a closed document", async () => {
    const asks = () => {
      const leaving = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(leaving);
      return leaving.defaultPrevented;
    };
    const app = await mountApplication();
    await app.arrive();
    expect(asks()).toBe(false);
    app.book.typing = "a wor";
    expect(asks()).toBe(true);
    app.book.typing = null;
    expect(asks()).toBe(false);
    cleanup();

    const pages = await mountApplication({ pages: await letters() });
    await pages.arrive();
    await act(async () => {
      const { client } = pages.editor();
      const [page] = (await client.collection("pages")) as Array<{
        selfId: string;
      }>;
      await client.mutate({
        op: "insertFrame",
        args: { pageId: page!.selfId, bounds: [20, 20, 80, 80] },
      } as never);
    });
    await settle();
    expect(asks()).toBe(true);
    let closing!: Promise<boolean>;
    await act(async () => {
      closing = closeDocument(pages.editor());
    });
    await settle();
    await act(async () =>
      pages.q('[data-testid="replace-document-discard"]')!.click(),
    );
    expect(await closing).toBe(true);
    await settle();
    expect(asks()).toBe(false);
  });

  test("its pages in the engine have no file until they come from one or are saved", async () => {
    const app = await mountApplication({ pages: await letters() });
    await app.arrive();
    const origin = () => saveStateOf(app.scope).get().document?.origin;
    const status = () => app.q("[data-save-status]")?.textContent;
    expect(origin()).toEqual({ kind: "blank" });
    expect(status()).toBe("Not saved yet");
    const open = async (name: string) => {
      await act(async () => {
        await openFile(app.editor(), new File(["x"], name), sinks);
      });
      await settle();
    };
    await open("June.ltr");
    expect(origin()).toEqual({ kind: "opened", name: "June.ltr" });
    expect(status()).toBe("No changes");
    // A template is where a document begins, not the document.
    await open("Blue.ltt");
    expect(origin()).toEqual({ kind: "blank" });
  });

  test("what its module says of a document as it is loaded stays, and the row names its pages so", async () => {
    const app = await mountApplication({ pages: await letters() });
    const { editContexts, documentContext } = app.registries;
    editContexts.register({
      type: CONTEXT,
      entry: "doubleClick",
      matches: () => false,
      pageNoun: { one: "sheet", other: "sheets" },
    });
    const off = app.editor().client!.subscribe((msg) => {
      if (msg.kind === "documentLoaded")
        documentContext.set("media.paged.test", CONTEXT);
    });
    await app.arrive();
    expect(documentContext.get()?.type).toBe(CONTEXT);
    expect(app.q('[data-dl-crumb="page"]')?.textContent).toContain("Sheet 1");
    off();
  });

  test("with nothing selected its control bar names no target", async () => {
    const app = await mountApplication({ pages: await letters() });
    await app.arrive();
    expect(app.q("[data-paged-control-bar]")?.dataset.barContext).toBe(
      "paged.layout.own",
    );
    expect(app.q("[data-bar-target]")).toBeNull();
  });

  test("its document row has the page views its own menus name", async () => {
    const proof = "paged.view.toggleScreenPreview";
    const row = async (rows: string[]) => {
      const app = await mountApplication({
        pages: await letters(),
        spec: { menus: [{ menu: "View", rows }] },
      });
      await app.arrive();
      await act(async () => {
        app.registries.menus.register({
          path: "View/Proof view",
          command: proof,
          group: "proof",
        });
      });
      const shown = app.q("[data-dl-proof]") !== null;
      cleanup();
      return shown;
    };
    expect(await row([proof])).toBe(true);
    expect(await row(["paged.view.zoomIn"])).toBe(false);
  });

  test("Undo is the document's: its module takes the step", async () => {
    const app = await mountApplication();
    await app.arrive();
    await act(async () => app.book.type("one"));
    const own = historyKindOf(app.editor())!;
    expect(own.history?.()).toEqual({ undo: { label: "typing" }, redo: null });
    await act(async () => void (await own.undo?.()));
    expect(app.book.text).toBe("");
  });

  test("the undo keys reach the document wherever the focus is, but for a field's text and a dialog", async () => {
    const app = await mountApplication();
    await app.arrive();
    const ran: string[] = [];
    await act(async () => {
      for (const step of ["undo", "redo"])
        app.registries.commands.register({
          id: `paged.editor.${step}`,
          title: step,
          handler: () => void ran.push(step),
        });
    });
    const page = app.q("[data-book-page]")!;
    page.insertAdjacentHTML(
      "beforeend",
      `<button>tab</button><input><span role="dialog"><button>ok</button></span>`,
    );
    const press = (at: string, init: KeyboardEventInit) =>
      fireEvent.keyDown(page.querySelector(at)!, { key: "z", ...init });
    press("button", { metaKey: true });
    press("button", { metaKey: true, shiftKey: true });
    press("button", { ctrlKey: true });
    press("button", { key: "y", ctrlKey: true });
    expect(ran).toEqual(["undo", "redo", "undo", "redo"]);
    press("input", { metaKey: true });
    press("[role=dialog] button", { metaKey: true });
    expect(ran).toHaveLength(4);
    await act(async () => void (await closeDocument(app.editor())));
    fireEvent.keyDown(document.body, { key: "z", metaKey: true });
    expect(ran).toHaveLength(4);
  });

  test("its Export button runs its own exports", async () => {
    const app = await mountApplication({
      spec: { exports: ["test.csv", "test.print"] },
    });
    const ran: string[] = [];
    await act(async () => {
      for (const [id, title] of [
        ["test.csv", "Export CSV…"],
        ["test.print", "Export pages…"],
      ] as const)
        app.registries.commands.register({
          id,
          title,
          category: "Test",
          handler: () => void ran.push(id),
        });
    });
    await app.arrive();
    const face = app.q("[data-dl-export-primary]")!;
    expect(face.getAttribute("aria-label")).toBe("Export CSV…");
    expect(face.getAttribute("aria-disabled")).toBeNull();
    fireEvent.click(face);
    await act(async () => {
      fireEvent.keyDown(app.q("[data-dl-export-more]")!, { key: "Enter" });
    });
    await settle();
    const items = [...document.querySelectorAll("[data-dl-export-item]")];
    expect(items.map((i) => i.textContent)).toEqual(["Export pages…"]);
    expect(ran).toEqual(["test.csv"]);
  });

  test("its own buttons stand before Export, under the name it gives them", async () => {
    const app = await mountApplication({
      spec: { actions: [{ command: "test.show", label: "Present" }] },
    });
    let ran = 0;
    await act(async () => {
      app.registries.commands.register({
        id: "test.show",
        title: "Show from the current slide",
        category: "Test",
        handler: () => void ran++,
      });
    });
    await app.arrive();
    const button = app.q('header [data-region-command="test.show"]')!;
    expect(button.textContent).toBe("Present");
    expect(button.title).toBe("Show from the current slide");
    fireEvent.click(button);
    expect(ran).toBe(1);
  });

  test("one that names no export has no Export button", async () => {
    const app = await mountApplication({ spec: { exports: [] } });
    await app.arrive();
    expect(app.q("[data-dl-export]")).toBeNull();
  });

  test("its docks are closed at first where it says so, and a panel opens its dock", async () => {
    const open = await mountApplication();
    await open.arrive();
    expect(closed()).toEqual([]);
    cleanup();
    const app = await mountApplication({ spec: { docks: "closed" } });
    await app.arrive();
    // The right one has no panel here.
    expect(closed()).toEqual(["left"]);
    await act(async () => {
      await app.registries.commands.invoke("paged.panel.show.test.left");
    });
    await settle();
    expect(closed()).toEqual([]);
  });

  test("a kind that begins with a choice brings its own start, and no document comes before it", async () => {
    const answered: (NewDocumentAnswers | undefined)[] = [];
    const app = await mountApplication({
      kind: {
        async newDocument(_template, answers) {
          answered.push(answers);
        },
        newForm: () => ({ title: "New book", fields: [] }),
        start: ({ newDocument, open }) => (
          <div data-book-start="">
            <button onClick={() => newDocument({ cover: "red" })}>Red</button>
            <button onClick={open}>Open</button>
          </div>
        ),
      },
    });
    await app.arrive();
    expect(app.q(START)?.dataset.applicationStart).toBe("choice");
    expect(app.q("[data-book-start]")).not.toBeNull();
    expect(app.q("[data-application-start-command]")).toBeNull();
    expect([answered, kindDocumentOf(app.scope)]).toEqual([[], null]);

    // The answer is given there, so New asks for none.
    fireEvent.click(app.q("[data-book-start] button")!);
    await settle();
    expect(answered).toEqual([{ cover: "red" }]);
    expect(app.q("[data-book-page]")).not.toBeNull();
    expect(app.q("[data-book-start]")).toBeNull();

    // Close leads back to it.
    await act(async () => void (await closeDocument(app.editor())));
    await settle();
    expect(app.q("[data-book-start]")).not.toBeNull();
  });

  test("a module that did not load leaves a start screen that says so", async () => {
    const app = await mountApplication({ missing: true });
    await app.arrive();
    expect(app.q(START)?.dataset.applicationStart).toBe("none");
    expect(app.q(`${START} [role="alert"]`)?.textContent).toContain(
      "Reload the page",
    );
    expect(app.q("[data-application-start-command]")).toBeNull();
  });
});

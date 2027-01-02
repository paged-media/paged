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
import {
  applicationStage,
  closeDocument,
  createEditorScope,
  historyKindOf,
  kindDocumentOf,
  openFile,
  saveStateOf,
  setApplication,
  usePaged,
  useRegistries,
  type ModeContribution,
  type PagedEditor,
  type ShellRegistries,
} from "@paged-media/shell";

import { EngineWorker, headlessEngine } from "../panels/engine-worker";
import { CanvasClient as Client } from "@paged-media/client";
import { BOOK_KIND, bookKind } from "../support/book-kind";
import { settle, TestShell } from "../support/test-shell";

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

afterEach(cleanup);

/** The module comes in after the shell, as a downloaded one does;
 *  `missing`: it never does. */
async function mountApplication(options: { missing?: boolean } = {}) {
  const { worker } = await headlessEngine();
  const client: CanvasClient = new Client({
    workerFactory: () => new EngineWorker(worker) as unknown as Worker,
  });
  const scope = createEditorScope();
  let settled!: () => void;
  const ready = new Promise<void>((r) => (settled = r));
  const spec = { id: "book", documentKind: BOOK_KIND };
  setApplication(scope, spec, { ready: () => ready });
  const { book, kind } = bookKind();
  const live: { editor?: PagedEditor; registries?: ShellRegistries } = {};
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
        modes={MODES}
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

  test("Undo is the document's: its module takes the step", async () => {
    const app = await mountApplication();
    await app.arrive();
    await act(async () => app.book.type("one"));
    const own = historyKindOf(app.editor())!;
    expect(own.history?.()).toEqual({ undo: { label: "typing" }, redo: null });
    await act(async () => void (await own.undo?.()));
    expect(app.book.text).toBe("");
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

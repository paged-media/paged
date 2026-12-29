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

// SH-10 (UX audit F-01, root R8): a file dropped on the canvas replaced an
// edited document at once. The whole PagedShell mounted in happy-dom over
// the real engine: an edit makes the document dirty, a drop on the canvas
// drop target asks the replace question (ADR 230), and each answer does
// what it says. File ▸ New, the control, asks through the same prompt.

import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";
import { useEffect } from "react";

import { CanvasClient } from "@paged-media/client";
import {
  confirmClose,
  setDocumentSaver,
  createEditorScope,
  useRegistries,
  type ModeContribution,
  type ShellRegistries,
} from "@paged-media/shell";
import { covers, gestureFixture } from "@paged-media/test-kit";

import { EngineWorker, headlessEngine } from "../panels/engine-worker";
import { TestShell } from "../support/test-shell";
import { documentSteps, nothingTo } from "../../src/commands/app/undo-steps";
import { historyStoreOf } from "../../src/panels/review/history-store";

const MODES: ModeContribution[] = [
  {
    id: "design",
    title: "Design",
    icon: "mode-design",
    order: 0,
    slots: { left: "test.left" },
  },
];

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

async function mountShell() {
  const { worker } = await headlessEngine();
  const engine = new EngineWorker(worker);
  const client = new CanvasClient({
    workerFactory: () => engine as unknown as Worker,
  });
  const blank = await client.newBlankDocument(612, 792);
  let registries: ShellRegistries | null = null;
  let view!: ReturnType<typeof render>;
  const scope = createEditorScope();
  await act(async () => {
    view = render(
      <TestShell
        client={client}
        scope={scope}
        panels={[
          { id: "test.left", title: "Left", component: () => <p>left</p> },
        ]}
        modes={MODES}
      >
        <Capture onRegistries={(r) => (registries = r)} />
      </TestShell>,
    );
  });
  await settle();
  if (!registries) throw new Error("PagedShell did not publish registries");
  const r: ShellRegistries = registries;
  return {
    client,
    scope,
    registries: r,
    view,
    /** An edit: the document now has unsaved changes. */
    async edit() {
      const reply = await client.mutate({
        op: "insertFrame",
        args: { pageId: blank.pageIds[0], bounds: [20, 20, 80, 80] },
      });
      expect(reply.kind).toBe("mutationApplied");
      expect((await client.documentMeta()).dirty).toBe(true);
    },
    async drop(file: File) {
      const target = view.container.querySelector("[data-cockpit-canvas]");
      if (!target) throw new Error("no canvas drop target");
      await act(async () => {
        fireEvent.drop(target, { dataTransfer: { files: [file], types: [] } });
      });
      await settle();
    },
    dialog: () =>
      document.querySelector('[data-testid="replace-document-dialog"]'),
    button: (id: string) =>
      document.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`),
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
}

const targetsFile = () =>
  new File([gestureFixture("targets").slice()], "Targets.idml", {
    type: "application/vnd.adobe.indesign-idml-package",
  });

describe("SH-10 (UX audit F-01): a drop on an edited document asks first", () => {
  test("the drop asks; Cancel keeps the document and its edit", async () => {
    covers("command:paged.file.openIdml");
    const s = await mountShell();
    await s.edit();
    await s.drop(targetsFile());
    expect(s.dialog()).not.toBeNull();
    expect(s.dialog()?.getAttribute("role")).toBe("alertdialog");
    expect(s.dialog()?.textContent).toContain("Opening Targets.idml");
    // No save is registered in this mount: Don't save and Cancel only.
    expect(s.button("replace-document-save")).toBeNull();
    await s.click("replace-document-keep");
    expect(s.dialog()).toBeNull();
    const meta = await s.client.documentMeta();
    expect([meta.dirty, meta.pageCount]).toEqual([true, 1]);
  });

  test("Don't save replaces the document with the dropped file", async () => {
    covers("command:paged.file.openIdml");
    const s = await mountShell();
    await s.edit();
    await s.drop(targetsFile());
    await s.click("replace-document-discard");
    await settle();
    expect(s.dialog()).toBeNull();
    const meta = await s.client.documentMeta();
    expect(meta.dirty).toBe(false);
    expect(meta.pageCount).toBe(2);
  });

  test("Save saves first, then replaces", async () => {
    covers("command:paged.file.openIdml");
    const s = await mountShell();
    let saves = 0;
    disposers.push(
      setDocumentSaver(s.scope, () => {
        saves += 1;
        s.client.markSaved();
      }),
    );
    await s.edit();
    await s.drop(targetsFile());
    expect(s.button("replace-document-save")).not.toBeNull();
    // Cancel starts with focus (ADR 230, amended by Direct Layout 13.14),
    // never Don't save.
    expect(document.activeElement?.getAttribute("data-testid")).toBe(
      "replace-document-keep",
    );
    await s.click("replace-document-save");
    await settle();
    expect(saves).toBe(1);
    expect((await s.client.documentMeta()).pageCount).toBe(2);
  });

  test("a close names the document and its steps, and replaces nothing", async () => {
    const s = await mountShell();
    await s.edit();
    await s.edit();
    // What is no step of the history is not counted as an edit.
    await s.client.executeScript("1 + 1");
    let closes: Promise<boolean> | undefined;
    await act(async () => {
      closes = confirmClose(s, "Annual");
    });
    await settle();
    const text = s.dialog()?.textContent ?? "";
    expect(text).toContain("2 edits are unsaved.");
    expect(text).toContain("Lose 2 edits");
    expect(text).not.toContain("replaces");
    await s.click("replace-document-keep");
    expect(await closes).toBe(false);
  });

  test("control: File ▸ New asks through the same prompt", async () => {
    covers("command:paged.file.new");
    const s = await mountShell();
    await s.edit();
    let invoked: Promise<unknown> = Promise.resolve();
    await act(async () => {
      invoked = s.registries.commands.invoke("paged.file.new");
    });
    await settle();
    expect(s.dialog()?.textContent).toContain("Creating a new document");
    await s.click("replace-document-keep");
    await invoked;
    expect((await s.client.documentMeta()).dirty).toBe(true);
  });

  // Its margins were the document's first undo step: the first Cmd+Z in a
  // new document took them away.
  test("a new document's margins, columns and pages are no undo step", async () => {
    covers("command:paged.file.new");
    const s = await mountShell();
    // The Edit menu and the History panel read the steps all along.
    const history = historyStoreOf(s.client);
    history.subscribe(() => undefined);
    documentSteps(s.client);
    await act(async () => {
      await s.registries.commands.invoke("paged.file.new", {
        widthPt: 400,
        heightPt: 600,
        pages: 3,
        columns: 2,
        margins: { top: 36, bottom: 48, inside: 40, outside: 30 },
      });
    });
    await settle();
    const pages = async () =>
      (await s.client.collection("pages")) as { selfId: string }[];
    const made = await pages();
    expect(made).toHaveLength(3);
    const top = () =>
      s.client.send({
        kind: "requestGet",
        payload: { address: `page:${made[0]!.selfId}`, path: "pageMarginTop" },
      } as never);
    const before = (await top()).payload;
    expect(JSON.stringify(before)).toContain("36");
    const log = await s.client.undoLog();
    expect([log.undoLen, log.redoLen]).toEqual([0, 0]);
    expect(nothingTo(s.client, "undo")).toBe(true);
    expect(history.getSnapshot().log?.undo).toEqual([]);
    expect((await s.client.documentMeta()).dirty).toBe(false);
    await s.client.undo();
    expect(await pages()).toHaveLength(3);
    expect((await top()).payload).toEqual(before);
  });
});

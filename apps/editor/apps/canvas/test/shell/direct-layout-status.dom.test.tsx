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

// The shelf's check status (the brief's 07.11): the whole PagedShell in
// happy-dom over the real engine, in the Direct Layout body. The shelf
// states what the last completed layout check found, its coverage, the
// revision it read and when; says "not checked" before the first check;
// loses the result the moment an edit lands, before any check runs again,
// keeping it as the previous result; and makes no claim about an exported
// PDF. The checks are the canvas app's layout check (issues/layout-check.ts),
// run here by hand as the app runs it after a change.

import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";

import { CanvasClient } from "@paged-media/client";
import {
  createEditorScope,
  memoryStorage,
  PagedShell,
  setEditorStorage,
  type ModeContribution,
} from "@paged-media/shell";
import { BUILT_IN_TOOLS } from "@paged-media/tools";

import { runLayoutCheck } from "../../src/issues/layout-check";
import { EngineWorker, headlessEngine } from "../panels/engine-worker";
import { CHECKS, checksDocument, interBytes } from "../panels/support/checks";

const MODES: ModeContribution[] = [
  {
    id: "design",
    title: "Design",
    icon: "panel-canvas",
    order: 0,
    slots: { left: "paged.pages" },
  },
];

afterEach(() => cleanup());

const settle = async () => {
  for (let i = 0; i < 5; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
};

async function mount() {
  const { worker } = await headlessEngine();
  const engine = new EngineWorker(worker);
  const client = new CanvasClient({
    workerFactory: () => engine as unknown as Worker,
  });
  await client.registerFont("Inter", interBytes());
  const scope = createEditorScope();
  setEditorStorage(scope, memoryStorage());
  let view!: ReturnType<typeof render>;
  await act(async () => {
    view = render(
      <PagedShell
        client={client}
        scope={scope}
        ownsPage={false}
        guardUnload={false}
        panels={["paged.pages", "paged.preflight"].map((id) => ({
          id,
          title: id.replace("paged.", ""),
          component: () => <p data-test-panel={id}>{id}</p>,
        }))}
        tools={BUILT_IN_TOOLS}
        modes={MODES}
        initialMode="design"
        canvasComponent={() => <div data-test-canvas />}
        directLayout={{ preview: true, url: true }}
      />,
    );
  });
  // Opened once the shell listens, as File ▸ Open does: the shell holds
  // the document's handle (its pages).
  await act(async () => {
    await client.loadDocument(checksDocument());
  });
  await settle();
  const q = (selector: string) =>
    view.container.querySelector<HTMLElement>(selector);
  const check = async () => {
    const pages = (await client.collection<{ selfId: string }>("pages")).map(
      (p) => p.selfId,
    );
    await act(async () => {
      await runLayoutCheck(scope, client, pages);
    });
    await settle();
  };
  return { scope, client, q, check };
}

describe("the shelf's check status", () => {
  test("DL-07.11 — the footer states the check, loses its result at the edit before any recheck, and makes no claim about the exported PDF", async () => {
    const shell = await mount();
    const status = () => shell.q("[data-dl-preflight]")!;
    const detail = () => status().getAttribute("data-dl-check-detail")!;
    // No check has run in this editor: it does not say "no issues".
    expect(status().getAttribute("data-dl-preflight")).toBe("unchecked");
    expect(status().textContent).toContain("Not checked");
    // The layout check: what it checked, over which pages, the revision it
    // read and when.
    await shell.check();
    const checked = shell.client.documentRevision!.revision;
    expect(status().getAttribute("data-dl-preflight")).toBe("clear");
    expect(status().textContent).toContain("No layout issues");
    expect(detail()).toContain(
      `Last completed check · Layout checks · No layout issues · Coverage · All 2 pages · Revision ${checked} · checked just now`,
    );
    expect(detail()).toContain(
      "The exported PDF still needs its own verification.",
    );
    // An edit of the headline: the result is gone at once, before any
    // check runs again, and kept as the previous result.
    await act(async () => {
      await shell.client.mutate({
        op: "insertText",
        args: { storyId: CHECKS.story, offset: 0, text: "New headline. " },
      } as never);
    });
    await settle();
    expect(status().getAttribute("data-dl-preflight")).toBe("stale");
    expect(status().textContent).toContain("Changed since check");
    expect(detail()).toContain(
      `The document changed in revision ${checked + 1}, after this check. Results need updating.`,
    );
    expect(detail()).toContain("Previous results: No layout issues");
    expect(status().getAttribute("data-dl-check-revision")).toBe(
      String(checked),
    );
    // A fresh check: a current result of the new revision, and still no
    // claim about the PDF.
    await shell.check();
    expect(status().getAttribute("data-dl-preflight")).toBe("clear");
    expect(detail()).toContain(`Revision ${checked + 1}`);
    const words = shell.q('[data-dl-region="shelf"]')!.textContent!;
    expect(words).not.toMatch(/PDF (checked|ready|verified|written|passed)/i);
    expect(words).not.toMatch(/ready to export/i);
  });

  test("an overset story found by the layout check is a warning, and stays the previous result after an edit", async () => {
    const shell = await mount();
    const status = () => shell.q("[data-dl-preflight]")!;
    await act(async () => {
      await shell.client.mutate({
        op: "insertText",
        args: { storyId: CHECKS.story, offset: 0, text: "word ".repeat(800) },
      } as never);
    });
    await shell.check();
    expect(status().getAttribute("data-dl-preflight")).toBe("warning");
    expect(status().textContent).toContain("1 warning");
    await act(async () => {
      await shell.client.mutate({
        op: "insertText",
        args: { storyId: CHECKS.story, offset: 0, text: "more " },
      } as never);
    });
    await settle();
    expect(status().getAttribute("data-dl-preflight")).toBe("stale");
    expect(status().getAttribute("data-dl-check-detail")).toContain(
      "Previous results: 1 warning",
    );
  });
});

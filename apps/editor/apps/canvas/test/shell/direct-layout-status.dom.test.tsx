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

// The shelf's check status (the brief's 07.11, as far as today's state
// goes): the whole PagedShell in happy-dom over the real engine, in the
// Direct Layout body. The shelf states what the layout checks found and
// when, says "not checked" before the first check, loses the result the
// moment an edit lands, and makes no claim about an exported PDF. Which job
// and revision a result belongs to waits for the check results of plan
// track PN; no DL-07.11 claim here.

import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";

import { CanvasClient } from "@paged-media/client";
import {
  createEditorScope,
  memoryStorage,
  PagedShell,
  setEditorStorage,
  setPublicationIssues,
  type ModeContribution,
} from "@paged-media/shell";
import { BUILT_IN_TOOLS } from "@paged-media/tools";

import { EngineWorker, headlessEngine } from "../panels/engine-worker";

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
  await client.newBlankDocument(612, 792);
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
  await settle();
  const q = (selector: string) =>
    view.container.querySelector<HTMLElement>(selector);
  return { scope, client, q };
}

describe("the shelf's check status (07.11, as far as today's state goes)", () => {
  test("it states what the layout checks found and when, loses the result the moment an edit lands, and makes no claim about an exported PDF", async () => {
    const shell = await mount();
    const status = () => shell.q("[data-dl-preflight]")!;
    // No check has run in this editor: it does not say "no issues".
    expect(status().getAttribute("data-dl-preflight")).toBe("unchecked");
    expect(status().textContent).toContain("Not checked");
    // A layout check (the publication's reads) with one warning; the last
    // export's own finding is no layout result.
    await act(async () => {
      setPublicationIssues(shell.scope, [
        {
          id: "overset:s1",
          kind: "overset",
          severity: "warning",
          label: "Overset text",
        },
        {
          id: "output-standard:x:0",
          kind: "output-standard",
          severity: "error",
          label: "Not PDF/X",
        },
      ]);
    });
    await settle();
    expect(status().getAttribute("data-dl-preflight")).toBe("warning");
    expect(status().textContent).toContain("1 warning");
    const detail = status().getAttribute("data-dl-check-detail")!;
    expect(detail).toContain("Layout checks · 1 warning · checked just now");
    expect(detail).toContain("The exported PDF needs its own check.");
    // An edit: the result is gone at once, before any check runs again.
    const page = (
      await shell.client.collection<{ selfId: string }>("pages")
    )[0]!.selfId;
    await act(async () => {
      await shell.client.mutate({
        op: "insertFrame",
        args: { pageId: page, bounds: [10, 10, 50, 50] },
      } as never);
    });
    await settle();
    expect(status().getAttribute("data-dl-preflight")).toBe("stale");
    expect(status().textContent).toContain("Changed since check");
    const staleDetail = status().getAttribute("data-dl-check-detail")!;
    expect(staleDetail).toContain("Layout checks · checked just now");
    expect(staleDetail).toContain("Previous results: 1 warning");
    // A fresh check: a current result again, and still no PDF claim.
    await act(async () => {
      setPublicationIssues(shell.scope, []);
    });
    await settle();
    expect(status().getAttribute("data-dl-preflight")).toBe("clear");
    expect(status().textContent).toContain("No layout issues");
    expect(status().getAttribute("data-dl-check-detail")).toContain(
      "Layout checks · No layout issues · checked just now",
    );
    const words = shell.q('[data-dl-region="shelf"]')!.textContent!;
    expect(words).not.toMatch(/PDF (checked|ready|verified|written)/i);
  });
});

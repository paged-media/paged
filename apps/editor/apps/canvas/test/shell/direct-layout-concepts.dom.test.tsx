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

// The three concepts (the Direct Layout brief): the viewed spread, the page
// selection and the object selection, each with its own mark and name in
// the shelf's page navigator and the document row's breadcrumb. The whole
// PagedShell in happy-dom over the real engine, nine facing pages.

import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";
import { useEffect } from "react";

import {
  CanvasClient,
  type ElementId,
  type Mutation,
} from "@paged-media/client";
import {
  createEditorScope,
  layoutPageRects,
  memoryStorage,
  pickPage,
  setEditorStorage,
  useCamera,
  useDocument,
  useSelection,
  type ModeContribution,
} from "@paged-media/shell";
import { BUILT_IN_TOOLS } from "@paged-media/tools";

import { EngineWorker, headlessEngine } from "../panels/engine-worker";
import { TestShell } from "../support/test-shell";

const MODES: ModeContribution[] = [
  {
    id: "design",
    title: "Design",
    icon: "panel-canvas",
    order: 0,
    slots: { left: "paged.pages" },
  },
];

const VIEW = [1043, 821] as const;

type Probe = {
  camera: ReturnType<typeof useCamera>;
  selection: ReturnType<typeof useSelection>;
  document: ReturnType<typeof useDocument>;
};

function Capture({ onProbe }: { onProbe(probe: Probe): void }) {
  const camera = useCamera();
  const selection = useSelection();
  const document = useDocument();
  const { setViewportSize } = camera;
  useEffect(() => setViewportSize(VIEW), [setViewportSize]);
  useEffect(() => {
    onProbe({ camera, selection, document });
  });
  return null;
}

afterEach(() => cleanup());

const settle = async (rounds = 6) => {
  for (let i = 0; i < rounds; i++) {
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
  const first = await client.newBlankDocument(612, 792, undefined, {
    pages: 9,
    facingPages: true,
  });
  const scope = createEditorScope();
  setEditorStorage(scope, memoryStorage());
  const probe: { current: Probe | null } = { current: null };
  let view!: ReturnType<typeof render>;
  await act(async () => {
    view = render(
      <TestShell
        client={client}
        scope={scope}
        embedded
        panels={[
          {
            id: "paged.pages",
            title: "pages",
            component: () => <p data-test-panel="paged.pages">pages</p>,
          },
        ]}
        tools={BUILT_IN_TOOLS}
        modes={MODES}
      >
        <Capture
          onProbe={(next) => {
            probe.current = next;
          }}
        />
      </TestShell>,
    );
  });
  await settle();
  await act(async () => {
    probe.current!.document.setHandle(first);
  });
  await settle(10);
  const p = () => probe.current!;
  const order = () => p().document.handle!.pageIds.map(String);
  /** Centre page `n` (1-based) in the view at 30 %. */
  const view_ = async (n: number) => {
    const h = p().document.handle!;
    const r = layoutPageRects(h.pageSizesPt, h.pageOriginsPt)[n - 1]!;
    const scale = 0.3;
    await act(async () => {
      p().camera.setCamera({
        scale,
        tx: VIEW[0] / 2 - (r.x + r.w / 2) * scale,
        ty: VIEW[1] / 2 - (r.y + r.h / 2) * scale,
        rotation: 0,
      });
    });
    await settle(4);
  };
  const q = (selector: string) =>
    view.container.querySelector<HTMLElement>(selector);
  const named = (el: Element | null) =>
    [...(el?.querySelectorAll('[role="img"]') ?? [])].map((i) =>
      i.getAttribute("aria-label"),
    );
  /** The text shown, without the marks' titles. */
  const shown = (el: Element | null) => {
    const copy = el?.cloneNode(true) as Element | undefined;
    copy?.querySelectorAll("svg").forEach((svg) => svg.remove());
    return copy?.textContent ?? null;
  };
  return { client, scope, p, order, view: view_, q, named, shown };
}

describe("the three concepts (SH-2)", () => {
  test("the viewed spread, the page selection and the object selection each have their own mark and name", async () => {
    const r = await mount();
    // The viewed spread: an eye, named by the spread's pages.
    await r.view(7);
    const shelf = r.q("[data-dl-pages]");
    expect(r.named(shelf)).toEqual(["Viewed spread: pages 6–7"]);
    expect(r.q("[data-dl-viewed]")?.getAttribute("data-dl-viewed")).toBe(
      [r.order()[5], r.order()[6]].join(" "),
    );
    expect(r.named(r.q('[data-dl-crumb="page"]'))).toEqual([
      "Viewed spread: pages 6–7",
    ]);
    // No page selection and no object selection yet: no marks for them.
    expect(r.q("[data-dl-page-selection]")).toBeNull();
    expect(r.q('[data-dl-crumb="pages"]')).toBeNull();
    expect(r.q('[data-dl-crumb="selection"]')).toBeNull();

    // A page selection, apart from the view.
    await act(async () => {
      pickPage(r.scope, r.order()[1]!, "replace", r.order());
      pickPage(r.scope, r.order()[2]!, "extend", r.order());
    });
    await settle(2);
    const picked = r.q("[data-dl-page-selection]");
    expect(r.shown(picked)).toBe("2–3");
    expect(r.named(picked)).toEqual(["Selected pages: pages 2–3"]);
    const crumb = r.q('[data-dl-crumb="pages"]');
    expect(r.shown(crumb)).toBe("Pages 2–3");
    expect(r.named(crumb)).toEqual(["Selected pages"]);

    // Moving the view changes the viewed spread only.
    await r.view(9);
    expect(r.named(shelf)).toEqual([
      "Viewed spread: pages 8–9",
      "Selected pages: pages 2–3",
    ]);
    expect(r.shown(r.q("[data-dl-page-selection]"))).toBe("2–3");

    // An object selection: its own mark, the page selection kept.
    const frame = (
      await r.client.mutate({
        op: "insertFrame",
        args: { pageId: r.order()[8], bounds: [72, 72, 200, 200] },
      } as unknown as Mutation)
    ).payload as { createdId: ElementId };
    // Selected as the canvas selects: the ids, then their geometry.
    const geometry = await r.client.elementGeometry([frame.createdId]);
    await act(async () => {
      r.p().selection.setElementSelection([frame.createdId]);
      r.p().selection.setElementGeometry(geometry);
    });
    await settle(2);
    expect(r.named(r.q('[data-dl-crumb="selection"]'))).toEqual([
      "Selected objects",
    ]);
    expect(r.shown(r.q("[data-dl-page-selection]"))).toBe("2–3");

    // The trail names the page the selection lies on (Direct Layout 07.08:
    // "Issue 04 → Page 7 → Paper fold"), not the page in view: viewing
    // pages 6–7 with the frame on page 9 selected reads "Page 9 › 1 object".
    await r.view(7);
    const where = r.q('[data-dl-crumb="page"]');
    expect(r.shown(where)).toBe("Page 9");
    expect(r.named(where)).toEqual([]);
    expect(where?.getAttribute("title")).toBe("Selected objects: page 9");
    // The picked pages stand apart from the trail, after it.
    const trail = [...r.q("[data-dl-breadcrumb] ol")!.children].map((li) =>
      li.getAttribute("data-dl-crumb"),
    );
    expect(trail).toEqual(["name", "page", "selection", "pages"]);
    // Nothing selected: the page in view again, with its eye.
    await act(async () => {
      r.p().selection.setElementSelection([]);
    });
    await settle(2);
    expect(r.named(r.q('[data-dl-crumb="page"]'))).toEqual([
      "Viewed spread: pages 6–7",
    ]);
  });
});

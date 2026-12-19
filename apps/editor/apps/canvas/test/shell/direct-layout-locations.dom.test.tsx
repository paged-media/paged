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

// Locations (the brief's 07.10; editor ADR 1211, amendment of 2026-12-17):
// the whole PagedShell in happy-dom over the real engine, in the Direct
// Layout body. A nine-page facing document has a table on page 8 and an
// overset story on page 9. The navigations go through the canvas app's own
// tween (`useCameraTween`, as `navigateCamera` calls it: recorded, with
// the arrival's zoom strategy), lent to the location trail as the canvas
// app lends it; Back and Forward are the shelf's Locations popover.

import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { useEffect } from "react";

import {
  CanvasClient,
  type Camera,
  type ElementId,
  type Mutation,
} from "@paged-media/client";
import {
  bindLocationCamera,
  revealing,
  createEditorScope,
  layoutPageRects,
  memoryStorage,
  setEditorStorage,
  useCamera,
  useDocument,
  useSelection,
  useEditorScope,
  useTableSelection,
  type Arrival,
  type ModeContribution,
} from "@paged-media/shell";
import { BUILT_IN_TOOLS } from "@paged-media/tools";

import { useCameraTween } from "../../src/ui/useAnimatedCamera";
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

const PANELS = [
  "paged.pages",
  "paged.navigator",
  "paged.layers",
  "paged.paragraph-styles",
  "paged.swatches",
  "paged.stroke",
];

const VIEW = [1043, 821] as const;

type Probe = {
  camera: ReturnType<typeof useCamera>;
  selection: ReturnType<typeof useSelection>;
  table: ReturnType<typeof useTableSelection>;
  document: ReturnType<typeof useDocument>;
  navigate: (to: Camera, arrival?: Arrival) => void;
};

/** The editor's camera, selections and document, and the canvas app's
 *  navigation: its tween, recorded, lent to the trail for returns. */
function Capture({ onProbe }: { onProbe(probe: Probe): void }) {
  const scope = useEditorScope();
  const camera = useCamera();
  const selection = useSelection();
  const table = useTableSelection();
  const document = useDocument();
  const { animateTo, destination } = useCameraTween(
    camera.camera,
    camera.setCamera,
  );
  const { setViewportSize } = camera;
  useEffect(() => setViewportSize(VIEW), [setViewportSize]);
  useEffect(
    () =>
      bindLocationCamera(scope, {
        animate: (to) => animateTo(to, { durationMs: 0 }),
        destination,
      }),
    [scope, animateTo, destination],
  );
  useEffect(() => {
    onProbe({
      camera,
      selection,
      table,
      document,
      navigate: (to, arrival) =>
        animateTo(to, { record: true, arrival, durationMs: 0 }),
    });
  });
  return null;
}

afterEach(() => cleanup());

/** The engine of the mounted shell, for `settle`. */
let mountedEngine: EngineWorker | null = null;

/** Until the engine has been quiet for `turns` turns: a return asks it
 *  several things one after the other before it selects. */
const settle = async (turns = 6) => {
  for (let i = 0, quiet = 0; i < 400 && quiet < turns; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    quiet = mountedEngine?.busy ? 0 : quiet + 1;
  }
};

async function apply(client: CanvasClient, m: unknown) {
  let reply!: Awaited<ReturnType<CanvasClient["mutate"]>>;
  await act(async () => {
    reply = await client.mutate(m as Mutation);
  });
  if (reply.kind !== "mutationApplied")
    throw new Error(`refused: ${JSON.stringify(reply)}`);
  return reply.payload as { createdId?: ElementId };
}

async function newestStory(client: CanvasClient): Promise<string> {
  const stories = (await client.collection("stories")) as Array<{
    selfId: string;
  }>;
  return stories[stories.length - 1]!.selfId;
}

async function mount() {
  const { worker } = await headlessEngine();
  const engine = new EngineWorker(worker);
  mountedEngine = engine;
  const client = new CanvasClient({
    workerFactory: () => engine as unknown as Worker,
  });
  // Nine pages in facing spreads (1, 2–3, 4–5, 6–7, 8–9), with the
  // editor's Inter as the fallback font so text lays out.
  const inter = new Uint8Array(
    readFileSync(join(import.meta.dir, "../../public/fonts/Inter.ttf")),
  );
  const first = await client.newBlankDocument(612, 792, inter, {
    pages: 9,
    facingPages: true,
  });
  const scope = createEditorScope();
  setEditorStorage(scope, memoryStorage());
  const probe: { current: Probe | null } = { current: null };
  const onProbe = (next: Probe) => {
    probe.current = next;
  };
  let view!: ReturnType<typeof render>;
  await act(async () => {
    view = render(
      <TestShell
        client={client}
        scope={scope}
        embedded
        panels={PANELS.map((id) => ({
          id,
          title: id.replace("paged.", ""),
          component: () => <p data-test-panel={id}>{id}</p>,
        }))}
        tools={BUILT_IN_TOOLS}
        modes={MODES}
        directLayout={{ preview: true, url: true }}
      >
        <Capture onProbe={onProbe} />
      </TestShell>,
    );
  });
  await settle();
  await act(async () => {
    probe.current!.document.setHandle(first);
  });
  await settle();
  const pages = probe.current!.document.handle!.pageIds.map(String);
  // Page 8: a table of three columns and four rows.
  await apply(client, {
    op: "insertTextFrame",
    args: { pageId: pages[7], bounds: [100, 72, 300, 400] },
  });
  const tableStory = await newestStory(client);
  const table = await apply(client, {
    op: "insertTable",
    args: { storyId: tableStory, rows: 4, cols: 3 },
  });
  const tableId = (table.createdId as { id: { table_id: string } }).id.table_id;
  // Page 9: a small frame with more text than it holds (overset).
  const overset = (
    await apply(client, {
      op: "insertTextFrame",
      args: { pageId: pages[8], bounds: [100, 72, 130, 200] },
    })
  ).createdId!;
  const oversetStory = await newestStory(client);
  await apply(client, {
    op: "insertText",
    args: {
      storyId: oversetStory,
      offset: 0,
      text: "Paper weights and finishes. ".repeat(60),
    },
  });
  await settle(8);
  const p = () => probe.current!;
  const rects = () => {
    const h = p().document.handle!;
    return layoutPageRects(h.pageSizesPt, h.pageOriginsPt);
  };
  const pageIds = () => p().document.handle!.pageIds.map(String);
  /** A camera at `scale` with the document point (x, y) at the centre. */
  const centredOn = (x: number, y: number, scale: number): Camera => ({
    scale,
    tx: VIEW[0] / 2 - x * scale,
    ty: VIEW[1] / 2 - y * scale,
    rotation: 0,
  });
  const tabs = () =>
    [...view.container.querySelectorAll('[role="tab"]')].map((el) =>
      el.getAttribute("data-dl-id"),
    );
  const popover = () =>
    document.querySelector<HTMLElement>("[data-dl-locations-popover]");
  const openLocations = async () => {
    await act(async () => {
      fireEvent.pointerDown(
        view.container.querySelector("[data-dl-locations]")!,
        { button: 0, pointerType: "mouse" },
      );
      (
        view.container.querySelector("[data-dl-locations]") as HTMLElement
      ).click();
    });
    await settle(2);
    return popover();
  };
  const press = async (selector: string) => {
    const pop = popover() ?? (await openLocations());
    const button = pop!.querySelector<HTMLElement>(selector);
    if (!button) throw new Error(`no ${selector} in ${pop?.textContent}`);
    await act(async () => {
      button.click();
    });
    await settle(6);
  };
  return {
    client,
    scope,
    view,
    p,
    rects,
    pageIds,
    centredOn,
    tabs,
    popover,
    openLocations,
    press,
    tableStory,
    tableId,
    overset,
    oversetStory,
  };
}

type Rig = Awaited<ReturnType<typeof mount>>;

/** At cell B3 of page 8's table at 180 %, as a user leaves it. */
async function atB3(r: Rig) {
  const [x, y] = [r.rects()[7]!.x + 236, r.rects()[7]!.y + 200];
  await act(async () => {
    r.p().camera.setCamera(r.centredOn(x, y, 1.8));
    r.p().table.selectCell({
      storyId: r.tableStory,
      tableId: r.tableId,
      row: 2,
      col: 1,
      pageId: r.pageIds()[7]!,
      frameBounds: null,
    });
  });
  await settle();
}

/** The issues' reveal (issues/reveal-targets.ts): select the frame, then
 *  fit it — here at 125 %, centred on it, `delayMs` later (an engine that
 *  answers slowly). */
async function visitOverset(r: Rig, delayMs = 0) {
  const rect = r.rects()[8]!;
  await revealing(r.scope, async () => {
    await act(async () => {
      const applied = await r.client.setElementSelection(
        [r.overset],
        "replace",
      );
      r.p().selection.setElementSelection(applied);
    });
    await new Promise((done) => setTimeout(done, delayMs));
    await act(async () => {
      r.p().navigate(r.centredOn(rect.x + 136, rect.y + 115, 1.25), {
        strategy: "fitSelection",
      });
    });
  });
  await settle();
}

/** Spread 6–7, fitted. */
async function visitSpread(r: Rig) {
  const [a, b] = [r.rects()[5]!, r.rects()[6]!];
  const x0 = Math.min(a.x, b.x);
  const x1 = Math.max(a.x + a.w, b.x + b.w);
  const y0 = Math.min(a.y, b.y);
  const y1 = Math.max(a.y + a.h, b.y + b.h);
  const scale = Math.min(
    (VIEW[0] - 80) / (x1 - x0),
    (VIEW[1] - 80) / (y1 - y0),
  );
  await act(async () => {
    r.p().navigate(r.centredOn((x0 + x1) / 2, (y0 + y1) / 2, scale), {
      strategy: "fitSpread",
      pageIds: [r.pageIds()[5]!, r.pageIds()[6]!],
    });
  });
  await settle();
}

describe("Locations (SH-2)", () => {
  test("DL-07.10 — from the table visit the last overset frame, then spread 6–7: Back twice restores B3 at 180 %, Forward reveals the same last frame; the document and the tabs are unchanged", async () => {
    const r = await mount();
    // The frame is the last frame of an overset story.
    const stories = (await r.client.collection("stories")) as {
      selfId: string;
      overset?: boolean;
    }[];
    expect(stories.find((s) => s.selfId === r.oversetStory)?.overset).toBe(
      true,
    );
    const chain = await r.client.frameChain(r.oversetStory);
    expect(chain[chain.length - 1]?.frameId).toBe(r.overset.id as string);

    await atB3(r);
    const undoBefore = (await r.client.undoLog()).undoLen;
    const tabsBefore = r.tabs();
    await visitOverset(r);
    await visitSpread(r);

    // The popover names the places, nearest first.
    const pop = await r.openLocations();
    const rows = [...pop!.querySelectorAll("[data-dl-location-back]")].map(
      (el) => el.textContent,
    );
    expect(rows).toHaveLength(2);
    expect(rows[0]).toBe("p. 9 · Text frame · Fit selection · 125%");
    expect(rows[1]).toBe("p. 8 · Row 3, Column 2 · 180%");
    expect(
      pop!.querySelector("[data-dl-location-current]")?.textContent,
    ).toMatch(/^Current viewpp\. 6–7 · Text frame · Fit spread · \d+%$/);

    // Back twice, by the popover's "Back to".
    await r.press("[data-dl-location-back-one]");
    expect(r.p().camera.peekCamera().scale).toBeCloseTo(1.25, 6);
    await r.press("[data-dl-location-back-one]");
    const b3 = r.p().camera.peekCamera();
    expect(b3.scale).toBeCloseTo(1.8, 6);
    expect(r.p().table.cell).toMatchObject({
      storyId: r.tableStory,
      tableId: r.tableId,
      row: 2,
      col: 1,
    });
    // B3's place had no frame selected: the reveal's selection is not its.
    expect(r.p().selection.elementSelection).toEqual([]);

    // Forward: the same last frame, revealed and selected.
    await r.press('[data-dl-location-forward="0"]');
    expect(r.p().camera.peekCamera().scale).toBeCloseTo(1.25, 6);
    expect(r.p().selection.elementSelection).toEqual([r.overset]);
    // No document change, no extra tab.
    expect((await r.client.undoLog()).undoLen).toBe(undoBefore);
    expect(r.tabs()).toEqual(tabsBefore);
  });

  test("a reveal that takes longer than a moment still leaves the place with its own selection", async () => {
    const r = await mount();
    await atB3(r);
    await visitOverset(r, 600);
    expect(r.p().selection.elementSelection).toEqual([r.overset]);
    await r.press("[data-dl-location-back-one]");
    expect(r.p().table.cell).toMatchObject({ row: 2, col: 1 });
    expect(r.p().selection.elementSelection).toEqual([]);
  });

  test("a place whose page is gone returns to the nearest surviving page, with a notice", async () => {
    const r = await mount();
    await visitOverset(r);
    // Leave page 9 for page 1.
    const one = r.rects()[0]!;
    await act(async () => {
      r.p().navigate(r.centredOn(one.x + one.w / 2, one.y + one.h / 2, 0.5), {
        strategy: "fitPage",
      });
    });
    await settle();
    await apply(r.client, {
      op: "deletePage",
      args: { pageId: r.pageIds()[8] },
    });
    await settle(12);
    expect(r.pageIds()).toHaveLength(8);
    await r.press("[data-dl-location-back-one]");
    // Page 8 is fitted, not the camera of a page that is gone.
    const cam = r.p().camera.peekCamera();
    const eight = r.rects()[7]!;
    const cx = (VIEW[0] / 2 - cam.tx) / cam.scale;
    const cy = (VIEW[1] / 2 - cam.ty) / cam.scale;
    expect(cx).toBeCloseTo(eight.x + eight.w / 2, 3);
    expect(cy).toBeCloseTo(eight.y + eight.h / 2, 3);
    expect(document.body.textContent).toContain(
      "Page 9 no longer exists. Showing page 8.",
    );
  });
});

describe("Overview and zoom from the shelf (Direct Layout 18.14)", () => {
  test("the shelf opens the Navigator as a popover; Escape dismisses it and gives the focus back to its button", async () => {
    const r = await mount();
    const button =
      r.view.container.querySelector<HTMLElement>("[data-dl-overview]")!;
    expect(button.getAttribute("data-dl-overview")).toBe("closed");
    expect(button.getAttribute("aria-label")).toBe("Overview and zoom");
    await act(async () => {
      button.focus();
      fireEvent.pointerDown(button, { button: 0, pointerType: "mouse" });
      button.click();
    });
    await settle(2);
    const pop = document.querySelector<HTMLElement>(
      "[data-dl-overview-popover]",
    );
    expect(
      pop?.querySelector('[data-test-panel="paged.navigator"]'),
    ).not.toBeNull();
    await act(async () => {
      fireEvent.keyDown(document.activeElement ?? pop!, { key: "Escape" });
    });
    await settle(2);
    expect(document.querySelector("[data-dl-overview-popover]")).toBeNull();
    expect(document.activeElement).toBe(button);
  }, 60_000);
});

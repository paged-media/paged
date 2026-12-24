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

// Direct Layout C3 (extensions ADR 1116, editor ADR 1256) on a mounted
// PagedShell in the Direct Layout workspace, over the real engine: an
// edit context starts in inspection, keeps the place it was entered from
// and puts it back, holds its work as a draft that a failed apply keeps,
// and asks before a document switch with its unfinished adjustments.
//
// The modules are stand-ins registered here (a draw context, an image
// draft that edits placed pictures): the tests hold the host to the
// contract, whichever module answers it. The sample documents the brief
// names are not in the public repository; a blank page with a linked
// picture frame stands in for them.

import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";
import { useEffect } from "react";
import { PNG } from "pngjs";

import {
  CanvasClient,
  type Camera,
  type ElementId,
  type LinkSummary,
} from "@paged-media/client";
import {
  IMAGE_CONTENT_CONTEXT,
  confirmReplace,
  createEditorScope,
  memoryStorage,
  setEditorStorage,
  useCamera,
  useEditContextEntry,
  useEditContextStack,
  useRegistries,
  useSelection,
  useTool,
  type EditContextContribution,
  type EditContextStackValue,
  type ModeContribution,
  type ShellRegistries,
} from "@paged-media/shell";
import { BUILT_IN_TOOLS } from "@paged-media/tools";
import type { EditContextCommitResult } from "@paged-media/plugin-api";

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

const TITLES: Record<string, string> = {
  "paged.pages": "Pages",
  "paged.layers": "Layers",
  "paged.stories": "Stories",
  "paged.paragraph-styles": "Styles",
  "paged.paragraph": "Paragraph",
  "paged.swatches": "Swatches",
  "paged.color": "Color",
  "paged.stroke": "Stroke",
};

/** The stand-in image module's own panel: it lives with paint. */
const PIXELS_PANEL = "test.pixels.panel";
const DRAW = "test.vector";
const PIXELS = "test.pixels";
const ADD_ANCHOR = "test.vector.addAnchor";
const BRUSH = "test.pixels.brush";

afterEach(() => cleanup());

interface Probe {
  registries: ShellRegistries;
  stack: EditContextStackValue;
  entry: ReturnType<typeof useEditContextEntry>;
  selection: ReturnType<typeof useSelection>;
  camera: ReturnType<typeof useCamera>;
  tool: ReturnType<typeof useTool>;
}
let probe: Probe | null = null;
function Capture() {
  const registries = useRegistries();
  const stack = useEditContextStack();
  const entry = useEditContextEntry();
  const selection = useSelection();
  const camera = useCamera();
  const tool = useTool();
  useEffect(() => {
    probe = { registries, stack, entry, selection, camera, tool };
  });
  return null;
}

async function settle(n = 10) {
  for (let i = 0; i < n; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
}

function png(): number[] {
  const img = new PNG({ width: 4, height: 4 });
  for (let i = 0; i < img.data.length; i += 4) {
    img.data[i] = 200;
    img.data[i + 3] = 255;
  }
  return Array.from(PNG.sync.write(img));
}

/** The stand-in image draft: dirty while `work` holds adjustments; its
 *  apply answers `applies` (true: ok; a string: refused, with that
 *  reason). */
function imageDraft(state: {
  work: { label: string; value?: string }[];
  applies: true | string;
  calls: string[];
  /** Says the work changed, as a module's history notification does. */
  notify: () => void;
}): EditContextContribution {
  const listeners = new Set<() => void>();
  state.notify = () => {
    for (const l of listeners) l();
  };
  return {
    type: PIXELS,
    entry: "doubleClick",
    label: "Image",
    editsPlacedImages: true,
    exitPolicy: "draft",
    matches: () => false,
    toolIds: [BRUSH],
    panelIds: [PIXELS_PANEL],
    isDirty: () => state.work.length > 0,
    pendingWork: () => state.work,
    historySteps: () => ({
      undo: state.work.map((w) => w.label),
      redo: [],
      step: () => {},
    }),
    onDidChangeHistory: (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    onApply: async (): Promise<EditContextCommitResult> => {
      state.calls.push("apply");
      if (state.applies !== true) return { ok: false, reason: state.applies };
      state.work.splice(0);
      for (const l of listeners) l();
      return { ok: true };
    },
    onSaveCopy: async () => ({ ok: true }),
    onCommit: () => void state.calls.push("commit"),
    onCancel: () => {
      state.calls.push("discard");
      state.work.splice(0);
    },
    onEnter: () => void state.calls.push("enter"),
    onExit: () => void state.calls.push("exit"),
  };
}

async function mount() {
  const { worker } = await headlessEngine();
  const engine = new EngineWorker(worker);
  const client = new CanvasClient({
    workerFactory: () => engine as unknown as Worker,
  });
  const blank = await client.newBlankDocument(612, 792);
  const pageId = blank.pageIds[0]!;
  const insert = async (bounds: [number, number, number, number]) =>
    (
      (await client.mutate({
        op: "insertFrame",
        args: { pageId, bounds },
      })) as { payload?: { createdId?: ElementId } }
    ).payload!.createdId!;
  const frame = await insert([100, 100, 200, 260]);
  await client.mutate({
    op: "placeImage",
    args: {
      elementId: (frame as { id: string }).id,
      uri: "file:///fold-detail.png",
    },
  } as never);
  await client.mutate({
    op: "replaceImageBytes",
    args: { elementId: (frame as { id: string }).id, bytes: png() },
  });
  const path = await insert([300, 100, 400, 260]);
  const scope = createEditorScope();
  setEditorStorage(scope, memoryStorage());
  probe = null;
  let view!: ReturnType<typeof render>;
  await act(async () => {
    view = render(
      <TestShell
        client={client}
        scope={scope}
        embedded
        panels={[
          ...Object.entries(TITLES).map(([id, title]) => ({
            id,
            title,
            component: () => <p data-test-panel={id}>{title}</p>,
          })),
          {
            id: PIXELS_PANEL,
            title: "Pixels",
            home: "paint" as const,
            component: () => <p data-test-panel={PIXELS_PANEL}>Pixels</p>,
          },
        ]}
        tools={BUILT_IN_TOOLS}
        modes={MODES}
      >
        <Capture />
      </TestShell>,
    );
  });
  await settle();
  if (!probe) throw new Error("PagedShell did not mount");
  const p = () => probe!;
  const root = view.container;
  const q = (selector: string) => root.querySelector<HTMLElement>(selector);
  const image = {
    work: [] as { label: string; value?: string }[],
    applies: true as true | string,
    calls: [] as string[],
    notify: () => {},
  };
  const draw: string[] = [];
  await act(async () => {
    p().registries.editContexts.register(imageDraft(image));
    p().registries.editContexts.register({
      type: DRAW,
      entry: "doubleClick",
      label: "Vector graphic",
      matches: () => false,
      toolIds: [ADD_ANCHOR],
      panelIds: ["paged.stroke"],
      onEnter: () => void draw.push("enter"),
      onExit: () => void draw.push("exit"),
    });
  });
  await settle();
  /** Each group's tabs, the one it shows and whether that one is pinned. */
  const docks = () =>
    Object.fromEntries(
      [...root.querySelectorAll<HTMLElement>("[data-dl-group]")].map((g) => [
        g.getAttribute("data-dl-group"),
        {
          tabs: [...g.querySelectorAll('[role="tab"]')].map((t) =>
            t.getAttribute("data-dl-id"),
          ),
          shows:
            g
              .querySelector('[role="tab"][aria-selected="true"]')
              ?.getAttribute("data-dl-id") ?? null,
          pinned:
            g.querySelector("[data-dl-pin]")?.getAttribute("aria-pressed") ===
            "true",
        },
      ]),
    );
  const select = async (ids: ElementId[]) => {
    await act(async () => {
      const got = await client.setElementSelection(ids, "replace");
      p().selection.setElementSelection(got);
      p().selection.setElementGeometry(await client.elementGeometry(got));
    });
    await settle();
  };
  const setCamera = async (camera: Camera) => {
    await act(async () => {
      p().camera.setCamera(camera);
    });
    await settle(2);
  };
  const pin = async (group: string) => {
    await act(async () => {
      fireEvent.click(q(`[data-dl-group="${group}"] [data-dl-pin]`)!);
    });
    await settle(2);
  };
  const click = async (selector: string) => {
    await act(async () => {
      fireEvent.click(q(selector)!);
    });
    await settle();
  };
  const undoLen = async () => (await client.undoLog(0)).undoLen;
  const links = async () =>
    (await client.collection<LinkSummary>("links")).map((l) => [
      l.hostSelfId,
      l.uri,
    ]);
  const selectedIds = () =>
    p().selection.elementSelection.map((e) => (e as { id: string }).id);
  const hit = (element: ElementId) => ({
    element,
    groupChain: [],
    pageId,
    pagePoint: [150, 180] as [number, number],
  });
  return {
    client,
    scope,
    frame,
    path,
    p,
    q,
    image,
    draw,
    docks,
    select,
    setCamera,
    pin,
    click,
    undoLen,
    links,
    selectedIds,
    hit,
  };
}

const VIEW: Camera = { scale: 1.5, tx: -40, ty: -20, rotation: 0 };
const ZOOMED: Camera = { scale: 4, tx: -600, ty: -500, rotation: 0 };
const top = (s: EditContextStackValue) => s.active?.type ?? null;

describe("the original link beside the levels", () => {
  test("a picture the document holds itself is named as embedded, never by its engine address", async () => {
    const m = await mount();
    await act(async () => {
      await m.client.mutate({
        op: "placeImage",
        args: {
          elementId: (m.frame as { id: string }).id,
          uri: "inline:pdfi4",
        },
      } as never);
    });
    await m.select([m.frame]);
    await settle();
    expect(m.q("[data-frame-link]")?.textContent).toBe("Embedded picture");
  });
});

describe("DL-07.08 — Edit inside a frame: the levels say what they change, the original link shows, and leaving puts the layout back", () => {
  test("enter the placement and cancel, then Edit image and Return to layout: frame, zoom, links, docks and the prior tool come back", async () => {
    const m = await mount();
    await m.select([m.frame]);
    await m.setCamera(VIEW);
    await act(async () => {
      m.p().tool.setBaseTool("paged.tool.rectangle");
    });
    await settle();
    const docks = m.docks();
    const links = await m.links();
    const undo = await m.undoLen();
    const geometry = await m.client.elementGeometry([m.frame]);

    // The level chooser says what each level changes and names the link.
    const hints = [
      ...document.querySelectorAll<HTMLElement>("[data-frame-level]"),
    ].map((b) => [b.textContent, b.getAttribute("data-frame-level-hint")]);
    expect(hints).toEqual([
      ["Frame", "Page position, size and stroke"],
      ["Content", "Scale and crop inside the frame"],
      ["Edit image", "Pixels, masks and adjustment layers"],
    ]);
    await settle();
    expect(m.q("[data-frame-link]")?.textContent).toBe(
      "Original link: fold-detail.png",
    );

    // Picture placement (the content level), zoom in to crop, Escape.
    await act(async () => {
      await m.p().entry.tryEnterEditContext(m.hit(m.frame));
    });
    await settle();
    expect(top(m.p().stack)).toBe(IMAGE_CONTENT_CONTEXT);
    await m.setCamera(ZOOMED);
    await act(async () => {
      m.p().stack.leave("escape");
    });
    await settle();
    expect(m.p().stack.active).toBeNull();
    expect(m.p().camera.peekCamera()).toEqual(VIEW);
    expect(m.selectedIds()).toEqual([(m.frame as { id: string }).id]);

    // Edit image, look around, Return to layout without editing.
    await m.click('[data-frame-level="edit"]');
    expect(top(m.p().stack)).toBe(PIXELS);
    expect(m.image.calls).toEqual(["enter"]);
    // Inspect first: the image's tools are not armed; the prior tool is.
    expect(m.p().tool.toolState.base).toBe("paged.tool.rectangle");
    // Its own panel opened as a temporary tab in the paint group.
    expect(m.docks()["right.swatches"]?.tabs).toContain(PIXELS_PANEL);
    await m.setCamera(ZOOMED);
    expect(m.q("[data-edit-context-exit-hint]")?.textContent).toBe(
      "Nothing to apply",
    );
    await m.click("[data-edit-context-return]");
    expect(m.p().stack.active).toBeNull();
    // Clean: nothing to apply, so no apply ran (the commit is the
    // contract's leave-and-keep, a no-op for a clean draft).
    expect(m.image.calls).toEqual(["enter", "commit", "exit"]);

    // Everything is where it was.
    expect(m.selectedIds()).toEqual([(m.frame as { id: string }).id]);
    expect(m.p().camera.peekCamera()).toEqual(VIEW);
    expect(await m.links()).toEqual(links);
    expect(m.docks()).toEqual(docks);
    expect(m.p().tool.toolState.base).toBe("paged.tool.rectangle");
    expect(await m.client.elementGeometry([m.frame])).toEqual(geometry);
    expect(await m.undoLen()).toBe(undo);
  });
});

describe("DL-09.37 — Draw inspection: entering arms no anchor tool, and pinned groups stay", () => {
  test("enter Draw with Layers pinned: no point tool is armed, nothing is added, Layers and Stroke both show", async () => {
    const m = await mount();
    await m.pin("left.layers");
    expect(m.docks()["left.layers"]).toMatchObject({
      shows: "paged.layers",
      pinned: true,
    });
    const undo = await m.undoLen();
    let entered = false;
    await act(async () => {
      entered = await m.p().entry.enterContextByType(DRAW, m.path);
    });
    await settle();
    expect(entered).toBe(true);
    expect(top(m.p().stack)).toBe(DRAW);
    // Inspect first: the tool in hand is the selection tool, so the first
    // click selects the path; Add Anchor is one pick away, not armed.
    expect(m.p().tool.toolState.base).toBe("paged.tool.select");
    expect(m.p().tool.toolState.base).not.toBe(ADD_ANCHOR);
    expect(m.selectedIds()).toEqual([(m.path as { id: string }).id]);
    expect(await m.undoLen()).toBe(undo);
    // Layers stays pinned and shown; the context's Stroke shows too.
    const docks = m.docks();
    expect(docks["left.layers"]).toMatchObject({
      shows: "paged.layers",
      pinned: true,
    });
    expect(docks["right.swatches"]?.shows).toBe("paged.stroke");
    // An entry that asks for the anchor tool by name gets it.
    await act(async () => {
      m.p().stack.leave("escape");
    });
    await settle();
    await act(async () => {
      await m.p().entry.enterContextByType(DRAW, m.path, { tool: ADD_ANCHOR });
    });
    await settle();
    expect(m.p().tool.toolState.base).toBe(ADD_ANCHOR);
  });
});

describe("DL-09.47 — Image inspection: entering and panning change nothing, and the trail says what leaving does", () => {
  test("enter Image from the placement and pan: no image history, exit restores the frame and its crop", async () => {
    const m = await mount();
    await m.select([m.frame]);
    await m.setCamera(VIEW);
    const undo = await m.undoLen();
    const geometry = await m.client.elementGeometry([m.frame]);
    await act(async () => {
      await m.p().entry.tryEnterEditContext(m.hit(m.frame));
    });
    await settle();
    expect(top(m.p().stack)).toBe(IMAGE_CONTENT_CONTEXT);
    await m.click('[data-frame-level="edit"]');
    expect(top(m.p().stack)).toBe(PIXELS);
    // Pan: the view moves, the image's history stays empty.
    await m.setCamera({ ...VIEW, tx: -140, ty: -90 });
    const contribution = m.p().stack.activeContribution!;
    expect(contribution.historySteps?.()?.undo).toEqual([]);
    expect(m.p().stack.isActiveDirty()).toBe(false);
    expect(
      m
        .q("[data-edit-context-exit-hint]")
        ?.getAttribute("data-edit-context-exit-hint"),
    ).toBe("clean");
    // Leaving clean applies nothing and asks nothing.
    await act(async () => {
      m.p().stack.leave("escape");
    });
    await settle();
    expect(m.q('[role="alertdialog"]')).toBeNull();
    expect(m.image.calls).toEqual(["enter", "commit", "exit"]);
    expect(await m.client.elementGeometry([m.frame])).toEqual(geometry);
    expect(await m.undoLen()).toBe(undo);
  });

  test("a dirty draft's trail says leaving applies its adjustments", async () => {
    const m = await mount();
    await m.select([m.frame]);
    await m.click('[data-frame-level="edit"]');
    await act(async () => {
      m.image.work.push(
        { label: "Exposure", value: "+0.3 EV" },
        { label: "Crop", value: "3 × 4" },
      );
      m.image.notify();
    });
    await settle(2);
    const hint = m.q("[data-edit-context-exit-hint]");
    expect(hint?.getAttribute("data-edit-context-exit-hint")).toBe("applies");
    expect(hint?.textContent).toBe("Leaving applies 2 changes");
  });
});

describe("DL-R08 — A failed apply keeps the draft, the pinned groups and the way back", () => {
  test("with Layers and Stroke pinned, Draw then an image draft whose apply fails: the work stays, then Return to layout restores selection and zoom", async () => {
    const m = await mount();
    await m.pin("left.layers");
    await m.select([m.frame]);
    await act(async () => {
      m.p().tool.setBaseTool("paged.tool.select");
    });
    // Stroke: shown in its group and pinned.
    await act(async () => {
      fireEvent.click(m.q('[role="tab"][data-dl-id="paged.stroke"]')!);
    });
    await settle(3);
    await m.pin("right.swatches");
    await m.setCamera(VIEW);
    const docks = m.docks();
    expect(docks["left.layers"]?.pinned).toBe(true);
    expect(docks["right.swatches"]).toMatchObject({
      shows: "paged.stroke",
      pinned: true,
    });

    // Draw, then the image draft on the same frame, nested.
    await act(async () => {
      await m.p().entry.enterContextByType(DRAW, m.frame);
    });
    await settle();
    const image = m.p().registries.editContexts.get(PIXELS)!;
    await act(async () => {
      m.p().stack.enter(image, m.frame);
    });
    await settle();
    expect(m.p().stack.stack.map((f) => f.type)).toEqual([DRAW, PIXELS]);
    await m.setCamera(ZOOMED);
    m.image.work.push({ label: "Crop", value: "3 × 4" });
    m.image.applies = "The frame is on a locked layer.";

    // Return to layout: the apply fails, nothing leaves.
    await m.click("[data-edit-context-return]");
    expect(m.p().stack.stack.map((f) => f.type)).toEqual([DRAW, PIXELS]);
    expect(m.image.calls).toEqual(["enter", "apply"]);
    expect(m.p().stack.applying).toBeNull();
    // The work is recoverable: still pending, still dirty.
    expect(m.p().stack.isActiveDirty()).toBe(true);
    expect(m.p().stack.pendingWork(m.p().stack.active!)).toEqual([
      { label: "Crop", value: "3 × 4" },
    ]);
    // The reason is said.
    expect(document.body.textContent).toContain(
      "The frame is on a locked layer.",
    );
    // The pinned groups are still there: Layers shown and pinned, Stroke
    // in its group behind the context's own temporary tab.
    expect(m.docks()["left.layers"]).toMatchObject({
      shows: "paged.layers",
      pinned: true,
    });
    expect(m.docks()["right.swatches"]?.tabs).toContain("paged.stroke");

    // Once it can apply, Return to layout leaves both levels.
    m.image.applies = true;
    await m.click("[data-edit-context-return]");
    expect(m.p().stack.active).toBeNull();
    expect(m.image.calls).toEqual(["enter", "apply", "apply", "exit"]);
    expect(m.draw).toEqual(["enter", "exit"]);
    expect(m.selectedIds()).toEqual([(m.frame as { id: string }).id]);
    expect(m.p().camera.peekCamera()).toEqual(VIEW);
    expect(m.docks()).toEqual(docks);
  });
});

describe("DL-13.13 — Keep image changes?: the question lists the unfinished adjustments, and Keep editing keeps everything", () => {
  test("opening another file during a crop asks; Keep editing keeps the crop and zoom, replaces nothing and asks nothing more", async () => {
    const m = await mount();
    await m.select([m.frame]);
    await m.click('[data-frame-level="edit"]');
    await m.setCamera(ZOOMED);
    m.image.work.push(
      { label: "Exposure", value: "+0.3 EV" },
      { label: "Crop", value: "3 × 4" },
    );
    const docId = m.client.openDocument;
    const undo = await m.undoLen();

    let replaced: Promise<boolean> | null = null;
    await act(async () => {
      replaced = confirmReplace(m.scope, m.client, {
        action: "Opening Annual.idml",
      });
    });
    await settle();
    const dialog = m.q('[role="alertdialog"]')!;
    expect(dialog).not.toBeNull();
    expect(
      dialog.querySelector('[data-testid="context-exit-pending"] h3')
        ?.textContent,
    ).toBe("Unfinished adjustments");
    expect(
      [...dialog.querySelectorAll("[data-context-exit-work]")].map((li) =>
        [...li.querySelectorAll("span")].map((s) => s.textContent).join(" · "),
      ),
    ).toEqual(["Exposure · +0.3 EV", "Crop · 3 × 4"]);
    expect(
      dialog.querySelector('[data-testid="context-exit-discard"]')?.textContent,
    ).toBe("Discard 2 adjustments");
    expect(
      dialog.querySelector('[data-testid="context-exit-cancel"]')?.textContent,
    ).toBe("Keep editing");
    expect(
      dialog.querySelector('[data-testid="context-exit-commit"]')?.textContent,
    ).toBe("Apply to document");
    expect(
      dialog.querySelector('[data-testid="context-exit-copy"]')?.textContent,
    ).toBe("Save a copy…");

    // Keep editing.
    await act(async () => {
      fireEvent.click(
        dialog.querySelector('[data-testid="context-exit-cancel"]')!,
      );
    });
    await settle();
    expect(await replaced!).toBe(false);
    expect(m.q('[role="alertdialog"]')).toBeNull();
    // The crop (the draft) and the zoom survive; the context is open.
    expect(top(m.p().stack)).toBe(PIXELS);
    expect(m.image.work.map((w) => w.label)).toEqual(["Exposure", "Crop"]);
    expect(m.image.calls).toEqual(["enter"]);
    expect(m.p().camera.peekCamera()).toEqual(ZOOMED);
    // No document replaced, no step added.
    expect(m.client.openDocument).toBe(docId);
    expect(await m.undoLen()).toBe(undo);

    // Escape in the question is Keep editing too.
    await act(async () => {
      replaced = confirmReplace(m.scope, m.client, {
        action: "Opening Annual.idml",
      });
    });
    await settle();
    await act(async () => {
      fireEvent.keyDown(m.q('[role="alertdialog"]')!, { key: "Escape" });
    });
    await settle();
    expect(await replaced!).toBe(false);
    expect(top(m.p().stack)).toBe(PIXELS);
    expect(m.p().camera.peekCamera()).toEqual(ZOOMED);
  });
});

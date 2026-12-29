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

// Direct Layout R02: a loaded story survives navigation. With a story's
// out-port loaded, the user pages through the Pages panel and the
// filmstrip, presses a scrollbar, a control over the canvas and the host
// page around the editor: each press reaches what it landed on, untouched,
// nothing is inserted or linked, and the thread stays loaded with its hint
// showing, until a press on the canvas places it or Escape cancels it.
//
// The controller, the filmstrip, the hint, the camera, the document and
// the Escape arbiter are the shell's own; the engine is a fake that
// records every mutation. The Pages panel is the app's (NavigatorPanel),
// so a stand-in here moves the camera as its page buttons do, from a
// docked panel's scrolling list.

import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";
import { useEffect } from "react";

import {
  docToViewport,
  type Camera,
  type CanvasClient,
  type DocumentHandle,
  type Mutation,
  type PageId,
} from "@paged-media/client";

import { LoadedThreadHint } from "../../src/cockpit/canvas-frame/LoadedThreadHint";
import { ThreadingController } from "../../src/cockpit/canvas-frame/ThreadingController";
import { ThumbnailRail } from "../../src/cockpit/canvas-frame/ThumbnailRail";
import { setCockpitPageNavigator } from "../../src/cockpit/cockpit-navigation";
import { CameraProvider, useCamera } from "../../src/state/camera-context";
import { CanvasClientProvider } from "../../src/state/canvas-client-context";
import {
  DocumentProvider,
  useDocument,
} from "../../src/state/document-context";
import { EditorRoot } from "../../src/state/editor-root";
import {
  createEditorScope,
  EditorScopeProvider,
  useEditorScope,
} from "../../src/state/editor-scope";
import { SelectionProvider } from "../../src/state/selection-context";
import {
  ThreadingProvider,
  useThreading,
} from "../../src/state/threading-context";

const HANDLE = {
  docId: "doc",
  pageCount: 2,
  pageIds: ["p1", "p2"],
  pageSizesPt: [
    [612, 792],
    [612, 792],
  ],
} as unknown as DocumentHandle;

/** The second page's camera: the pages stack 24 pt apart. */
const PAGE_2: Camera = { scale: 1, tx: 0, ty: -816, rotation: 0 };

/** An engine that answers what the controller asks and records every
 *  mutation: a hit test finds no frame (or `hit`), an insert names the
 *  new frame, a frame's flow facts are `flow`. */
function fakeClient(
  opts: {
    hit?: { kind: string; id: string; storyId: string };
    flow?: { previous: string | null; characters: number };
  } = {},
) {
  const mutations: Mutation[] = [];
  const known: Record<string, unknown> = {
    subscribe: () => () => undefined,
    onFatal: () => () => undefined,
    setCamera: () => undefined,
    async send(msg: { kind: string }) {
      return msg.kind === "hitTest"
        ? {
            kind: "hitResult",
            payload: opts.hit
              ? {
                  element: { kind: opts.hit.kind, id: opts.hit.id },
                  storyId: opts.hit.storyId,
                }
              : { element: null, storyId: null },
          }
        : { kind: "ack" };
    },
    onGestureGeometry: () => () => {},
    explain: async () => ({ flow: opts.flow ?? null }),
    async mutate(mutation: Mutation) {
      mutations.push(mutation);
      return {
        kind: "mutationApplied",
        payload: { createdId: { id: `u${100 + mutations.length}` } },
      };
    },
    collection: async () => [],
    elementProperties: async () => null,
    elementGeometry: async () => [],
  };
  const client = new Proxy(known, {
    get(target, key) {
      if (typeof key === "symbol" || key === "then") return undefined;
      return key in target ? target[key] : async () => null;
    },
  }) as unknown as CanvasClient;
  return { client, mutations };
}

interface Probe {
  threading: ReturnType<typeof useThreading>;
  camera: Camera;
  setCamera: (camera: Camera) => void;
}
let probe: Probe | null = null;
const navigated: number[][] = [];

function Capture() {
  const threading = useThreading();
  const { camera, setCamera } = useCamera();
  useEffect(() => {
    probe = { threading, camera, setCamera };
  });
  return null;
}

/** What the app does at mount: the document's handle, and the filmstrip's
 *  page navigation moving the camera (mount.tsx). */
function Seed() {
  const scope = useEditorScope();
  const { setHandle } = useDocument();
  const { setCamera } = useCamera();
  useEffect(() => {
    setHandle(HANDLE);
    setCockpitPageNavigator(scope, (pageIndices) => {
      navigated.push(pageIndices);
      setCamera(pageIndices[0] === 1 ? PAGE_2 : { ...PAGE_2, ty: 0 });
    });
    return () => setCockpitPageNavigator(scope, null);
  }, [scope, setHandle, setCamera]);
  return null;
}

/** The Pages panel's stand-in: a docked panel whose scrolling list of
 *  pages moves the camera to the page pressed. */
function PagesPanel() {
  const { setCamera } = useCamera();
  return (
    <section data-panel-host="paged.pages" aria-label="Pages">
      <div data-pages-list="" style={{ overflowY: "auto", height: 120 }}>
        <button type="button" data-page="p2" onClick={() => setCamera(PAGE_2)}>
          2
        </button>
      </div>
    </section>
  );
}

let host: HTMLElement | null = null;

afterEach(() => {
  cleanup();
  host?.remove();
  host = null;
  probe = null;
  navigated.length = 0;
});

async function settle() {
  for (let i = 0; i < 6; i++)
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
}

async function mount(opts: Parameters<typeof fakeClient>[0] = {}) {
  const fake = fakeClient(opts);
  // The host page around an embedded editor: its own link.
  host = document.createElement("a");
  host.setAttribute("href", "#basket");
  host.textContent = "Basket";
  document.body.append(host);
  const view = render(
    <EditorScopeProvider scope={createEditorScope()}>
      <CanvasClientProvider client={fake.client}>
        <DocumentProvider>
          <CameraProvider>
            <SelectionProvider>
              <ThreadingProvider>
                <EditorRoot>
                  <Seed />
                  <Capture />
                  <PagesPanel />
                  <div data-paged-viewport="" style={{ position: "relative" }}>
                    <canvas data-paged-canvas="" />
                    {/* A control drawn over the canvas (the Proof badge's). */}
                    <button type="button" data-proof-leave="">
                      Leave Proof view
                    </button>
                    <LoadedThreadHint />
                  </div>
                  <ThumbnailRail />
                  <ThreadingController />
                </EditorRoot>
              </ThreadingProvider>
            </SelectionProvider>
          </CameraProvider>
        </DocumentProvider>
      </CanvasClientProvider>
    </EditorScopeProvider>,
  );
  await settle();
  const q = <E extends Element = HTMLElement>(selector: string) => {
    const el = view.container.querySelector<E>(selector);
    if (!el) throw new Error(`no ${selector}`);
    return el;
  };
  return { ...fake, q };
}

/** A press as a pointer makes it: down, up and, when it stays a click,
 *  the click. Returns whether the press reached `el` untouched. */
async function press(el: Element, x = 100, y = 100): Promise<boolean> {
  let reached = false;
  const seen = (e: Event) => {
    reached = !e.defaultPrevented;
  };
  el.addEventListener("pointerdown", seen);
  await act(async () => {
    const init = { bubbles: true, cancelable: true, clientX: x, clientY: y };
    el.dispatchEvent(new PointerEvent("pointerdown", { ...init, button: 0 }));
    el.dispatchEvent(new PointerEvent("pointerup", { ...init, button: 0 }));
    el.dispatchEvent(new MouseEvent("click", init));
  });
  el.removeEventListener("pointerdown", seen);
  await settle();
  return reached;
}

async function loadThread() {
  await act(async () => {
    probe!.threading.loadCursor({
      sourceFrameId: "u1",
      sourcePageId: "p1" as PageId,
    });
  });
}

const hint = () =>
  document.querySelector("[data-loaded-thread-hint]")?.textContent ?? null;

/** Every route the brief names that the editor has, pressed in turn. */
async function navigateEveryRoute(q: Awaited<ReturnType<typeof mount>>["q"]) {
  const routes: Record<string, Element> = {
    "the Pages panel's page": q("[data-page='p2']"),
    "the Pages panel's scrollbar": q("[data-pages-list]"),
    "a filmstrip page": q("[data-thumbnail-spread]:last-of-type"),
    "the filmstrip's scrollbar": q("[data-thumbnail-strip]"),
    "a control over the canvas": q("[data-proof-leave]"),
    "the host page": host!,
  };
  const untouched: string[] = [];
  for (const [name, el] of Object.entries(routes))
    if (await press(el)) untouched.push(name);
  return { routes: Object.keys(routes), untouched };
}

describe("DL-R02 — a loaded story survives navigation", () => {
  test("Pages, the filmstrip, a scrollbar and the host navigate; nothing is inserted and the thread waits for the canvas", async () => {
    const { q, mutations } = await mount();
    await loadThread();
    expect(hint()).toBe("Click a frame or draw one · Esc to cancel");

    const { routes, untouched } = await navigateEveryRoute(q);
    // Every press reached its target, and the navigation happened.
    expect(untouched).toEqual(routes);
    expect(navigated).toEqual([[1]]);
    expect(probe!.camera.ty).toBe(PAGE_2.ty);
    // Zero inserted frames and links; the thread and its hint stay.
    expect(mutations).toEqual([]);
    expect(probe!.threading.loaded?.sourceFrameId).toBe("u1");
    expect(hint()).toBe("Click a frame or draw one · Esc to cancel");

    // A press on the canvas is the valid placement: a frame on the page
    // the camera now shows, linked from the loaded story.
    expect(await press(q("[data-paged-canvas]"))).toBe(false);
    expect(mutations.map((m) => m.op)).toEqual([
      "insertTextFrame",
      "linkFrames",
    ]);
    expect(mutations[0]!.args).toMatchObject({ pageId: "p2" });
    expect(mutations[1]!.args).toEqual({ from: "u1", to: "u101" });
    expect(probe!.threading.loaded).toBeNull();
    expect(hint()).toBeNull();
  });

  test("Escape is the explicit cancel: the thread unloads and nothing is written", async () => {
    const { q, mutations } = await mount();
    await loadThread();
    await navigateEveryRoute(q);
    expect(probe!.threading.loaded).not.toBeNull();

    await act(async () => {
      q("[data-paged-canvas]").dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
    });
    await settle();
    expect(probe!.threading.loaded).toBeNull();
    expect(hint()).toBeNull();
    // Unloaded, a canvas press is the canvas's again: nothing is linked.
    await press(q("[data-paged-canvas]"));
    expect(mutations).toEqual([]);
  });
});

describe("a loaded thread in a turned view", () => {
  test("the frame lands where the press is", async () => {
    const { q, mutations } = await mount();
    const turned: Camera = {
      scale: 0.5,
      tx: 700,
      ty: 40,
      rotation: Math.PI / 2,
    };
    await act(async () => probe!.setCamera(turned));
    await loadThread();
    const [x, y] = docToViewport(turned, 200, 816 + 300);
    await press(q("[data-paged-canvas]"), x, y);
    expect(mutations[0]).toMatchObject({
      op: "insertTextFrame",
      args: { pageId: "p2", bounds: [300, 200, 500, 360] },
    });
  });
});

describe("DL-09.15 — a loaded thread: its destination, Escape, Pages", () => {
  test("Go to another page while loaded, point at a frame that cannot take the story and press Escape: nothing is written and the thread is as it was", async () => {
    const { q, mutations } = await mount({
      // A frame on page 2 that sets text of its own.
      hit: { kind: "textFrame", id: "u7", storyId: "Story/u6" },
      flow: { previous: null, characters: 40 },
    });
    await loadThread();
    // Pages stays: the page list moves the camera, the thread stays.
    expect(await press(q("[data-page='p2']"))).toBe(true);
    expect(probe!.camera.ty).toBe(PAGE_2.ty);
    expect(probe!.threading.loaded?.sourceFrameId).toBe("u1");
    expect(probe!.threading.destination).toBeNull();

    // Pointing at the frame says, before any press, that it cannot.
    await act(async () => {
      q("[data-paged-canvas]").dispatchEvent(
        new PointerEvent("pointermove", {
          bubbles: true,
          clientX: 120,
          clientY: 140,
          buttons: 0,
        }),
      );
      await new Promise((r) => setTimeout(r, 40));
    });
    await settle();
    expect(probe!.threading.destination).toEqual({
      frameId: "u7",
      pageId: "p2" as PageId,
      eligible: false,
      reason: "hasText",
    });

    // Escape: unloaded, the destination gone, nothing linked or inserted.
    await act(async () => {
      q("[data-paged-canvas]").dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
    });
    await settle();
    expect(probe!.threading.loaded).toBeNull();
    expect(probe!.threading.destination).toBeNull();
    expect(mutations).toEqual([]);
  });

  test("the frame the story comes from, and one that already continues a story, cannot take it; an empty frame can", async () => {
    for (const [flow, id, want] of [
      [{ previous: null, characters: 0 }, "u1", "source"],
      [{ previous: "u3", characters: 0 }, "u7", "inThread"],
      [{ previous: null, characters: 0 }, "u7", null],
    ] as const) {
      const { q } = await mount({
        hit: { kind: "textFrame", id, storyId: "Story/u6" },
        flow,
      });
      await loadThread();
      await act(async () => {
        q("[data-paged-canvas]").dispatchEvent(
          new PointerEvent("pointermove", {
            bubbles: true,
            clientX: 120,
            clientY: 140,
            buttons: 0,
          }),
        );
        await new Promise((r) => setTimeout(r, 40));
      });
      await settle();
      expect(probe!.threading.destination?.reason ?? null).toBe(want);
      expect(probe!.threading.destination?.eligible).toBe(want === null);
      cleanup();
      host?.remove();
      host = null;
    }
  });
});

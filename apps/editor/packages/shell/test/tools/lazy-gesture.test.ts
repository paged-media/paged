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

// A tool whose handler code loads on demand (lazy-gesture.ts, Direct Layout
// BUD-2), through the gesture spine as the canvas drives it: arming never
// waits, a press made before the code is there lands once it is, in order,
// and the hint strip hears the handler's modifiers when it takes over.

import { describe, expect, test } from "bun:test";

import { GestureSpine } from "../../src/tools/gesture-spine";
import type {
  CanvasPointerEvent,
  GestureHandler,
} from "../../src/tools/gesture-handler";
import {
  isLazyGesture,
  lazyGesture,
  preloadToolGesture,
  preloadToolGestures,
  type GestureFactory,
} from "../../src/tools/lazy-gesture";
import type { PagedEditor } from "../../src/state/paged-editor";

const PEN = "paged.tool.pen";
const OTHER = "paged.tool.rectangle";

/** A handler that writes down what it hears. */
function recorder(heard: string[]): GestureHandler {
  return {
    onActivate: (_paged, why) =>
      void heard.push(why === "document" ? "activate document" : "activate"),
    onDeactivate: (reason) => void heard.push(`deactivate ${reason}`),
    onPointerDown: (e) => void heard.push(`down ${e.docPoint[0]}`),
    onPointerMove: (e) => void heard.push(`move ${e.docPoint[0]}`),
    onPointerUp: (e) => void heard.push(`up ${e.docPoint[0]}`),
    onKey: (e) => void heard.push(`key ${e.key}`),
    busy: () => true,
    modifierHints: [{ keys: ["alt"], label: "From the centre" }],
  };
}

/** A loader the test releases by hand, counting its calls. */
function deferredLoader(make: GestureFactory) {
  let release!: () => void;
  let fail!: (e: Error) => void;
  let calls = 0;
  const load = () => {
    calls++;
    return new Promise<GestureFactory>((resolve, reject) => {
      release = () => resolve(make);
      fail = reject;
    });
  };
  return {
    load,
    release: () => release(),
    fail: (e: Error) => fail(e),
    calls: () => calls,
  };
}

function editorWith(tools: Record<string, { gesture?: GestureFactory }>) {
  return {
    registries: { tools: { get: (id: string) => tools[id] } },
  } as unknown as PagedEditor;
}

const at = (x: number): CanvasPointerEvent => ({
  pageId: "p1",
  pagePoint: [x, 0],
  docPoint: [x, 0],
  modifiers: { shift: false, alt: false, cmd: false, ctrl: false },
  maxDelta: 0,
  button: 0,
  target: null,
  pressure: 0.5,
  tiltX: 0,
  tiltY: 0,
  pointerType: "mouse",
});

const key = (k: string) => ({ key: k }) as KeyboardEvent;
const tick = () => new Promise((r) => setTimeout(r, 0));

describe("the tool in hand, when another document comes on screen", () => {
  test("starts over and is told it was not picked, also while its code loads", async () => {
    const heard: string[] = [];
    const loader = deferredLoader(() => recorder(heard));
    const pen = { gesture: lazyGesture(loader.load) };
    const spine = new GestureSpine();
    spine.setEffectiveTool(PEN, editorWith({ [PEN]: pen }), "switch");
    loader.release();
    await tick();
    expect(heard).toEqual(["activate"]);
    spine.renew();
    expect(heard).toEqual([
      "activate",
      "deactivate switch",
      "activate document",
    ]);
    expect(spine.activeId).toBe(PEN);
  });
});

describe("a tool whose handler loads on demand", () => {
  test("a press right after arming lands, in order, once the code is there", async () => {
    const heard: string[] = [];
    const loader = deferredLoader(() => recorder(heard));
    const pen = { gesture: lazyGesture(loader.load) };
    const paged = editorWith({ [PEN]: pen });
    const spine = new GestureSpine();

    // Arm, then press, drag and release before the code has come.
    spine.setEffectiveTool(PEN, paged, "switch");
    expect(spine.hasActive()).toBe(true);
    spine.pointerDown(at(10));
    spine.pointerMove(at(20));
    spine.pointerUp(at(30));
    expect(heard).toEqual([]);
    // Escape belongs to the press it holds.
    expect(spine.busy()).toBe(true);

    loader.release();
    await tick();
    expect(heard).toEqual(["activate", "down 10", "move 20", "up 30"]);

    // From now on the real handler hears every event as it comes.
    spine.pointerDown(at(40));
    expect(heard.at(-1)).toBe("down 40");
    expect(loader.calls()).toBe(1);
  });

  test("once loaded, arming mounts the real handler at once", async () => {
    const heard: string[] = [];
    const loader = deferredLoader(() => recorder(heard));
    const gesture = lazyGesture(loader.load);
    const ready = preloadToolGesture({ gesture });
    loader.release();
    await ready;
    const spine = new GestureSpine();
    spine.setEffectiveTool(PEN, editorWith({ [PEN]: { gesture } }), "switch");
    spine.pointerDown(at(5));
    expect(heard).toEqual(["activate", "down 5"]);
    expect(spine.modifierHints()?.[0]?.label).toBe("From the centre");
  });

  test("the hint strip hears the handler's modifiers when the code comes", async () => {
    const loader = deferredLoader(() => recorder([]));
    const spine = new GestureSpine();
    let changes = 0;
    spine.subscribe(() => void changes++);
    spine.setEffectiveTool(
      PEN,
      editorWith({ [PEN]: { gesture: lazyGesture(loader.load) } }),
      "switch",
    );
    expect(spine.modifierHints()).toBeNull();
    const before = changes;
    loader.release();
    await tick();
    expect(changes).toBe(before + 1);
    expect(spine.modifierHints()?.[0]?.label).toBe("From the centre");
  });

  test("a switch away before the code comes, with nothing pressed, makes no handler", async () => {
    let made = 0;
    const loader = deferredLoader(() => {
      made++;
      return recorder([]);
    });
    const paged = editorWith({
      [PEN]: { gesture: lazyGesture(loader.load) },
      [OTHER]: {},
    });
    const spine = new GestureSpine();
    spine.setEffectiveTool(PEN, paged, "switch");
    spine.pointerMove(at(1)); // a hover is not a press
    spine.setEffectiveTool(OTHER, paged, "switch");
    loader.release();
    await tick();
    expect(made).toBe(0);
  });

  test("a press, then a switch away before the code comes: the handler hears both", async () => {
    const heard: string[] = [];
    const loader = deferredLoader(() => recorder(heard));
    const paged = editorWith({
      [PEN]: { gesture: lazyGesture(loader.load) },
      [OTHER]: {},
    });
    const spine = new GestureSpine();
    spine.setEffectiveTool(PEN, paged, "switch");
    spine.pointerDown(at(1));
    spine.pointerUp(at(1));
    spine.key(key("Enter"));
    spine.setEffectiveTool(OTHER, paged, "switch");
    loader.release();
    await tick();
    expect(heard).toEqual([
      "activate",
      "down 1",
      "up 1",
      "key Enter",
      "deactivate switch",
    ]);
  });

  test("a load that fails leaves the tool inert, and the next arming tries again", async () => {
    const heard: string[] = [];
    const loader = deferredLoader(() => recorder(heard));
    const gesture = lazyGesture(loader.load);
    const paged = editorWith({ [PEN]: { gesture }, [OTHER]: {} });
    const spine = new GestureSpine();
    const error = console.error;
    console.error = () => {};
    try {
      spine.setEffectiveTool(PEN, paged, "switch");
      spine.pointerDown(at(1));
      loader.fail(new Error("offline"));
      await tick();
      expect(heard).toEqual([]);
      expect(spine.busy()).toBe(false);
    } finally {
      console.error = error;
    }
    spine.setEffectiveTool(OTHER, paged, "switch");
    spine.setEffectiveTool(PEN, paged, "switch");
    expect(loader.calls()).toBe(2);
    loader.release();
    await tick();
    expect(heard).toEqual(["activate"]);
  });

  test("preloading names only the factories that load on demand", async () => {
    const loader = deferredLoader(() => recorder([]));
    const lazy = lazyGesture(loader.load);
    const eager: GestureFactory = () => recorder([]);
    expect(isLazyGesture(lazy)).toBe(true);
    expect(isLazyGesture(eager)).toBe(false);
    expect(isLazyGesture(undefined)).toBe(false);
    const all = preloadToolGestures([
      { gesture: lazy },
      { gesture: eager },
      {},
    ]);
    loader.release();
    await all;
    expect(loader.calls()).toBe(1);
  });
});

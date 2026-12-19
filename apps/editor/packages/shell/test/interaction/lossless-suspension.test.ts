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

// D-09 of editor ADR 1201 at the unit layer: a handler declares a lossless
// suspension (`suspendsLosslessly`), the session it drives says so
// (`suspendable`), and the gesture spine routes a suspended press: no move
// reaches the suspended handler, its release and its cancel do, and the
// same handler is in hand again when the override is let go. The mounted
// canvas proves the whole of it with the Pencil
// (apps/canvas/test/tools/temporary-pan.dom.test.tsx).

import { describe, expect, test } from "bun:test";

import { createInteractionCoordinator } from "../../src/interaction/coordinator";
import { GestureSpine } from "../../src/tools/gesture-spine";
import type {
  CanvasPointerEvent,
  GestureHandler,
} from "../../src/tools/gesture-handler";
import type { PagedEditor } from "../../src/state/paged-editor";

const PENCIL = "paged.tool.pencil";
const HAND = "paged.tool.hand";
const OTHER = "paged.tool.rectangle";

/** A handler that writes down what it hears. */
function recorder(lossless: boolean) {
  const heard: string[] = [];
  let activations = 0;
  const handler: GestureHandler = {
    onActivate: () => void activations++,
    onDeactivate: (reason) => void heard.push(`deactivate ${reason}`),
    onPointerDown: () => void heard.push("down"),
    onPointerMove: () => void heard.push("move"),
    onPointerUp: () => void heard.push("up"),
    onKey: (e) => void heard.push(`key ${e.key}`),
    ...(lossless ? { suspendsLosslessly: () => true } : {}),
  };
  return { handler, heard, activations: () => activations };
}

/** An editor whose registry gives `pencil` for the Pencil, a fresh
 *  recorder for any other tool with a handler, and none for the Hand. */
function editorWith(pencil: GestureHandler): PagedEditor {
  return {
    registries: {
      tools: {
        get: (id: string) =>
          id === PENCIL
            ? { gesture: () => pencil }
            : id === OTHER
              ? { gesture: () => recorder(false).handler }
              : { id },
      },
    },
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

// The key the spine hands on (no DOM needed at this layer).
const escape = () => ({ key: "Escape" }) as KeyboardEvent;

describe("D-09 — a lossless suspension", () => {
  test("the session of a declaring handler's drag is suspendable; others are not", () => {
    const c = createInteractionCoordinator();
    const s = c.begin({
      owner: "canvas-draw",
      kind: "tool",
      mutating: true,
      suspendable: true,
    });
    expect(s?.suspendable).toBe(true);
    c.end(s!, "commit");
    expect(
      c.begin({ owner: "canvas-draw", kind: "tool", mutating: true })
        ?.suspendable,
    ).toBe(false);
  });

  test("the spine asks the handler in hand", () => {
    const pencil = recorder(true);
    const spine = new GestureSpine();
    const paged = editorWith(pencil.handler);
    spine.setEffectiveTool(PENCIL, paged, "switch");
    expect(spine.suspendsLosslessly()).toBe(true);
    spine.setEffectiveTool(OTHER, paged, "switch");
    expect(spine.suspendsLosslessly()).toBe(false);
  });

  test("suspended mid-press, the handler hears no move; resumed, it is the same handler and goes on; the release reaches it", () => {
    const pencil = recorder(true);
    const spine = new GestureSpine();
    const paged = editorWith(pencil.handler);
    spine.setEffectiveTool(PENCIL, paged, "switch");
    spine.pointerDown(at(0));
    spine.pointerMove(at(1));
    spine.setEffectiveTool(HAND, paged, "suspend");
    spine.pointerMove(at(2));
    spine.setEffectiveTool(PENCIL, paged, "suspend");
    spine.pointerMove(at(3));
    spine.pointerUp(at(3));
    expect(pencil.heard).toEqual([
      "down",
      "move",
      "deactivate suspend",
      "move",
      "up",
    ]);
    expect(pencil.activations()).toBe(1);
  });

  test("let go while suspended: the release and a cancel go to the handler that took the press", () => {
    const pencil = recorder(true);
    const spine = new GestureSpine();
    const paged = editorWith(pencil.handler);
    spine.setEffectiveTool(PENCIL, paged, "switch");
    spine.pointerDown(at(0));
    spine.setEffectiveTool(HAND, paged, "suspend");
    spine.pointerUp(at(0));
    spine.pointerDown(at(0));
    expect(pencil.heard).toEqual(["down", "deactivate suspend", "up"]);
    // A second press under the Hand has no handler; a cancel of a Pencil
    // press while suspended reaches the Pencil.
    spine.setEffectiveTool(PENCIL, paged, "suspend");
    spine.pointerDown(at(0));
    spine.setEffectiveTool(HAND, paged, "suspend");
    spine.cancelPress(escape());
    expect(pencil.heard.slice(3)).toEqual([
      "down",
      "deactivate suspend",
      "key Escape",
    ]);
  });

  test("a permanent switch drops the suspended handler: its press's release reaches no one", () => {
    const pencil = recorder(true);
    const spine = new GestureSpine();
    const paged = editorWith(pencil.handler);
    spine.setEffectiveTool(PENCIL, paged, "switch");
    spine.pointerDown(at(0));
    spine.setEffectiveTool(HAND, paged, "suspend");
    spine.setEffectiveTool(OTHER, paged, "switch");
    spine.pointerUp(at(0));
    expect(pencil.heard).toEqual([
      "down",
      "deactivate suspend",
      "deactivate switch",
    ]);
  });
});

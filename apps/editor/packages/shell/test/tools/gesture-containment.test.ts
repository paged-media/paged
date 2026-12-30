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

// A tool whose code throws (editor ADR 208, amendment of 2026-12-30),
// through the gesture spine as the canvas drives it: the throw is the end
// of that tool, never of the editor. The tool in hand is dropped, it may
// clean up once, whoever listens hears it named with its error, and the
// tools beside it work on.

import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";

import { GestureSpine, type ToolFailure } from "../../src/tools/gesture-spine";
import type {
  CanvasPointerEvent,
  GestureHandler,
} from "../../src/tools/gesture-handler";
import { lazyGesture } from "../../src/tools/lazy-gesture";
import type { PagedEditor } from "../../src/state/paged-editor";

const BAD = "com.example.lasso.tool.lasso";
const GOOD = "paged.tool.rectangle";
const HAND = "paged.tool.hand";
const boom = new TypeError("no outline");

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

type Member = Exclude<
  keyof GestureHandler,
  "modifierHints" | "renderOverlay" | "hints"
>;

/** A handler that writes down what it hears and throws in `fails`. */
function handler(heard: string[], fails?: Member): GestureHandler {
  const hear =
    (name: Member, answer?: unknown) =>
    (...args: unknown[]) => {
      heard.push(name === "onDeactivate" ? `${name} ${String(args[0])}` : name);
      if (name === fails) throw boom;
      return answer as never;
    };
  return {
    onActivate: hear("onActivate"),
    onDeactivate: hear("onDeactivate"),
    onPointerDown: hear("onPointerDown"),
    onPointerMove: hear("onPointerMove"),
    onPointerUp: hear("onPointerUp"),
    onKey: hear("onKey"),
    cursorAt: hear("cursorAt"),
    pressCursor: hear("pressCursor"),
    busy: hear("busy", false),
    suspendsLosslessly: hear("suspendsLosslessly", true),
  };
}

function mount(bad: () => GestureHandler) {
  const heard: string[] = [];
  const failures: ToolFailure[] = [];
  const paged = {
    registries: {
      tools: {
        get: (id: string) =>
          id === BAD
            ? { id, gesture: bad }
            : id === GOOD
              ? { id, gesture: () => handler(heard) }
              : { id },
      },
    },
  } as unknown as PagedEditor;
  const spine = new GestureSpine();
  spine.onFailure((failure) => void failures.push(failure));
  const pick = (id: string, reason: "switch" | "suspend" = "switch") =>
    spine.setEffectiveTool(id, paged, reason);
  return { spine, pick, heard, failures };
}

describe("a tool that throws is dropped, and named once", () => {
  const cases: [string, Member, (spine: GestureSpine) => void][] = [
    ["onActivate", "onActivate", () => {}],
    ["onPointerDown", "onPointerDown", (s) => s.pointerDown(at(1))],
    ["onPointerMove", "onPointerMove", (s) => s.pointerMove(at(1))],
    [
      "onPointerUp",
      "onPointerUp",
      (s) => {
        s.pointerDown(at(1));
        s.pointerUp(at(2));
      },
    ],
    ["onKey", "onKey", (s) => s.key(key("Enter"))],
    [
      "onKey (the cancel of a press)",
      "onKey",
      (s) => {
        s.pointerDown(at(1));
        s.cancelPress(key("Escape"));
      },
    ],
    ["cursorAt", "cursorAt", (s) => void s.cursorAt(at(1))],
    ["pressCursor", "pressCursor", (s) => void s.pressCursor(at(1))],
    ["busy", "busy", (s) => void s.busy()],
    [
      "suspendsLosslessly",
      "suspendsLosslessly",
      (s) => void s.suspendsLosslessly(),
    ],
    [
      "onDeactivate",
      "onDeactivate",
      (s) => s.renew(), // another document comes on screen
    ],
  ];
  test.each(cases)("%s", (_name, fails, drive) => {
    const heard: string[] = [];
    // Broken in one place, and for good: it throws each time it is made.
    const { spine, pick, failures } = mount(() => handler(heard, fails));
    pick(BAD);
    drive(spine);
    expect(failures).toEqual([{ id: BAD, error: boom }]);
    expect(spine.activeId).toBeNull();
    // Nothing more reaches it, and nothing throws.
    const said = heard.length;
    spine.pointerDown(at(3));
    spine.pointerUp(at(3));
    spine.key(key("a"));
    expect(heard).toHaveLength(said);
  });

  test("gesture()", () => {
    const { spine, pick, failures } = mount(() => {
      throw boom;
    });
    pick(BAD);
    expect(failures).toEqual([{ id: BAD, error: boom }]);
    expect(spine.activeId).toBeNull();
  });

  test("the code of a tool that loads on demand", async () => {
    const { spine, pick, failures } = mount(
      lazyGesture(async () => () => {
        throw boom;
      }),
    );
    pick(BAD);
    await new Promise((r) => setTimeout(r, 0));
    expect(failures).toEqual([{ id: BAD, error: boom }]);
    expect(spine.activeId).toBeNull();
  });
});

describe("what stands around the tool that threw", () => {
  test("it may clean up, once, and a throw there is not a second failure", () => {
    const heard: string[] = [];
    const bad = handler(heard, "onPointerMove");
    const clean = bad.onDeactivate;
    bad.onDeactivate = (reason) => {
      clean(reason);
      throw new Error("still broken");
    };
    const { spine, pick, failures } = mount(() => bad);
    pick(BAD);
    spine.pointerMove(at(1));
    expect(heard).toEqual([
      "onActivate",
      "onPointerMove",
      "onDeactivate switch",
    ]);
    expect(failures).toHaveLength(1);
  });

  test("the tool picked next is in hand, though the one before it threw on leaving", () => {
    const { spine, pick, heard, failures } = mount(() =>
      handler([], "onDeactivate"),
    );
    pick(BAD);
    pick(GOOD);
    expect(failures.map((f) => f.id)).toEqual([BAD]);
    expect(spine.activeId).toBe(GOOD);
    spine.pointerDown(at(1));
    expect(heard).toEqual(["onActivate", "onPointerDown"]);
  });

  test("the release of its press does not reach the tool that took its place", () => {
    const { spine, pick, heard } = mount(() => handler([], "onPointerDown"));
    pick(BAD);
    spine.pointerDown(at(1));
    pick(GOOD);
    spine.pointerUp(at(1));
    expect(heard).toEqual(["onActivate"]);
  });

  test("one held by a spring-load goes too, and the Hand stays", () => {
    const { spine, pick, failures } = mount(() => handler([], "onDeactivate"));
    pick(BAD);
    pick(HAND, "suspend");
    expect(failures.map((f) => f.id)).toEqual([BAD]);
    expect(spine.suspendedIds).toEqual([]);
  });

  test("whoever draws the tool in hand hears that it is gone", () => {
    const { spine, pick } = mount(() => handler([], "onKey"));
    pick(BAD);
    let changes = 0;
    spine.subscribe(() => void changes++);
    spine.key(key("a"));
    expect(changes).toBe(1);
  });
});

describe("with nobody listening", () => {
  let error: ReturnType<typeof spyOn>;
  beforeEach(() => {
    error = spyOn(console, "error").mockImplementation(() => undefined);
  });
  afterEach(() => error.mockRestore());

  test("the failure is on the console, by the tool's id (the spine is taken down)", () => {
    const paged = {
      registries: {
        tools: { get: () => ({ gesture: () => handler([], "onDeactivate") }) },
      },
    } as unknown as PagedEditor;
    const spine = new GestureSpine();
    spine.onFailure(() => {})();
    spine.setEffectiveTool(BAD, paged, "switch");
    spine.clear();
    expect(error).toHaveBeenCalledTimes(1);
    expect(String(error.mock.calls[0]![0])).toContain(BAD);
    expect(error.mock.calls[0]).toContain(boom);
  });
});

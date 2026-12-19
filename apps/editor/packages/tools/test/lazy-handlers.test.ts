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

// Direct Layout BUD-2 — the built-in tools register as data and load their
// gesture handlers when first armed (`lazyGesture`). Every tool with a
// handler is lazy, each loader yields a working handler, the options and
// the shortcut are there without it, and a drag made right after arming
// the Rectangle, before its code has come, commits the same one frame a
// drag with the handler in hand does.

import { describe, expect, test } from "bun:test";

import {
  isLazyGesture,
  lazyGesture,
  preloadToolGestures,
  type GestureFactory,
} from "@paged-media/shell";
import { expectOneCommit, settle } from "@paged-media/test-kit";

import { BUILT_IN_TOOLS } from "../src/built-in-tools";
import { harness, leaves, ops } from "./support";

const WITH_HANDLER = BUILT_IN_TOOLS.filter((t) => t.gesture);

describe("the built-in tools' handlers load on demand", () => {
  test("every tool with a handler registers a lazy one, with its options and shortcut as data", () => {
    expect(WITH_HANDLER.length).toBeGreaterThan(20);
    for (const tool of WITH_HANDLER)
      expect([tool.id, isLazyGesture(tool.gesture)]).toEqual([tool.id, true]);
    // The data the rail and the bar show without the handler.
    const pencil = BUILT_IN_TOOLS.find((t) => t.id === "paged.tool.pencil")!;
    expect(pencil.shortcut).toBe("n");
    expect(pencil.options?.fields.map((f) => f.key)).toEqual([
      "fidelity",
      "smoothing",
      "closeDistance",
    ]);
  });

  test("each loader yields a handler", async () => {
    await preloadToolGestures(WITH_HANDLER);
    for (const tool of WITH_HANDLER) {
      // Loaded: the factory returns the real handler at once.
      const handler = tool.gesture!();
      expect(typeof handler.onPointerDown).toBe("function");
      expect(typeof handler.onActivate).toBe("function");
    }
  });

  test("a drag right after arming the Rectangle lands once its code is there @level:gesture", async () => {
    const { fake, g } = harness();
    // A loader like the Rectangle's in built-in-tools.ts, held until the
    // drag is over, so the press is certain to come before the code.
    let open!: () => void;
    const gate = new Promise<void>((resolve) => (open = resolve));
    const rectangle: GestureFactory = lazyGesture(async () => {
      await gate;
      const m = await import("../src/handlers/rectangle-tool");
      return () => m.createRectangleHandler();
    });
    const mark = fake.mark();
    await g
      .tool(rectangle)
      .drag({ from: [72, 72], to: [216, 144] })
      .settle();
    // Nothing yet: the handler's code has not come.
    expect(fake.mutations()).toEqual([]);

    open();
    for (let i = 0; i < 20 && fake.mutations().length === 0; i++)
      await settle();
    // The same one batch a drag with the handler in hand commits.
    expectOneCommit(fake, mark);
    expect(ops(fake)[0]).toBe("insertFrame");
    expect(leaves(fake)[0]).toEqual({
      op: "insertFrame",
      args: { pageId: "page-1", bounds: [72, 72, 144, 216] },
    });
  });
});

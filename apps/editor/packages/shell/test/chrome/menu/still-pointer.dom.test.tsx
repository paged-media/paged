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

// A menu a reveal opens under a pointer that has not moved takes no hover
// from it until it moves (chrome/menu/still-pointer.ts).

import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, test } from "bun:test";

import {
  useStillPointer,
  type StillPointer,
} from "../../../src/chrome/menu/still-pointer";

afterEach(cleanup);

const move = (target: Element, x: number, y: number) => {
  const e = new PointerEvent("pointermove", {
    bubbles: true,
    cancelable: true,
    clientX: x,
    clientY: y,
  });
  target.dispatchEvent(e);
  return e.defaultPrevented;
};

const boundary = (
  type: "pointerover" | "pointerout",
  target: Element,
  x: number,
  y: number,
  related: Element | null,
) => {
  const e = new PointerEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: x,
    clientY: y,
    relatedTarget: related,
  });
  target.dispatchEvent(e);
  return e.defaultPrevented;
};

test("held, the pointer moving, entering or leaving at the same place over a menu is no hover; once it moves, hovers count again", () => {
  let still: StillPointer | null = null;
  function Probe() {
    still = useStillPointer();
    return (
      <div>
        <div role="menu" data-testid="menu" />
        <div data-testid="elsewhere" />
      </div>
    );
  }
  const view = render(<Probe />);
  const menu = view.getByTestId("menu");
  const elsewhere = view.getByTestId("elsewhere");
  // The click on Show in menu, then the reveal holds.
  window.dispatchEvent(
    new PointerEvent("pointerdown", { clientX: 40, clientY: 20 }),
  );
  still!.hold();
  expect(move(menu, 40, 20)).toBe(true);
  // The pointer "enters" the menu drawn under it, and "leaves" what was
  // there: neither is a hover.
  expect(boundary("pointerover", menu, 40, 20, elsewhere)).toBe(true);
  expect(boundary("pointerout", elsewhere, 40, 20, menu)).toBe(true);
  // Not over a menu: left alone.
  expect(move(elsewhere, 40, 20)).toBe(false);
  expect(boundary("pointerover", elsewhere, 40, 20, null)).toBe(false);
  // The pointer moves: hovers count again, at the old place too.
  expect(move(menu, 41, 20)).toBe(false);
  expect(move(menu, 40, 20)).toBe(false);
});

test("not held, no pointer move is touched", () => {
  function Probe() {
    useStillPointer();
    return <div role="menu" data-testid="menu" />;
  }
  const view = render(<Probe />);
  window.dispatchEvent(
    new PointerEvent("pointerdown", { clientX: 40, clientY: 20 }),
  );
  expect(move(view.getByTestId("menu"), 40, 20)).toBe(false);
});

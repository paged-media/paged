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

// Which keys the canvas leaves to the focused control (focus/key-ownership.ts;
// editor ADR 1262): an undo with a dropdown, a checkbox or a slider focused is
// the document's, and a field that holds text keeps its own.

import { describe, expect, test } from "bun:test";

import { canvasKeyYields, holdsTypedText } from "../../src/focus/key-ownership";

const control = (tagName: string, type?: string, surface?: string) =>
  ({
    tagName,
    type,
    isContentEditable: false,
    getAttribute: (name: string) =>
      name === "data-canvas-surface" ? (surface ?? null) : null,
    hasAttribute: () => false,
    closest: () => null,
  }) as unknown as HTMLElement;

const press = (key: string, target: HTMLElement, mods: object = {}) =>
  canvasKeyYields({ key, target, ...mods });

describe("an undo typed in a focused control", () => {
  const cmd = { metaKey: true };
  test("reaches the document from a dropdown, a checkbox and a slider", () => {
    for (const el of [
      control("SELECT"),
      control("INPUT", "checkbox"),
      control("INPUT", "range"),
    ]) {
      expect(holdsTypedText(el)).toBe(false);
      expect(press("z", el, cmd)).toBe(false);
      expect(press("Z", el, { ...cmd, shiftKey: true })).toBe(false);
      expect(press("y", el, { ctrlKey: true })).toBe(false);
      // Its other keys stay its own.
      expect(press("ArrowDown", el)).toBe(true);
      expect(press("Backspace", el)).toBe(true);
      expect(press("a", el, cmd)).toBe(true);
    }
  });

  test("stays the field's where text is typed", () => {
    for (const el of [
      control("INPUT", "text"),
      control("INPUT", "number"),
      control("TEXTAREA"),
    ]) {
      expect(holdsTypedText(el)).toBe(true);
      expect(press("z", el, cmd)).toBe(true);
    }
    // The canvas's own text input is the story, not a field.
    expect(press("z", control("TEXTAREA", undefined, "text"), cmd)).toBe(false);
  });
});

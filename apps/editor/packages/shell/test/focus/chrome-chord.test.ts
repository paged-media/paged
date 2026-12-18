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

// The panel-hide chord (focus/chrome-chord.ts; ADR 1201 D-03, amendment of
// 2026-12-17): one written form for a chord, the chord a key press makes,
// and the check that refuses a chord that would type, that the host or the
// browser keeps, or that another command uses. The host-reserved default
// itself is "the default alone".

import { describe, expect, test } from "bun:test";

import {
  checkChromeChord,
  chordBindings,
  chordOfEvent,
  normalizeChord,
} from "../../src/focus/chrome-chord";

const press = (
  key: string,
  mods: Partial<Record<"metaKey" | "ctrlKey" | "altKey" | "shiftKey", boolean>>,
) => ({
  key,
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  ...mods,
});

describe("the panel-hide chord", () => {
  test("one written form: Primary (cmd, ctrl or meta), alt, shift, the key", () => {
    expect(normalizeChord("Shift+Ctrl+H")).toBe("cmd+shift+h");
    expect(normalizeChord("meta+alt+f")).toBe("cmd+alt+f");
    expect(normalizeChord("f9")).toBe("f9");
    expect(normalizeChord("cmd+")).toBeNull();
    expect(normalizeChord("cmd+shift")).toBeNull();
    expect(normalizeChord("hyper+h")).toBeNull();
    expect(normalizeChord("")).toBeNull();
  });

  test("a key press makes a chord; a modifier alone makes none", () => {
    expect(chordOfEvent(press("H", { ctrlKey: true, shiftKey: true }))).toBe(
      "cmd+shift+h",
    );
    expect(chordOfEvent(press("j", { metaKey: true }))).toBe("cmd+j");
    expect(chordOfEvent(press("Shift", { shiftKey: true }))).toBeNull();
    expect(chordOfEvent(press("Meta", { metaKey: true }))).toBeNull();
  });

  test("the check refuses what would type, what the host or the browser keeps, and what is taken", () => {
    const bindings = [
      { key: "cmd+k", command: "paged.palette.open" },
      { key: "ctrl+k", command: "paged.palette.open" },
      { key: "cmd+\\", command: "paged.view.toggleChrome" },
    ];
    expect(checkChromeChord("h", bindings)).toEqual({
      ok: false,
      reason: "unmodified",
    });
    expect(checkChromeChord("shift+h", bindings)).toEqual({
      ok: false,
      reason: "unmodified",
    });
    expect(checkChromeChord("cmd+s", bindings)).toEqual({
      ok: false,
      reason: "reserved",
    });
    expect(checkChromeChord("ctrl+shift+p", bindings)).toEqual({
      ok: false,
      reason: "reserved",
    });
    expect(checkChromeChord("cmd+w", bindings)).toEqual({
      ok: false,
      reason: "browser",
    });
    expect(checkChromeChord("ctrl+k", bindings)).toEqual({
      ok: false,
      reason: "taken",
      by: "paged.palette.open",
    });
    expect(checkChromeChord("cmd+", bindings)).toEqual({
      ok: false,
      reason: "malformed",
    });
    // Accepted: Primary or Alt with a key, or a function key alone.
    expect(checkChromeChord("Ctrl+Shift+H", bindings)).toEqual({
      ok: true,
      key: "cmd+shift+h",
    });
    expect(checkChromeChord("alt+h", bindings)).toEqual({
      ok: true,
      key: "alt+h",
    });
    expect(checkChromeChord("f9", bindings)).toEqual({ ok: true, key: "f9" });
    // The host-reserved default is the default alone, never a second copy.
    expect(checkChromeChord("ctrl+\\", bindings)).toEqual({
      ok: true,
      key: null,
    });
  });

  test("a Primary chord is bound as both twins", () => {
    expect(chordBindings("cmd+shift+h")).toEqual([
      "cmd+shift+h",
      "ctrl+shift+h",
    ]);
    expect(chordBindings("alt+h")).toEqual(["alt+h"]);
  });
});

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

// How an accelerator is shown on each platform (chrome/menu/accelerators.ts):
// the binding of a command's platform twins that the menus show, and how a
// chord reads.

import { afterAll, describe, expect, test } from "bun:test";

describe("accelerators per platform", () => {
  const nav = globalThis.navigator as unknown as Record<string, unknown>;
  const original = Object.getOwnPropertyDescriptor(nav, "platform");
  const load = async (platform: string, tag: string) => {
    Object.defineProperty(nav, "platform", {
      value: platform,
      configurable: true,
    });
    // A fresh instance of the module: IS_MAC is read at load.
    return (await import(
      `../../../src/chrome/menu/accelerators.ts?platform=${tag}`
    )) as typeof import("../../../src/chrome/menu/accelerators");
  };
  afterAll(() => {
    if (original) Object.defineProperty(nav, "platform", original);
    else delete nav.platform;
  });

  test("macOS: the cmd twin, in Apple's modifier order with glyphs", async () => {
    const mac = await load("MacIntel", "mac");
    expect(mac.nativeKey(["ctrl+s", "cmd+s"])).toBe("cmd+s");
    expect(mac.nativeKey(["cmd+s", "ctrl+s"])).toBe("cmd+s");
    expect(mac.prettyKey("cmd+shift+s")).toBe("⇧⌘S");
    expect(mac.prettyKey("cmd+alt+shift+k")).toBe("⌥⇧⌘K");
    expect(mac.prettyKey("ctrl+tab")).toBe("⌃Tab");
    expect(mac.prettyKey("shift+arrowleft")).toBe("⇧←");
    expect(mac.prettyKey("backspace")).toBe("⌫");
    expect(mac.prettyKey("delete")).toBe("⌦");
    expect(mac.prettyKey("v")).toBe("V");
    expect(mac.prettyKey("pageup")).toBe("Page Up");
    expect(mac.prettyKey("cmd+pagedown")).toBe("⌘Page Down");
  });

  test("Windows / Linux: the ctrl twin, spelled out, cmd shown as Ctrl", async () => {
    const pc = await load("Win32", "pc");
    expect(pc.nativeKey(["cmd+s", "ctrl+s"])).toBe("ctrl+s");
    expect(pc.prettyKey("ctrl+shift+s")).toBe("Ctrl+Shift+S");
    // A display-only accelerator authored as cmd (Undo) reads as Ctrl.
    expect(pc.prettyKey("cmd+z")).toBe("Ctrl+Z");
    expect(pc.prettyKey("alt+arrowup")).toBe("Alt+↑");
    expect(pc.prettyKey("escape")).toBe("Escape");
    expect(pc.prettyKey("pageup")).toBe("Page Up");
    expect(pc.prettyKey("ctrl+pagedown")).toBe("Ctrl+Page Down");
  });

  test("a binding with no platform twin is shown as it is on both", async () => {
    const mac = await load("MacIntel", "mac2");
    const pc = await load("Linux x86_64", "linux");
    // An unmodified key is native everywhere.
    expect(mac.nativeKey(["w"])).toBe("w");
    expect(pc.nativeKey(["w"])).toBe("w");
    // A cmd-only binding fires on the Super key on a PC, and is spelled so.
    expect(pc.nativeKey(["cmd+d"])).toBe("meta+d");
    expect(pc.prettyKey("meta+d")).toBe("Super+D");
  });

  // Finding SH-5 (fixed): `cmd` is the Meta key in the registry on every
  // platform (a binding is `metaKey` exact). A binding registered without
  // its ctrl twin is shown on a PC as the chord that fires (Win+D), never
  // as Ctrl+D; Sheet ▸ Fill down has its ctrl twin now.
  test("SH-5: a PC never shows Ctrl for a binding Ctrl does not fire", async () => {
    const pc = await load("Win32", "pc2");
    expect(pc.prettyKey(pc.nativeKey(["cmd+d"]))).not.toBe("Ctrl+D");
    expect(pc.prettyKey(pc.nativeKey(["cmd+d"]))).toBe("Win+D");
    expect(pc.prettyKey(pc.nativeKey(["cmd+d", "ctrl+d"]))).toBe("Ctrl+D");
  });

  test("acceleratorLookup shows a command's binding for this platform, once", async () => {
    const bindings = [
      { key: "ctrl+s", command: "save" },
      { key: "cmd+s", command: "save" },
      { key: "w", command: "preview" },
    ];
    const mac = (await load("MacIntel", "mac3")).acceleratorLookup(bindings);
    const pc = (await load("Win32", "pc3")).acceleratorLookup(bindings);
    expect(mac("save")).toBe("⌘S");
    expect(pc("save")).toBe("Ctrl+S");
    expect(mac("preview")).toBe("W");
    // A command with no binding has no accelerator.
    expect(mac("unbound")).toBeNull();
  });
});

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

// Accelerators: which of a command's key bindings the menus show on this
// platform, and how a chord reads (`cmd+shift+s` → `⇧⌘S` on a Mac,
// `Ctrl+Shift+S` elsewhere). Pure; the platform is read once, at load.

const IS_MAC =
  typeof navigator !== "undefined" &&
  /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

/** command → display string, preferring the binding for THIS platform.
 *  Bundles register `cmd+…` and `ctrl+…` twins; taking whichever came
 *  first showed ⌃S on a Mac. */
export function acceleratorLookup(
  bindings: ReadonlyArray<{ key: string; command: string }>,
): (command: string) => string | null {
  const byCommand = new Map<string, string[]>();
  for (const b of bindings) {
    const keys = byCommand.get(b.command);
    if (keys) keys.push(b.key);
    else byCommand.set(b.command, [b.key]);
  }
  return (command) => {
    const keys = byCommand.get(command);
    return keys ? prettyKey(nativeKey(keys)) : null;
  };
}

/** Of a command's bindings, the one for THIS platform (bundles register
 *  `cmd+…` and `ctrl+…` twins; the other twin is noise to show).
 *
 *  A binding is `metaKey` exact on every platform (`cmd` aliases `meta`).
 *  On a PC a `cmd+…` binding with no `ctrl+…` twin fires on the Windows
 *  (Super) key, so it comes back spelled `meta+…`, which `prettyKey` shows
 *  as Win+… / Super+…: a PC never reads Ctrl for a chord Ctrl does not fire
 *  (SH-5). `cmd` in a display-only accelerator still reads as Ctrl. */
export function nativeKey(keys: readonly string[]): string {
  const mods = (k: string) => k.toLowerCase().split("+").slice(0, -1);
  const isMacChord = (k: string) =>
    mods(k).some((m) => m === "cmd" || m === "meta");
  const native = (k: string) => {
    const pc = mods(k).some((m) => m === "ctrl" || m === "control");
    return IS_MAC ? !pc || isMacChord(k) : !isMacChord(k);
  };
  const key = keys.find(native) ?? keys[0];
  if (IS_MAC || key === undefined || !isMacChord(key)) return key;
  const parts = key.split("+");
  return [
    ...parts.slice(0, -1).map((m) => (m.toLowerCase() === "cmd" ? "meta" : m)),
    parts[parts.length - 1],
  ].join("+");
}

const IS_WINDOWS =
  typeof navigator !== "undefined" &&
  /Win/.test(navigator.platform || navigator.userAgent);

/** Named keys that read as a glyph (`arrowleft` → ←), or as the words on the
 *  key: ⇞ and ⇟ are on Apple's keyboards only. */
const KEY_GLYPHS: Record<string, string> = {
  arrowleft: "←",
  arrowright: "→",
  arrowup: "↑",
  arrowdown: "↓",
  backspace: "⌫",
  delete: "⌦",
  plus: "+",
  pageup: IS_MAC ? "⇞" : "Page Up",
  pagedown: IS_MAC ? "⇟" : "Page Down",
};

/** `cmd+shift+s` → `⇧⌘S` on a Mac (Apple's modifier order), `Ctrl+Shift+S`
 *  elsewhere (`meta+…`, the Windows key, as `Win+…` / `Super+…`). Mirrors
 *  what the command palette shows. */
export function prettyKey(combo: string): string {
  const parts = combo.toLowerCase().split("+");
  const key = parts.pop() ?? "";
  const has = (...names: string[]) => parts.some((p) => names.includes(p));
  const glyph =
    KEY_GLYPHS[key] ??
    (key.length === 1
      ? key.toUpperCase()
      : key.charAt(0).toUpperCase() + key.slice(1));
  if (IS_MAC) {
    return (
      (has("ctrl", "control") && !has("cmd", "meta") ? "⌃" : "") +
      (has("alt", "option") ? "⌥" : "") +
      (has("shift") ? "⇧" : "") +
      (has("cmd", "meta") ? "⌘" : "") +
      glyph
    );
  }
  return [
    has("ctrl", "control", "cmd") ? "Ctrl" : "",
    has("meta") ? (IS_WINDOWS ? "Win" : "Super") : "",
    has("alt", "option") ? "Alt" : "",
    has("shift") ? "Shift" : "",
    glyph,
  ]
    .filter(Boolean)
    .join("+");
}

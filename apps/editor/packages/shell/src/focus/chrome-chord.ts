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

// The panel-hide chord (ADR 1201 D-03, amendment of 2026-12-17; ADR 1248):
// `paged.view.toggleChrome` hides the panels and the tools. Its default,
// Primary+\ (Cmd on a Mac, Ctrl elsewhere), stays bound and stays reserved
// by the host (no scoped binding may take it, ADR 299). A user may add a
// chord of their own; it is refused when it would type (no Primary or Alt
// and not a function key), when the host reserves it (save, print, the
// palette), when the browser keeps it (a new window or tab, closing one),
// or when another command is bound to it already.
//
// The chord is written as the registry writes keys (`cmd+shift+h`; `cmd`
// is Primary: both twins are bound, as for the default). One value per
// editor, through its StorageAdapter (`paged.keyboard.chromeToggleChord`,
// scripts/settings-inventory.json); removed when the user goes back to the
// default alone.

import { useSyncExternalStore } from "react";

import { isReservedCombo } from "../registries/keybinding";
import {
  createValueStore,
  scoped,
  useScoped,
  type EditorScope,
  type ValueStore,
} from "../state/editor-scope";
import { editorStorage } from "../state/storage";
import { TOGGLE_CHROME_COMMAND } from "./tab-hides-panels";

/** The storage key (settings-inventory.json). */
export const CHROME_CHORD_KEY = "paged.keyboard.chromeToggleChord";

/** The host-reserved default, both twins. */
export const DEFAULT_CHROME_CHORDS = ["cmd+\\", "ctrl+\\"] as const;

/** Chords the browser keeps for itself (Primary+…): a page cannot have
 *  them. */
const BROWSER_KEYS = ["n", "t", "w", "q", "shift+n", "shift+t", "shift+w"];

export type ChordRefusal =
  "malformed" | "unmodified" | "reserved" | "browser" | "taken";

export type ChordCheck =
  | { readonly ok: true; readonly key: string | null }
  | {
      readonly ok: false;
      readonly reason: ChordRefusal;
      /** The command already bound to it (`taken`). */
      readonly by?: string;
    };

const MODIFIERS = new Set([
  "cmd",
  "meta",
  "ctrl",
  "control",
  "alt",
  "option",
  "shift",
]);

/** `key` in one form: Primary (`cmd`; `ctrl` and `meta` read as it), then
 *  alt, then shift, then the key, lowercased; null when it is no chord. */
export function normalizeChord(key: string): string | null {
  const raw = key.trim().toLowerCase();
  if (raw === "") return null;
  const parts = raw.endsWith("++")
    ? [...raw.slice(0, -2).split("+"), "plus"]
    : raw.split("+");
  if (parts.some((p) => p === "")) return null;
  const last = parts[parts.length - 1]!;
  if (MODIFIERS.has(last)) return null;
  const mods = parts.slice(0, -1);
  if (mods.some((m) => !MODIFIERS.has(m))) return null;
  const has = (...names: string[]) => mods.some((m) => names.includes(m));
  return [
    has("cmd", "meta", "ctrl", "control") ? "cmd" : "",
    has("alt", "option") ? "alt" : "",
    has("shift") ? "shift" : "",
    last,
  ]
    .filter(Boolean)
    .join("+");
}

/** The chord a key press makes (Primary is Cmd or Ctrl), or null for a
 *  press of a modifier alone. */
export function chordOfEvent(event: {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}): string | null {
  const key = event.key.toLowerCase();
  if (["meta", "control", "alt", "shift", "os"].includes(key)) return null;
  const named = key === " " ? "space" : key === "+" ? "plus" : key;
  return normalizeChord(
    [
      event.metaKey || event.ctrlKey ? "cmd" : "",
      event.altKey ? "alt" : "",
      event.shiftKey ? "shift" : "",
      named,
    ]
      .filter(Boolean)
      .join("+"),
  );
}

/** Whether `key` may hide the panels, against the bindings registered
 *  now. The default itself checks as "the default alone" (`key: null`). */
export function checkChromeChord(
  key: string,
  bindings: readonly { readonly key: string; readonly command: string }[],
): ChordCheck {
  const chord = normalizeChord(key);
  if (chord === null) return { ok: false, reason: "malformed" };
  if (chord === normalizeChord(DEFAULT_CHROME_CHORDS[0]))
    return { ok: true, key: null };
  const parts = chord.split("+");
  const last = parts[parts.length - 1]!;
  const primary = parts.includes("cmd");
  const alt = parts.includes("alt");
  if (!primary && !alt && !/^f([1-9]|1[0-9]|2[0-4])$/.test(last))
    return { ok: false, reason: "unmodified" };
  if (isReservedCombo(chord)) return { ok: false, reason: "reserved" };
  if (primary && !alt && BROWSER_KEYS.includes(parts.slice(1).join("+")))
    return { ok: false, reason: "browser" };
  for (const b of bindings) {
    if (b.command === TOGGLE_CHROME_COMMAND) continue;
    if (normalizeChord(b.key) === chord)
      return { ok: false, reason: "taken", by: b.command };
  }
  return { ok: true, key: chord };
}

/** The keys a chord is registered under: both Primary twins. */
export function chordBindings(chord: string): string[] {
  if (!chord.startsWith("cmd+")) return [chord];
  return [chord, `ctrl+${chord.slice("cmd+".length)}`];
}

function stored(scope: EditorScope): string | null {
  try {
    const raw = editorStorage(scope).getItem(CHROME_CHORD_KEY);
    return raw === null ? null : normalizeChord(raw);
  } catch {
    return null;
  }
}

const CHORD = scoped("chromeToggleChord", (scope): ValueStore<string | null> =>
  createValueStore(stored(scope)),
);

/** The user's own chord in `scope`'s editor, or null (the default alone). */
export function chromeToggleChord(scope: EditorScope): string | null {
  return scope.get(CHORD).get();
}

/** Keep `chord` (checked by the caller; null goes back to the default
 *  alone). A storage that refuses keeps it for the session. */
export function setChromeToggleChord(
  scope: EditorScope,
  chord: string | null,
): void {
  const next = chord === null ? null : normalizeChord(chord);
  scope.get(CHORD).set(next);
  try {
    const storage = editorStorage(scope);
    if (next === null) storage.removeItem(CHROME_CHORD_KEY);
    else storage.setItem(CHROME_CHORD_KEY, next);
  } catch {
    // Kept for this session.
  }
}

/** The user's chord, read during render. */
export function useChromeToggleChord(): string | null {
  const store = useScoped(CHORD);
  return useSyncExternalStore(store.subscribe, store.get, store.get);
}

/*
 * This file is part of paged (https://paged.media).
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

// The user's arrangement of the control bar, per context (editor ADR 1252;
// study 07.06): which controls they pinned and, once they ordered the bar,
// the order of its entries. Customize writes it; the allocator reads it.
// Reset clears one context and leaves the others (and the tool rail) as
// they are.
//
// Where it is kept: layout model v2 (`paged.layout.v2`, editor ADR 1251)
// reserves `barPins` for it, keyed by context. The workspace's state does
// not write that field yet, so the bar keeps the same record under its own
// key, `paged.barPins.v1`, and starts from v2's `barPins` when its own key
// is absent. When the workspace offers the write, this store writes
// through it and reads its own key once more, to carry it over.

import { useSyncExternalStore } from "react";

import { loadLayout } from "../../layout/direct/layout-store";
import { scopedChromeKey } from "../../state/chrome-storage-scope";
import {
  createValueStore,
  scoped,
  useEditorScope,
  type EditorScope,
  type ValueStore,
} from "../../state/editor-scope";
import { editorStorage } from "../../state/storage";

/** One context's arrangement. */
export interface ContextBarPrefs {
  /** Pinned controls, in the order they were pinned. */
  readonly pins: readonly string[];
  /** The entries' order once the user ordered them (absent: the host's
   *  priorities and order decide). */
  readonly order?: readonly string[];
}

export type BarPins = Readonly<Record<string, ContextBarPrefs>>;

const KEY_BASE = "paged.barPins.v1";

const strings = (v: unknown): string[] | null =>
  Array.isArray(v) && v.every((x) => typeof x === "string")
    ? (v as string[])
    : null;

/** A stored record, kept to what it can be (unknown contexts survive;
 *  a malformed entry is dropped). */
export function parseBarArrangement(raw: unknown): BarPins {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, ContextBarPrefs> = {};
  for (const [context, value] of Object.entries(raw)) {
    if (!value || typeof value !== "object") continue;
    const v = value as { pins?: unknown; order?: unknown };
    const pins = strings(v.pins) ?? [];
    const order = strings(v.order);
    out[context] = order ? { pins, order } : { pins };
  }
  return out;
}

function readStored(scope: EditorScope): BarPins {
  try {
    const text = editorStorage(scope).getItem(scopedChromeKey(scope, KEY_BASE));
    if (text !== null) return parseBarArrangement(JSON.parse(text) as unknown);
  } catch {
    return {};
  }
  try {
    return parseBarArrangement(loadLayout(scope).layout.barPins);
  } catch {
    return {};
  }
}

function write(scope: EditorScope, pins: BarPins): void {
  try {
    editorStorage(scope).setItem(
      scopedChromeKey(scope, KEY_BASE),
      JSON.stringify(pins),
    );
  } catch {
    /* the arrangement stays for this session */
  }
}

const BAR_ARRANGEMENT = scoped("barArrangement", () => ({
  store: null as ValueStore<BarPins> | null,
}));

/** This editor's arrangement store, read from storage the first time. */
export function barArrangementOf(scope: EditorScope): ValueStore<BarPins> {
  const slot = scope.get(BAR_ARRANGEMENT);
  slot.store ??= createValueStore(readStored(scope));
  return slot.store;
}

const NONE: ContextBarPrefs = { pins: [] };

function update(
  scope: EditorScope,
  context: string,
  change: (prefs: ContextBarPrefs) => ContextBarPrefs | null,
): void {
  const store = barArrangementOf(scope);
  const all = store.get();
  const next = change(all[context] ?? NONE);
  const copy: Record<string, ContextBarPrefs> = { ...all };
  if (next === null) delete copy[context];
  else copy[context] = next;
  store.set(copy);
  write(scope, copy);
}

/** Pin a control to `context`'s bar (it shows without being applied). */
export function pinControl(
  scope: EditorScope,
  context: string,
  controlId: string,
): void {
  update(scope, context, (p) =>
    p.pins.includes(controlId) ? p : { ...p, pins: [...p.pins, controlId] },
  );
}

export function unpinControl(
  scope: EditorScope,
  context: string,
  controlId: string,
): void {
  update(scope, context, (p) => ({
    ...p,
    pins: p.pins.filter((id) => id !== controlId),
    ...(p.order
      ? { order: p.order.filter((id) => id !== pinEntryId(controlId)) }
      : {}),
  }));
}

/** Save `context`'s order of entries. */
export function orderBar(
  scope: EditorScope,
  context: string,
  order: readonly string[],
): void {
  update(scope, context, (p) => ({ ...p, order: [...order] }));
}

/** Forget `context`'s pins and order; the other contexts keep theirs. */
export function resetBar(scope: EditorScope, context: string): void {
  update(scope, context, () => null);
}

/** The bar entry of a pinned control. */
export const pinEntryId = (controlId: string): string => `pin:${controlId}`;

/** Move one entry up (-1) or down (+1) in `order`. Pure. */
export function moveEntry(
  order: readonly string[],
  id: string,
  delta: -1 | 1,
): string[] {
  const i = order.indexOf(id);
  const j = i + delta;
  if (i < 0 || j < 0 || j >= order.length) return [...order];
  const next = [...order];
  [next[i], next[j]] = [next[j]!, next[i]!];
  return next;
}

/** `context`'s arrangement, followed. */
export function useBarPrefs(context: string): ContextBarPrefs {
  const store = barArrangementOf(useEditorScope());
  const all = useSyncExternalStore(store.subscribe, store.get, store.get);
  return all[context] ?? NONE;
}

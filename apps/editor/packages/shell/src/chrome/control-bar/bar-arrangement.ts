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
//
// Search's "Pin to bar" (`state/bar-pins.ts`, the pin door) lands here:
// the bar registers the door's handler and pins the contributed control
// for that path, or the path itself (`property:<path>`) with its label;
// either keeps the features the pin names.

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
import { pinOffered } from "../../state/bar-pins";
import type { FeatureId } from "../../state/features";
import { editorStorage } from "../../state/storage";

/** What a pin keeps beside its id: the label it was pinned under (a field
 *  pinned from search has no control of its own to name it) and the
 *  features it needs, so a host that forbids them drops the pin
 *  (`pinOffered`, editor ADR 1248). */
export interface PinNote {
  readonly label?: string;
  readonly features?: readonly FeatureId[];
}

/** One context's arrangement. */
export interface ContextBarPrefs {
  /** Pinned controls, in the order they were pinned. */
  readonly pins: readonly string[];
  /** The entries' order once the user ordered them (absent: the host's
   *  priorities and order decide). */
  readonly order?: readonly string[];
  /** What some pins keep beside their ids. */
  readonly notes?: Readonly<Record<string, PinNote>>;
}

/** Every context's arrangement. */
export type BarArrangement = Readonly<Record<string, ContextBarPrefs>>;

/** A field pinned by its binding path, with no control contributed for
 *  it (search's "Pin to bar"): the bar draws the inspector's field. */
export const PROPERTY_PIN = "property:";

export const propertyPinId = (path: string): string => `${PROPERTY_PIN}${path}`;

const KEY_BASE = "paged.barPins.v1";

const strings = (v: unknown): string[] | null =>
  Array.isArray(v) && v.every((x) => typeof x === "string")
    ? (v as string[])
    : null;

function notesOf(raw: unknown): Record<string, PinNote> | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const out: Record<string, PinNote> = {};
  for (const [id, value] of Object.entries(raw)) {
    if (!value || typeof value !== "object") continue;
    const v = value as { label?: unknown; features?: unknown };
    const features = strings(v.features) as FeatureId[] | null;
    out[id] = {
      ...(typeof v.label === "string" ? { label: v.label } : {}),
      ...(features ? { features } : {}),
    };
  }
  return Object.keys(out).length > 0 ? out : null;
}

/** A stored record, kept to what it can be (unknown contexts survive;
 *  a malformed entry is dropped). */
export function parseBarArrangement(raw: unknown): BarArrangement {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, ContextBarPrefs> = {};
  for (const [context, value] of Object.entries(raw)) {
    if (!value || typeof value !== "object") continue;
    const v = value as { pins?: unknown; order?: unknown; notes?: unknown };
    const pins = strings(v.pins) ?? [];
    const order = strings(v.order);
    const notes = notesOf(v.notes);
    out[context] = {
      pins,
      ...(order ? { order } : {}),
      ...(notes ? { notes } : {}),
    };
  }
  return out;
}

/** `prefs` with the pins `features` does not offer left out (their notes
 *  name a feature the editor forbids). Pure. */
export function offeredPrefs(
  prefs: ContextBarPrefs,
  features: { isEnabled(id: FeatureId): boolean },
): ContextBarPrefs {
  const dropped = prefs.pins.filter(
    (id) => !pinOffered({ features: prefs.notes?.[id]?.features }, features),
  );
  if (dropped.length === 0) return prefs;
  return {
    ...prefs,
    pins: prefs.pins.filter((id) => !dropped.includes(id)),
    ...(prefs.order
      ? {
          order: prefs.order.filter(
            (e) => !dropped.some((id) => e === pinEntryId(id)),
          ),
        }
      : {}),
  };
}

function readStored(scope: EditorScope): BarArrangement {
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

function write(scope: EditorScope, pins: BarArrangement): void {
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
  store: null as ValueStore<BarArrangement> | null,
}));

/** This editor's arrangement store, read from storage the first time. */
export function barArrangementOf(
  scope: EditorScope,
): ValueStore<BarArrangement> {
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

/** Pin a control to `context`'s bar (it shows without being applied),
 *  with what it keeps beside its id. */
export function pinControl(
  scope: EditorScope,
  context: string,
  controlId: string,
  note?: PinNote,
): void {
  update(scope, context, (p) => {
    const pins = p.pins.includes(controlId) ? p.pins : [...p.pins, controlId];
    const kept = note && (note.label !== undefined || note.features);
    if (pins === p.pins && !kept) return p;
    return {
      ...p,
      pins,
      ...(kept ? { notes: { ...p.notes, [controlId]: note } } : {}),
    };
  });
}

export function unpinControl(
  scope: EditorScope,
  context: string,
  controlId: string,
): void {
  update(scope, context, (p) => {
    const { [controlId]: _gone, ...notes } = p.notes ?? {};
    return {
      pins: p.pins.filter((id) => id !== controlId),
      ...(p.order
        ? { order: p.order.filter((id) => id !== pinEntryId(controlId)) }
        : {}),
      ...(Object.keys(notes).length > 0 ? { notes } : {}),
    };
  });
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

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

// Guides & Grid preferences (editor ADR 287): the document grid's spacing,
// subdivisions, colour and stacking, and the smart guides' options.
// Illustrator's Preferences ▸ Guides & Grid and ▸ Smart Guides. An editor
// preference, not a document setting: kept per editor in its storage
// (`editorStorage`: the page's localStorage for the page entry, the host's
// for an embed) and read back with a shape check (ADR 247), like the unit
// preference (ADR 245). Two editors on one page keep their own.
//
// The engine snaps to the grid the host draws: `view-settings-sync.tsx`
// sends `gridEvery` / `gridSubdivisions` with the snap settings.

import { useSyncExternalStore } from "react";

import { readStoredShape } from "../lib/stored-settings";
import { scoped, useScoped, type EditorScope } from "./editor-scope";
import { storedSetting } from "./stored-setting";
import { bindSetting } from "../settings/bindings";

export interface ViewPreferences {
  /** "Gridline every", pt. */
  gridEvery: number;
  /** Subdivisions of a gridline (≥ 1); the snap grid is every / this. */
  gridSubdivisions: number;
  /** The gridlines' colour, `#rrggbb`. */
  gridColor: string;
  /** Draw the grid behind the artwork (true) or over it. */
  gridsInBack: boolean;
  /** Smart guides: 45° / 135° construction guides from the path being
   *  drawn. */
  angleGuides: boolean;
  /** One more construction angle (degrees), or null. */
  customAngle: number | null;
  /** Equal-spacing hints and snapping while moving. */
  spacing: boolean;
  /** Rotate snaps to 0/45/90° and the other items' angles. */
  rotateSnap: boolean;
  /** Where two outlines cross is a snap point. */
  intersections: boolean;
  /** Measurement labels on smart guides and the move's dX / dY. */
  measurementLabels: boolean;
  /** Snapping tolerance, screen px. */
  tolerancePx: number;
}

export const DEFAULT_VIEW_PREFERENCES: Readonly<ViewPreferences> = {
  // Illustrator's defaults: a gridline every 72 pt, eight subdivisions.
  gridEvery: 72,
  gridSubdivisions: 8,
  gridColor: "#8fb8ff",
  gridsInBack: true,
  angleGuides: true,
  customAngle: null,
  spacing: true,
  rotateSnap: true,
  intersections: true,
  measurementLabels: true,
  tolerancePx: 4,
};

const STORAGE_KEY = "paged.viewPreferences";

const isPositive = (v: unknown) =>
  typeof v === "number" && Number.isFinite(v) && v > 0;

const CHECKS = {
  gridEvery: isPositive,
  gridSubdivisions: (v: unknown) =>
    typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= 100,
  gridColor: (v: unknown) => typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v),
  customAngle: (v: unknown) =>
    v === null || (typeof v === "number" && Number.isFinite(v)),
  // The capture distance is 1 to 20 screen px (the brief's 12.19), as the
  // Snapping page's field takes it: a stored value outside is refused.
  tolerancePx: (v: unknown) =>
    typeof v === "number" && Number.isFinite(v) && v >= 1 && v <= 20,
};

/** The stored preferences, field by field. */
export const VIEW_PREFERENCES_SETTING = storedSetting<ViewPreferences>(
  STORAGE_KEY,
  DEFAULT_VIEW_PREFERENCES,
  CHECKS,
);

/** One editor's preferences, read from its storage on first use. */
class ViewPreferencesStore {
  private current: ViewPreferences | null = null;
  private readonly listeners = new Set<() => void>();

  constructor(private readonly scope: EditorScope) {}

  readonly get = (): ViewPreferences => {
    this.current ??= { ...VIEW_PREFERENCES_SETTING.read(this.scope) };
    return this.current;
  };

  set(patch: Partial<ViewPreferences>): void {
    const prev = this.get();
    const next = readStoredShape({ ...prev, ...patch }, { ...prev }, CHECKS);
    if (
      (Object.keys(next) as (keyof ViewPreferences)[]).every(
        (k) => next[k] === prev[k],
      )
    ) {
      return;
    }
    this.current = next;
    // Storage unavailable (private window): the change lasts this session.
    VIEW_PREFERENCES_SETTING.write(this.scope, next);
    this.notify();
  }

  reset(): void {
    this.current = null;
    this.notify();
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private notify(): void {
    for (const l of [...this.listeners]) l();
  }
}

const VIEW_PREFERENCES = scoped(
  "viewPreferences",
  (scope) => new ViewPreferencesStore(scope),
);

/** The preferences in force in `scope`'s editor (the defaults until the
 *  user changes one). */
export function viewPreferences(scope: EditorScope): ViewPreferences {
  return scope.get(VIEW_PREFERENCES).get();
}

/** Change some preferences; persisted, and every subscriber re-renders. A
 *  value of the wrong shape is ignored. */
export function setViewPreferences(
  scope: EditorScope,
  patch: Partial<ViewPreferences>,
): void {
  scope.get(VIEW_PREFERENCES).set(patch);
}

/** Re-read the stored preferences (a test's fresh storage). */
export function resetViewPreferences(scope: EditorScope): void {
  scope.get(VIEW_PREFERENCES).reset();
}

export function subscribeViewPreferences(
  scope: EditorScope,
  listener: () => void,
): () => void {
  return scope.get(VIEW_PREFERENCES).subscribe(listener);
}

/** This editor's preferences, re-rendering when they change. */
export function useViewPreferences(): ViewPreferences {
  const store = useScoped(VIEW_PREFERENCES);
  return useSyncExternalStore(store.subscribe, store.get, store.get);
}

/** The snap grid's step, pt: a gridline every `gridEvery`, divided. */
export function gridStep(prefs: ViewPreferences): number {
  return prefs.gridEvery / Math.max(1, Math.round(prefs.gridSubdivisions));
}

// The Settings directory's binding (settings/bindings.ts): the guides and
// grid preferences as one value; a reset restores the defaults and forgets
// the stored choice.
bindSetting<ViewPreferences>("paged.viewPreferences", {
  get: viewPreferences,
  set: (scope, value) => setViewPreferences(scope, value),
  isSet: (scope) => VIEW_PREFERENCES_SETTING.peek(scope) !== undefined,
  reset: (scope) => {
    setViewPreferences(scope, DEFAULT_VIEW_PREFERENCES);
    VIEW_PREFERENCES_SETTING.clear(scope);
  },
  subscribe: subscribeViewPreferences,
  defaults: DEFAULT_VIEW_PREFERENCES,
});

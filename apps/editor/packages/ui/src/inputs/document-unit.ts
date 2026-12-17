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

// The document's measurement unit (editor ADR 245): ONE place that says
// which unit lengths are shown in, and one parser that reads what a user
// types into a length field. InDesign's model: Preferences ▸ Units &
// Increments sets the ruler unit every geometry field shows; a value
// typed with a unit ("10mm", "1in", "6p") is converted, a bare number is
// read in the current unit. Type sizes, leading and stroke weights keep
// points (InDesign's separate "Type" and "Stroke" units).
//
// The unit is each editor's own preference, kept in its storage under
// `paged.units` (the page's localStorage for the page entry, the host's for
// an embed). This package cannot reach the shell, so the shell makes the
// store over the editor's storage (`createDocumentUnitStore`) and hands it
// down (`DocumentUnitProvider`); a field outside any editor shows points.

import {
  createContext,
  createElement,
  useContext,
  useSyncExternalStore,
  type ReactNode,
} from "react";

import { lengthTextToPoints } from "./expression";
import { POINTS_PER_UNIT, type LengthUnit } from "./units";

/** The units the preference offers, in menu order, with their names. */
export const DOCUMENT_UNITS: ReadonlyArray<readonly [LengthUnit, string]> = [
  ["pt", "Points"],
  ["pc", "Picas"],
  ["in", "Inches"],
  ["mm", "Millimetres"],
  ["cm", "Centimetres"],
  ["px", "Pixels"],
];

const STORAGE_KEY = "paged.units";

export function isLengthUnit(v: unknown): v is LengthUnit {
  return typeof v === "string" && Object.hasOwn(POINTS_PER_UNIT, v);
}

/** Where a store keeps the unit: Web Storage's two item methods (the
 *  shell's `StorageAdapter` is one). */
export interface UnitStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** One editor's document unit. */
export interface DocumentUnitStore {
  /** The unit lengths are shown in now (points until the user picks one). */
  get(): LengthUnit;
  /** Pick the unit; persisted, and every subscribed field re-renders. A
   *  value that is not a unit is ignored. */
  set(unit: unknown): void;
  /** Re-read the stored preference. */
  reset(): void;
  subscribe(listener: () => void): () => void;
}

/** A store over `storage` (read on first use; null keeps it in memory). */
export function createDocumentUnitStore(
  storage: () => UnitStorage | null,
): DocumentUnitStore {
  let current: LengthUnit | null = null;
  const listeners = new Set<() => void>();
  const stored = (): LengthUnit => {
    try {
      const v = storage()?.getItem(STORAGE_KEY) ?? null;
      return isLengthUnit(v) ? v : "pt";
    } catch {
      return "pt";
    }
  };
  const notify = () => {
    for (const l of [...listeners]) l();
  };
  const get = (): LengthUnit => (current ??= stored());
  return {
    get,
    set(unit) {
      if (!isLengthUnit(unit) || unit === get()) return;
      current = unit;
      try {
        storage()?.setItem(STORAGE_KEY, unit);
      } catch {
        // Storage unavailable (private window): the choice lasts this session.
      }
      notify();
    },
    reset() {
      current = null;
      notify();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/** Outside any editor: points, and a choice is not kept. */
const POINTS: DocumentUnitStore = {
  get: () => "pt",
  set: () => {},
  reset: () => {},
  subscribe: () => () => {},
};

const DocumentUnitContext = createContext<DocumentUnitStore | null>(null);

/** Give the fields below `store`'s unit (the shell, once per editor). */
export function DocumentUnitProvider({
  store,
  children,
}: {
  store: DocumentUnitStore;
  children?: ReactNode;
}): ReactNode {
  return createElement(
    DocumentUnitContext.Provider,
    { value: store },
    children,
  );
}

/** This editor's document-unit store. */
export function useDocumentUnitStore(): DocumentUnitStore {
  return useContext(DocumentUnitContext) ?? POINTS;
}

/** This editor's document unit, re-rendering when it changes. */
export function useDocumentUnit(): LengthUnit {
  const store = useDocumentUnitStore();
  return useSyncExternalStore(store.subscribe, store.get, store.get);
}

/** Decimal places a value in `unit` is shown with. */
export function unitDigits(unit: LengthUnit): number {
  return unit === "in" || unit === "cm" ? 3 : 2;
}

/** Points → the number shown in `unit`, rounded to its digits. */
export function lengthIn(pt: number, unit: LengthUnit): number {
  const factor = Math.pow(10, unitDigits(unit));
  const n = Math.round((pt / POINTS_PER_UNIT[unit]) * factor) / factor;
  return Object.is(n, -0) ? 0 : n;
}

/** Points as text in `unit` (the editor's: `useDocumentUnit()`):
 *  "28.35 pt", "10 mm". */
export function formatLength(pt: number, unit: LengthUnit): string {
  return `${lengthIn(pt, unit)} ${unit}`;
}

/** Read a typed length into points: "10mm", "0.5 in", "6p", "12,5 pt",
 *  "10 mm + 2 pt"; a bare number is in `unit`. Null when the text is not a
 *  length. The one expression parser reads it (`./expression`, the numeric
 *  field's ADR); this is its length-only door. */
export function parseLengthText(text: string, unit: LengthUnit): number | null {
  return lengthTextToPoints(text, unit);
}

/** A width and height as one readout: "612 × 792 pt", "210 × 297 mm". */
export function formatLengthPair(
  a: number,
  b: number,
  unit: LengthUnit,
): string {
  const digits = unit === "pt" || unit === "px" ? 0 : unit === "mm" ? 1 : 2;
  const f = Math.pow(10, digits);
  const n = (pt: number) =>
    Math.round((pt / POINTS_PER_UNIT[unit]) * f) / f || 0;
  return `${n(a)} × ${n(b)} ${unit}`;
}

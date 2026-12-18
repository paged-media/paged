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

// "PIN TO BAR" (Direct Layout, the brief's chapter 02, task 2): a field
// found by search can be kept on the control bar for its context. The bar
// decides where a pin goes and stores it; search only asks. This is the
// door between the two: the control bar registers the one handler of its
// editor, and search offers "Pin to bar" only while one is registered. A
// stored pin keeps the features the field needs, so a host that forbids
// them drops the pin as it drops the field from search (editor ADR 1248,
// DL-D6).

import { useSyncExternalStore } from "react";

import type { Disposable } from "../registries/types";
import { scoped, useScoped, type EditorScope } from "./editor-scope";
import type { FeatureId } from "./features";

/** A control a user asked to keep on the control bar. */
export interface BarPin {
  /** The control: its binding path (`characterLeading`). */
  readonly control: string;
  /** The bar context it is pinned for (`text`, `object`). */
  readonly context: string;
  /** Its label in the editor's language when it was pinned. */
  readonly label: string;
  /** What the editor must offer for the pin to be shown. */
  readonly features?: readonly FeatureId[];
}

/** The pin door of one editor. */
export interface BarPins {
  /** The bar's handler; null while no bar takes pins. */
  handler(): ((pin: BarPin) => void) | null;
  /** The bar registers its handler (one per editor; the newest wins). */
  register(handler: (pin: BarPin) => void): Disposable;
  /** Pin through the handler. False when none is registered or the pin is
   *  not offered. */
  pin(pin: BarPin, features?: { isEnabled(id: FeatureId): boolean }): boolean;
  subscribe(listener: () => void): () => void;
}

/** Whether the editor offers a pin: every feature it names allowed. */
export function pinOffered(
  pin: Pick<BarPin, "features">,
  features: { isEnabled(id: FeatureId): boolean },
): boolean {
  return !pin.features?.some((f) => !features.isEnabled(f));
}

function createBarPins(): BarPins {
  let current: ((pin: BarPin) => void) | null = null;
  const listeners = new Set<() => void>();
  const changed = () => {
    for (const l of [...listeners]) l();
  };
  return {
    handler: () => current,
    register(handler) {
      current = handler;
      changed();
      return {
        dispose() {
          if (current !== handler) return;
          current = null;
          changed();
        },
      };
    },
    pin(pin, features) {
      if (!current) return false;
      if (features && !pinOffered(pin, features)) return false;
      current(pin);
      return true;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

const BAR_PINS = scoped("barPins", () => createBarPins());

/** `scope`'s pin door. */
export function barPinsOf(scope: EditorScope): BarPins {
  return scope.get(BAR_PINS);
}

/** Whether this editor's control bar takes pins now. */
export function useBarPinsAvailable(): boolean {
  const pins = useScoped(BAR_PINS);
  return useSyncExternalStore(
    pins.subscribe,
    () => pins.handler() !== null,
    () => false,
  );
}

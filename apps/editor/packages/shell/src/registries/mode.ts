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

import type { Disposable } from "./types";
import type { WorkflowMode } from "../state/workflow-mode-context";

// Workflow-mode contributions: the app's named workspaces. "Apps register,
// shell renders": the app declares what each mode means (its panels, its
// palette suggestions, its menus); the header's workspace chooser and the
// docks (layout/direct/) render and apply it. Mirrors the PanelRegistry
// idiom exactly.

/**
 * A mode's panels: one that leads the LEFT dock, those that lead the RIGHT
 * one (several tabs, or a single inspector), and an optional canvas-area
 * override. Panel ids resolve through the normal panel registry — a mode
 * is a VIEW selecting which subset renders where, never a second
 * registration path.
 */
export interface ModeCockpitSlots {
  /** The left panel's id (Document Map, Stories, Preflight, …). */
  left: string;
  /** The right dock's tabs, in order; the first one shows on the first
   * visit. `tabs` wins over `inspector`. */
  tabs?: string[];
  /** A single right panel's id. */
  inspector?: string;
  /** Canvas-area main override: `panel:<id>` renders that panel as
   * the work-area centre (Export Center, generated data grid).
   * Absent → the document viewport. */
  canvas?: string;
}

/**
 * One workflow mode. The PANELS named here must be registered
 * through the normal panel registry — a mode is a VIEW selecting
 * which subset is mounted and where, never a second registration
 * path.
 */
export interface ModeContribution {
  id: WorkflowMode;
  /** Sentence-case label, e.g. "Data layout". */
  title: string;
  /** Glyph name for the switcher (Icon registry). */
  icon: string;
  /** Switcher position; lower floats left. */
  order: number;
  /** One-line tooltip. */
  blurb?: string;
  /** The panels the mode's workspace opens with: those the reference docks
   *  do not hold lead their dock, in a group of their own. */
  slots?: ModeCockpitSlots;
  /** The mode's workspace is the reference docks alone,
   *  without the panels of its `slots` (the app's Design). */
  referenceDocks?: boolean;
  /** Command ids surfaced as "Suggested in <Mode>" in the palette. */
  paletteSuggestions?: string[];
  /** Context menus this mode keeps on the menu bar regardless of the
   *  selection (Data layout keeps "Data"). By top-level label; `"*"`
   *  keeps every one (a solo app, whose one plugin is the product). */
  menus?: string[];
  /** The mode's surfaces are still mostly "coming soon" stubs (UX audit
   *  F-23): it stays registered — `setMode`, a profile, a stored mode reach
   *  it — but the workspace chooser does not offer it beside the working modes,
   *  unless it is the active one. */
  placeholder?: boolean;
}

export type ModeRegistryEvent =
  | { kind: "registered"; contribution: ModeContribution }
  | { kind: "unregistered"; id: WorkflowMode };

export interface ModeRegistry {
  register(contribution: ModeContribution): Disposable;
  unregister(id: WorkflowMode): void;
  get(id: WorkflowMode): ModeContribution | undefined;
  /** Sorted by `order`. */
  list(): ModeContribution[];
  onChange(handler: (event: ModeRegistryEvent) => void): Disposable;
}

export function createModeRegistry(): ModeRegistry {
  const byId = new Map<WorkflowMode, ModeContribution>();
  const listeners = new Set<(event: ModeRegistryEvent) => void>();

  function emit(event: ModeRegistryEvent) {
    for (const fn of listeners) fn(event);
  }

  return {
    register(contribution) {
      if (byId.has(contribution.id)) {
        throw new Error(
          `ModeRegistry: id "${contribution.id}" already registered`,
        );
      }
      byId.set(contribution.id, contribution);
      emit({ kind: "registered", contribution });
      return {
        dispose() {
          if (byId.delete(contribution.id)) {
            emit({ kind: "unregistered", id: contribution.id });
          }
        },
      };
    },
    unregister(id) {
      if (byId.delete(id)) {
        emit({ kind: "unregistered", id });
      }
    },
    get(id) {
      return byId.get(id);
    },
    list() {
      return Array.from(byId.values()).sort((a, b) => a.order - b.order);
    },
    onChange(handler) {
      listeners.add(handler);
      return {
        dispose() {
          listeners.delete(handler);
        },
      };
    },
  };
}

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

// Features: what an editor OFFERS, switched on and off at runtime
// (docs/composable-editor.md §6). A feature id is a surface id
// (`command:paged.object.lock`, `panel:paged.layers`, `menu:Window/Layers`,
// ADR 227) or a chrome id (`chrome:rulers`). A rule is a boolean or a
// predicate over the editor state and the answer before it; rules apply in
// the order they were set, so the newest wins and a predicate may defer to
// the older answer. Everything is on until a rule says otherwise, but a panel
// whose own `when` does not hold.
//
// Features shape the UI. They are not security: what must not happen to a
// document is a permission, checked by the engine.
//
// A denial (`deny`) is the host's permission as the editor models it
// (editor ADR 1253): a ceiling no rule lifts, set when the editor mounts.
// Every door asks `allows` — the menus, the context menu, shortcuts, command
// search, pinned items, a script's or a plugin's `invoke`, drops and the
// embedding API — so one denial closes them all. It is still the editor's
// refusal, not the engine's: a gap the engine's own permissions close.

import { globMatches } from "../profile/adjust";
import type { Disposable } from "../registries/types";

export const FEATURE_KINDS = [
  "command",
  "panel",
  "tool",
  "menu",
  "keybinding",
  "overlay",
  // A control of the control bar, by its id or its group's.
  "control",
  "chrome",
] as const;

export type FeatureKind = (typeof FEATURE_KINDS)[number];

/** The `chrome:` features: parts of the chrome that are not registry
 *  entries. Anything gated by `allows("chrome", …)` is listed here. */
export const CHROME_FEATURES = [
  "rulers",
  "thumbnails",
  // The strip of a tool's keys over the canvas.
  "modifier-hints",
  // The fill and stroke wells at the foot of the tool rail.
  "fill-stroke",
  "context-menu",
  // The rail's All tools (the inventory and Customize) and its Settings
  // button: off in the presets that fill in or look at a document (editor
  // ADR 274, amendment of 2026-12-30).
  "all-tools",
  "settings",
  // Several documents open in one window (editor ADR 1250, decision 8):
  // OPT-IN, unlike the rest. Only a profile's own exact key turns it on
  // (never a glob), and it is read once, when the shell mounts
  // (state/documents/sessions.ts), not through `allows`. On in the full
  // editor's preset alone.
  "workspace.multipleDocuments",
] as const;

/** `command:paged.object.lock`, `menu:Window/*`, `chrome:rulers`, … */
export type FeatureId = `${FeatureKind}:${string}`;

export interface FeatureContext {
  /** The concrete feature asked about. */
  id: FeatureId;
  /** The editor state, as `when` predicates see it. */
  state: unknown;
  /** The answer of the rules set before this one. */
  previous: boolean;
}

export type FeatureRule = boolean | ((ctx: FeatureContext) => boolean);

export interface FeatureStore {
  enable(pattern: FeatureId | readonly FeatureId[]): void;
  disable(pattern: FeatureId | readonly FeatureId[]): void;
  /** Sets a rule for an id or a glob (`command:paged.object.*`). */
  set(pattern: FeatureId | readonly FeatureId[], rule: FeatureRule): void;
  /** Removes every rule set for exactly this pattern. */
  reset(pattern: FeatureId): void;
  /** Whether a concrete feature is enabled now. */
  isEnabled(id: FeatureId): boolean;
  /** Shorthand for `isEnabled(\`${kind}:${id}\`)`. */
  allows(kind: FeatureKind, id: string): boolean;
  /** The rules, oldest first. */
  rules(): readonly { pattern: FeatureId; rule: FeatureRule }[];
  /** Fires after any rule changes. */
  onChange(handler: () => void): Disposable;
  /** Withhold a feature for good: no rule set before or after enables it
   *  (the host's permissions, editor ADR 1253). Optional for a store that
   *  predates it. */
  deny?(pattern: FeatureId | readonly FeatureId[]): void;
  /** The denials, oldest first. */
  denials?(): readonly FeatureId[];
}

export function createFeatureStore(
  getState: () => unknown = () => undefined,
  /** The answer before any rule: what the feature says of itself. */
  offers: (id: FeatureId, getState: () => unknown) => boolean = () => true,
): FeatureStore {
  let rules: { pattern: FeatureId; rule: FeatureRule }[] = [];
  let denied: FeatureId[] = [];
  const listeners = new Set<() => void>();
  const changed = () => {
    for (const listener of [...listeners]) {
      try {
        listener();
      } catch (error) {
        console.error("feature listener threw", error);
      }
    }
  };
  const asList = (p: FeatureId | readonly FeatureId[]) =>
    typeof p === "string" ? [p] : [...p];

  const store: FeatureStore = {
    enable: (pattern) => store.set(pattern, true),
    disable: (pattern) => store.set(pattern, false),
    set(pattern, rule) {
      rules = [...rules, ...asList(pattern).map((p) => ({ pattern: p, rule }))];
      changed();
    },
    reset(pattern) {
      const before = rules.length;
      rules = rules.filter((r) => r.pattern !== pattern);
      if (rules.length !== before) changed();
    },
    isEnabled(id) {
      if (denied.some((pattern) => globMatches(pattern, id))) return false;
      let answer = offers(id, getState);
      for (const { pattern, rule } of rules) {
        if (!globMatches(pattern, id)) continue;
        if (typeof rule === "boolean") {
          answer = rule;
          continue;
        }
        try {
          answer = rule({ id, state: getState(), previous: answer }) === true;
        } catch {
          // A throwing predicate offers nothing, as a throwing `when` does.
          answer = false;
        }
      }
      return answer;
    },
    allows: (kind, id) => store.isEnabled(`${kind}:${id}`),
    rules: () => rules,
    deny(pattern) {
      const add = asList(pattern).filter((p) => !denied.includes(p));
      if (add.length === 0) return;
      denied = [...denied, ...add];
      changed();
    },
    denials: () => denied,
    onChange(handler) {
      listeners.add(handler);
      return { dispose: () => listeners.delete(handler) };
    },
  };
  return store;
}

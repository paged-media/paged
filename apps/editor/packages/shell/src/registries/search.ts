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

// WHAT SEARCH FINDS BESIDES COMMANDS (editor ADR 1248, Direct Layout MN-2;
// the brief's chapter 02, task 2, and studies 11.37 and 13.05). The command
// palette searches the command registry itself; everything else it finds
// comes from a SEARCH PROVIDER registered here: the inspector's fields, the
// document's styles, glyphs, help topics, settings, and the former menu
// paths a command is still found by. A provider is data plus two
// functions, so the host, a built-in module's glue or a test registers one
// the same way.
//
// Providers are the editor's own surface, not the extension contract: a
// plug-in cannot register one yet (that would be a contract batch of its
// own). Search runs locally: a provider answers from what the editor
// already holds, never from a network.

import type { Strings } from "@paged-media/strings";

import type { EditorScope } from "../state/editor-scope";
import type { FeatureId } from "../state/features";
import type { Disposable } from "./types";

/** What a provider is asked with when the palette opens. */
export interface SearchContext {
  /** The editor state, as a command's `when` sees it (the `PagedEditor`
   *  handle; null in a bare mount). */
  readonly state: unknown;
  /** The editor the palette belongs to. */
  readonly scope: EditorScope;
  /** The editor's language. */
  readonly strings: Strings;
}

/** What a result's action runs with. */
export interface SearchRunContext extends SearchContext {
  /** Where focus was before the palette opened: a surface that moves focus
   *  (Reveal control) hands it back there when it lets go. */
  readonly opener: Element | null;
}

/** One thing a result can do. */
export interface SearchAction {
  /** Unique among the result's actions (`reveal`, `pin`, `apply`). */
  readonly id: string;
  /** What the action is called, in the editor's language ("Reveal
   *  control", "Pin to bar"). */
  readonly label: string;
  /** What the editor must offer for the action to be shown (a style's
   *  "Style options…" needs that panel). */
  readonly features?: readonly FeatureId[];
  /** Runs the action. The palette has closed when it is called. */
  run(ctx: SearchRunContext): unknown;
}

/** One result a provider offers. */
export interface SearchResult {
  /** Unique within its provider. */
  readonly id: string;
  /** What the result is called, in the editor's language. */
  readonly title: string;
  /** Where it lives or what it acts on ("Character · Text selection"). */
  readonly detail?: string;
  /** More words it is found by, in any language. */
  readonly keywords?: readonly string[];
  /** A glyph of the shared icon registries. */
  readonly icon?: string;
  /** What the editor must offer for the result to be found at all: every
   *  feature must be allowed (`panel:paged.properties`). A host that
   *  forbids one hides the result, as it hides the command (editor ADR
   *  1248, DL-D6). */
  readonly features?: readonly FeatureId[];
  /** The command the result runs or stands for: a command the editor does
   *  not offer hides the result, one that does not apply here gives the
   *  reason. */
  readonly command?: string;
  /** Why the result cannot run where the user is; null or absent when it
   *  can. A result with a reason is listed, greyed, with it (ADR 1218). */
  readonly reason?: string | null;
  /** Enter, or a click on the row. */
  readonly primary: SearchAction;
  /** Further actions: a button each on the row, the first also Shift+Enter
   *  ("Pin to bar"). */
  readonly secondary?: readonly SearchAction[];
}

/** A source of search results, words or both. */
export interface SearchProviderContribution {
  /** Unique (`paged.search.fields`). */
  readonly id: string;
  /** The heading of its results' group, in the editor's language. */
  heading?(strings: Strings): string;
  /** Lower lists first among the providers. Default 100. */
  readonly order?: number;
  /** Its results, asked once each time the palette opens (a result
   *  carries the state of that moment: its reason, its detail). */
  results?(
    ctx: SearchContext,
  ): readonly SearchResult[] | Promise<readonly SearchResult[]>;
  /** More words a COMMAND is found by: a former menu path in each
   *  language, a term the command used to be known by. */
  aliases?(command: string): readonly string[];
}

export interface SearchProviderRegistry {
  /** Register a provider. Throws when its id is taken. */
  register(contribution: SearchProviderContribution): Disposable;
  unregister(id: string): void;
  get(id: string): SearchProviderContribution | undefined;
  /** Every provider, by `order`, then registration. */
  list(): SearchProviderContribution[];
  /** Every word the providers add for a command. */
  aliasesOf(command: string): string[];
  onChange(handler: () => void): Disposable;
}

export function createSearchProviderRegistry(): SearchProviderRegistry {
  const byId = new Map<string, SearchProviderContribution>();
  const listeners = new Set<() => void>();
  const changed = () => {
    for (const l of [...listeners]) l();
  };
  const registry: SearchProviderRegistry = {
    register(contribution) {
      if (byId.has(contribution.id))
        throw new Error(
          `SearchProviderRegistry: "${contribution.id}" already registered`,
        );
      byId.set(contribution.id, contribution);
      changed();
      return {
        dispose() {
          if (byId.get(contribution.id) !== contribution) return;
          byId.delete(contribution.id);
          changed();
        },
      };
    },
    unregister(id) {
      if (byId.delete(id)) changed();
    },
    get: (id) => byId.get(id),
    list() {
      return [...byId.values()]
        .map((p, i) => ({ p, i }))
        .sort((a, b) => (a.p.order ?? 100) - (b.p.order ?? 100) || a.i - b.i)
        .map(({ p }) => p);
    },
    aliasesOf(command) {
      const out = new Set<string>();
      for (const p of byId.values()) {
        if (!p.aliases) continue;
        try {
          for (const a of p.aliases(command)) if (a) out.add(a);
        } catch {
          // A provider that throws adds no words; search goes on.
        }
      }
      return [...out];
    },
    onChange(handler) {
      listeners.add(handler);
      return { dispose: () => void listeners.delete(handler) };
    },
  };
  return registry;
}

/** Whether a result is one the editor offers: every feature it names
 *  allowed, and its command, if any, offered. */
export function resultOffered(
  result: Pick<SearchResult, "features" | "command">,
  features: { isEnabled(id: FeatureId): boolean },
  offered?: (command: string) => boolean,
): boolean {
  if (result.features?.some((f) => !features.isEnabled(f))) return false;
  if (result.command && offered && !offered(result.command)) return false;
  return true;
}

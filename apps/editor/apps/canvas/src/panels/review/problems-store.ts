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

// The host problems store (paged.web W-05). The editor injects a
// `DiagnosticsSink` into every `loadBundle` call; each
// `host.diagnostics.set/clear` fans out here keyed by
// (bundleId, key). The Problems panel renders from this single store
// so diagnostics from EVERY loaded bundle surface in one place —
// inline-only diagnostics were the W-05 gap.
//
// Plain external store + `useSyncExternalStore`, one per open document
// (editor ADR 1250) over one for the editor, kept in its scope: the sink (handed to the bundle hosts,
// outside the React tree) and the panel (inside it) share state without
// prop drilling, and two editors on a page keep their problems apart.

import type { LossEntry } from "@paged-media/plugin-api";
import {
  documentScoped,
  documentSessionsOf,
  editorScopeOf,
  scoped,
  useEditorScope,
  type EditorScope,
} from "@paged-media/shell";

export interface ProblemDiagnostic {
  severity: "error" | "warning" | "info";
  message: string;
  /** Free-form origin the bundle set (e.g. "html", a frame id). */
  source?: string;
  line?: number;
  column?: number;
  /** The loss the row words (extensions ADR 1107): the compatibility
   *  report reads it (editor ADR 1222). */
  loss?: LossEntry;
}

export interface ProblemEntry extends ProblemDiagnostic {
  /** Owning bundle (manifest id) — attribution + click-to-focus. */
  bundleId: string;
  /** The diagnostics key the bundle published under. */
  key: string;
}

type Listener = () => void;

const composite = (bundleId: string, key: string) => `${bundleId} ${key}`;

const rank = (s: ProblemDiagnostic["severity"]) =>
  s === "error" ? 0 : s === "warning" ? 1 : 2;

/** Stable order: errors first, then by bundle/key/line for a calm list. */
function inOrder(entries: ProblemEntry[]): ProblemEntry[] {
  return entries.sort(
    (a, b) =>
      rank(a.severity) - rank(b.severity) ||
      a.bundleId.localeCompare(b.bundleId) ||
      a.key.localeCompare(b.key) ||
      (a.line ?? 0) - (b.line ?? 0),
  );
}

/** One editor's problems: the `DiagnosticsSink` the editor passes to
 *  `loadBundle`, and what the Problems panel reads. */
export interface ProblemsStore {
  publish(
    bundleId: string,
    key: string,
    diagnostics: ProblemDiagnostic[],
  ): void;
  clear(bundleId: string, key?: string): void;
  subscribe(listener: Listener): () => void;
  snapshot(): ProblemEntry[];
  /** Test/teardown helper — drops every diagnostic. */
  reset(): void;
}

export function createProblemsStore(): ProblemsStore {
  const byBundleKey = new Map<string, ProblemDiagnostic[]>();
  const listeners = new Set<Listener>();
  let snapshot: ProblemEntry[] = [];

  function rebuild(): void {
    const out: ProblemEntry[] = [];
    for (const [composed, diags] of byBundleKey) {
      const sep = composed.indexOf(" ");
      const bundleId = composed.slice(0, sep);
      const key = composed.slice(sep + 1);
      for (const d of diags) out.push({ ...d, bundleId, key });
    }
    snapshot = inOrder(out);
    for (const l of [...listeners]) l();
  }

  return {
    publish(bundleId, key, diagnostics) {
      if (diagnostics.length === 0)
        byBundleKey.delete(composite(bundleId, key));
      else byBundleKey.set(composite(bundleId, key), diagnostics);
      rebuild();
    },
    clear(bundleId, key) {
      if (key !== undefined) {
        byBundleKey.delete(composite(bundleId, key));
      } else {
        const prefix = bundleId + " ";
        for (const k of [...byBundleKey.keys()]) {
          if (k.startsWith(prefix)) byBundleKey.delete(k);
        }
      }
      rebuild();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    snapshot: () => snapshot,
    reset() {
      byBundleKey.clear();
      rebuild();
    },
  };
}

/** The editor's own problems (a face that did not load, a bundle that did
 *  not start): no document raised them, every document shows them. */
const EDITOR_PROBLEMS = scoped("editorProblems", () => createProblemsStore());

/** A document's problems over the editor's (editor ADR 1250, row 58): what
 *  a check or a bundle found in one open document is not said of another. */
const DOCUMENT_PROBLEMS = documentScoped("problems", (scope): ProblemsStore => {
  const own = createProblemsStore();
  const shared = scope.get(EDITOR_PROBLEMS);
  let seen: readonly [ProblemEntry[], ProblemEntry[]] = [[], []];
  let merged: ProblemEntry[] = [];
  return {
    publish: own.publish,
    clear: own.clear,
    reset: own.reset,
    subscribe(listener) {
      const off = [own.subscribe(listener), shared.subscribe(listener)];
      return () => {
        for (const un of off) un();
      };
    },
    snapshot() {
      const now = [own.snapshot(), shared.snapshot()] as const;
      if (now[0] !== seen[0] || now[1] !== seen[1]) {
        seen = now;
        merged = now[1].length === 0 ? now[0] : inOrder([...now[0], ...now[1]]);
      }
      return merged;
    },
  };
});

/** What the editor hands on once for all its documents (the bundles'
 *  `host.diagnostics`): each call addresses the document on screen. */
const ACTIVE_PROBLEMS = scoped("activeProblems", (editor): ProblemsStore => {
  const now = () => editor.get(DOCUMENT_PROBLEMS);
  return {
    publish: (bundleId, key, diagnostics) =>
      now().publish(bundleId, key, diagnostics),
    clear: (bundleId, key) => now().clear(bundleId, key),
    reset: () => now().reset(),
    snapshot: () => now().snapshot(),
    subscribe(listener) {
      let off = now().subscribe(listener);
      const offSwitch = documentSessionsOf(editor).switched.subscribe(() => {
        off();
        off = now().subscribe(listener);
        listener();
      });
      return () => {
        off();
        offSwitch();
      };
    },
  };
});

/** `scope`'s problems: a document's own, or, for the editor's scope, those
 *  of the document on screen at each call. */
export function problemsOf(scope: EditorScope): ProblemsStore {
  return scope.get(
    editorScopeOf(scope) === scope ? ACTIVE_PROBLEMS : DOCUMENT_PROBLEMS,
  );
}

/** The editor's own problems, whichever document is open. */
export function editorProblemsOf(scope: EditorScope): ProblemsStore {
  return scope.get(EDITOR_PROBLEMS);
}

/** The problems of the document this component is drawn for. */
export function useProblems(): ProblemsStore {
  return problemsOf(useEditorScope());
}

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

// The publication's issues, per editor (editor ADR 1223; the UX strategy's
// Concept B, "a visual production health layer"; task DF7). The canvas app
// gathers them from what the engine already reports — missing links and
// low-resolution or RGB images (the links collection), overset stories
// (the stories collection and their frame chains), missing fonts (the
// fonts collection), the last export's preflight findings, and what an
// import could not carry (the compatibility report) — and publishes them
// here; the issue markers draw them on the page, the page overview counts
// them per page, and Publication health lists them with their fixes.
//
// An issue is anchored where it stands: an item (its box on its page), a
// page, or nothing (a missing font is the document's). Activating one
// takes the user there (the camera moves; the view before is kept to
// return to), selects the item, and shows the fixes the engine offers.

import { useSyncExternalStore } from "react";
import type { Camera, ElementId } from "@paged-media/client";

import {
  documentScoped,
  useEditorScope,
  type EditorScope,
} from "./editor-scope";

export type IssueKind =
  | "missing-font"
  | "overset"
  | "low-res"
  | "missing-link"
  | "color-space"
  | "missing-data"
  | "import-loss"
  | "output-standard"
  // Editor ADR 1233 — a design constraint of the document that does not hold.
  | "constraint"
  // Editor ADR 1236 — a requirement of the publication contract not met.
  | "contract";

export type IssueSeverity = "error" | "warning" | "info";

/** One issue of the publication. */
export interface PublicationIssue {
  /** Stable while the issue lasts (kind + what it is on). */
  id: string;
  kind: IssueKind;
  severity: IssueSeverity;
  /** What it is, worded ("Missing link: logo.tif"). */
  label: string;
  /** The page it stands on (its id and 0-based index), when it has one. */
  pageId?: string;
  pageIndex?: number;
  /** The item it stands on, when it has one. */
  element?: ElementId;
  /** The item's box on its page, page-local points `[x, y, w, h]`. */
  box?: readonly [number, number, number, number];
  /** The checks that report it (the brief's 21.06): the live layout
   *  reads, the PDF check of the output job, or both under one issue —
   *  matched by kind of cause and the item it is about. */
  sources?: readonly ("layout" | "pdf")[];
  /** The PDF check's report of it no longer describes the document or the
   *  job (Changed since check): the job needs a recheck. */
  recheck?: boolean;
}

export interface IssuesSnapshot {
  issues: readonly PublicationIssue[];
  /** The issue the user went to last (its fixes show). */
  active: string | null;
  /** The view before the user went to an issue, to return to. */
  returnView: Camera | null;
  /** When the publication's own reads (the `publication` source: links,
   *  overset, fonts, images, import losses) were last placed here, as
   *  `Date.now()`; null before the first. The shelf states it (the
   *  brief's 07.11); job-tied check results are the CheckResult store's
   *  (Direct Layout plan §3, track PN). */
  checkedAt: number | null;
  /** How many times they were placed: a reader that saw an edit after
   *  check `n` knows the result is current again at `n + 1`. */
  checks: number;
}

interface IssuesSlot extends IssuesSnapshot {
  /** Each gatherer's set, by source: the publication's own reads, the
   *  design constraints (ADR 1233), the publication contract (ADR 1236). */
  sources: Map<string, readonly PublicationIssue[]>;
  /** How the app goes to an issue (set by the canvas app). */
  activate: ((issue: PublicationIssue) => void) | null;
  listeners: Set<() => void>;
  snapshot: IssuesSnapshot;
}

const ISSUES = documentScoped("publicationIssues", (): IssuesSlot => ({
  sources: new Map(),
  issues: [],
  active: null,
  returnView: null,
  checkedAt: null,
  checks: 0,
  activate: null,
  listeners: new Set(),
  snapshot: {
    issues: [],
    active: null,
    returnView: null,
    checkedAt: null,
    checks: 0,
  },
}));

/** The source of the publication's own reads (the default source). */
export const PUBLICATION_SOURCE = "publication";

function emit(slot: IssuesSlot): void {
  slot.snapshot = {
    issues: slot.issues,
    active: slot.active,
    returnView: slot.returnView,
    checkedAt: slot.checkedAt,
    checks: slot.checks,
  };
  for (const l of [...slot.listeners]) l();
}

/** A gatherer publishes the issues it found (replacing its last set; the
 *  other gatherers' sets stay). The set the markers, the overview and the
 *  list read is every source's, in the order the sources first published. */
export function setPublicationIssues(
  scope: EditorScope,
  issues: readonly PublicationIssue[],
  source = PUBLICATION_SOURCE,
): void {
  const slot = scope.get(ISSUES);
  slot.sources.set(source, issues);
  if (source === PUBLICATION_SOURCE) {
    slot.checkedAt = Date.now();
    slot.checks += 1;
  }
  slot.issues = [...slot.sources.values()].flat();
  if (slot.active && !issues.some((i) => i.id === slot.active))
    slot.active = null;
  emit(slot);
}

/** How the app goes to an issue (navigate, select, show its fixes). */
export function setIssueActivator(
  scope: EditorScope,
  activate: ((issue: PublicationIssue) => void) | null,
): void {
  scope.get(ISSUES).activate = activate;
}

/** Go to `issue` (a marker's or a list row's click). */
export function activateIssue(
  scope: EditorScope,
  issue: PublicationIssue,
): void {
  const slot = scope.get(ISSUES);
  slot.active = issue.id;
  emit(slot);
  slot.activate?.(issue);
}

/** Keep the view the user left for an issue (the first one only: going
 *  from issue to issue returns to where the user started). */
export function rememberReturnView(scope: EditorScope, view: Camera): void {
  const slot = scope.get(ISSUES);
  if (slot.returnView) return;
  slot.returnView = view;
  emit(slot);
}

/** Take the kept view (the return button), clearing it. */
export function takeReturnView(scope: EditorScope): Camera | null {
  const slot = scope.get(ISSUES);
  const view = slot.returnView;
  slot.returnView = null;
  slot.active = null;
  emit(slot);
  return view;
}

export function publicationIssuesOf(scope: EditorScope): IssuesSnapshot {
  return scope.get(ISSUES).snapshot;
}

/** This editor's issues, re-read when they change. */
export function usePublicationIssues(): IssuesSnapshot {
  const slot = useEditorScope().get(ISSUES);
  return useSyncExternalStore(
    (l) => {
      slot.listeners.add(l);
      return () => {
        slot.listeners.delete(l);
      };
    },
    () => slot.snapshot,
    () => slot.snapshot,
  );
}

const rank = (s: IssueSeverity) =>
  s === "error" ? 0 : s === "warning" ? 1 : 2;

/** Issues per page index, for the page overview: the worst first. */
export function issuesByPage(
  issues: readonly PublicationIssue[],
): Map<number, PublicationIssue[]> {
  const out = new Map<number, PublicationIssue[]>();
  for (const i of issues) {
    if (i.pageIndex === undefined || i.pageIndex < 0) continue;
    const list = out.get(i.pageIndex) ?? [];
    list.push(i);
    out.set(i.pageIndex, list);
  }
  for (const list of out.values())
    list.sort((a, b) => rank(a.severity) - rank(b.severity));
  return out;
}

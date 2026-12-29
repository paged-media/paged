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

// The design constraints, measured continuously (editor ADR 1233): when the
// document changes (an edit, an undo, a gesture's commit, a load), after a
// short pause, the engine measures them (the lookup `constraints`, engine
// ADR 1533). One that does not hold joins the publication's issues (editor
// ADR 1223), where its fix waits for the user. Mounted once, by the canvas
// app.

import { useEffect, useState } from "react";

import {
  changesTheDocument,
  type CanvasClient,
  type ConstraintResult,
  type ElementId,
} from "@paged-media/client";
import {
  setPublicationIssues,
  useCanvasClient,
  useDocument,
  useDocumentMeta,
  useEditorScope,
  type EditorScope,
  type PublicationIssue,
} from "@paged-media/shell";

import { issueLabel } from "./describe";
import { constraintsOfMeta, type Constraint } from "./model";
import { constraintStateOf, setConstraintState } from "./store";

/** The pause after the last change before measuring, ms. */
export const CONSTRAINT_DEBOUNCE_MS = 150;

/** The issue source name in the publication's issue set. */
export const CONSTRAINT_ISSUES = "constraints";

/** The id of a constraint's issue. */
export const constraintIssueId = (id: string): string => `constraint:${id}`;

/** The issues of the constraints that do not hold, or cannot be measured
 *  because an item they name is gone. */
export function constraintIssues(
  constraints: readonly Constraint[],
  results: ReadonlyMap<string, ConstraintResult>,
  pageIndex: (pageId: string) => number,
  len?: (pt: number) => string,
): PublicationIssue[] {
  const out: PublicationIssue[] = [];
  for (const c of constraints) {
    const r = results.get(c.id);
    if (!r) continue;
    const broken = r.status === "broken";
    const gone = r.status === "unknown" && r.reason === "missing-member";
    if (!broken && !gone) continue;
    const at = r.boxes.find((b) => b) ?? null;
    const element = c.members.find((_, i) => r.boxes[i]) as
      ElementId | undefined;
    const issue: PublicationIssue = {
      id: constraintIssueId(c.id),
      kind: "constraint",
      severity: broken ? "warning" : "info",
      label: issueLabel(c, r, len),
    };
    if (at && element) {
      issue.element = element;
      issue.pageId = at.pageId;
      issue.pageIndex = pageIndex(at.pageId);
      issue.box = at.box;
    }
    out.push(issue);
  }
  return out;
}

/** Have the engine measure the document's constraints, and publish what it
 *  found and the issues. `live` false drops an answer that came too late. */
export async function runConstraintPass(
  scope: EditorScope,
  client: Pick<CanvasClient, "lookup">,
  constraints: readonly Constraint[],
  pageIds: readonly string[],
  live: () => boolean,
): Promise<void> {
  let measured: readonly ConstraintResult[] = [];
  if (constraints.length > 0) {
    const { results } = constraintStateOf(scope);
    setConstraintState(scope, { constraints, results, pending: true });
    const reply = await client.lookup({ kind: "constraints" });
    if (!live()) return;
    if (reply.kind === "constraints") measured = reply.answer;
  }
  const results = new Map(measured.map((r) => [r.id, r]));
  setConstraintState(scope, { constraints, results, pending: false });
  setPublicationIssues(
    scope,
    constraintIssues(constraints, results, (id) => pageIds.indexOf(id)),
    CONSTRAINT_ISSUES,
  );
}

/** Measure this editor's design constraints whenever the document changes. */
export function useDesignConstraintsSource(): void {
  const scope = useEditorScope();
  const client = useCanvasClient();
  const meta = useDocumentMeta();
  const { handle } = useDocument();
  // The inputs as data: the effect runs again when one of them changes.
  const inputs = JSON.stringify({
    constraints: constraintsOfMeta(meta),
    pageIds: (handle?.pageIds ?? []).map(String),
  });
  const [revision, setRevision] = useState(0);
  useEffect(
    () =>
      client.subscribe((msg) => {
        if (changesTheDocument(msg)) setRevision((n) => n + 1);
      }),
    [client],
  );
  useEffect(() => {
    let live = true;
    const timer = setTimeout(() => {
      const { constraints, pageIds } = JSON.parse(inputs) as {
        constraints: Constraint[];
        pageIds: string[];
      };
      void runConstraintPass(scope, client, constraints, pageIds, () => live);
    }, CONSTRAINT_DEBOUNCE_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [inputs, revision, client, scope]);
}

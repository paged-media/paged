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

// The Design constraints panel (editor ADR 1233): the document's
// constraints, each with whether it holds and by how much it misses, the
// items it names one click away, and Remove (one undo step). A constraint
// that does not hold is also one of the publication's issues, where its
// suggested fix is offered; this panel is where constraints are kept.
//
// Direct Layout 21.02 (ADR 1248): with items selected, the constraints that
// name them come first (Selection · All rules) and the rest are counted; a
// broken constraint shows its repair (constraint-repair.tsx), previewed on
// the page from the keyboard, dismissed with Escape, applied as one undo
// step.

import { useEffect, useState } from "react";

import {
  activateIssue,
  itemKey,
  operationFeedbackOf,
  useEditorScope,
  useEscapeHandler,
  usePaged,
  usePublicationIssues,
} from "@paged-media/shell";
import { color, font, Segment } from "@paged-media/panel-kit";
import { defineMessages, useStrings } from "@paged-media/strings";
import { formatLength, useDocumentUnit } from "@paged-media/ui";

import {
  openAddConstraint,
  removeConstraint,
} from "../../constraints/add-constraint";
import { constraintTitle, resultText } from "../../constraints/describe";
import { constraintIssueId } from "../../constraints/source";
import {
  fixPreviewOf,
  setFixPreview,
  useConstraintState,
  useFixPreview,
} from "../../constraints/store";
import { revealItems } from "../../issues/reveal-targets";
import { ConstraintRepair, repairPreviewId } from "./constraint-repair";
import { useObjectNames } from "./object-names";

const M = defineMessages("app.constraintsPanel", {
  empty:
    "No constraints yet. Select items and choose Add constraint… from the context menu or the Object menu.",
  add: "Add constraint…",
  addTitle: "Make a constraint from the selection",
  intro:
    "Rules this document keeps. Paged checks them as you work and suggests fixes; it never moves anything by itself.",
  select: "Select",
  remove: "Remove",
  removeAction: "remove the constraint",
  removed: "Constraint removed",
  refused: "the engine refused the change",
  checking: "Checking…",
  goTo: "Go to it and see the fix",
  show: "Show",
  forSelection: "Selection",
  allRules: "All rules",
  noneForSelection: "No constraint names the selection.",
  others:
    "{count, plural, one {Other rules · # holds} other {Other rules · # hold}}",
  othersBroken:
    "{count, plural, one {Other rules · # holds, {broken} broken} other {Other rules · # hold, {broken} broken}}",
});

const DOT = {
  holds: "var(--status-ok, #16a34a)",
  broken: "var(--status-review)",
  unknown: "var(--pg-muted-fg)",
} as const;

export function ConstraintsPanel() {
  const strings = useStrings();
  const unit = useDocumentUnit();
  const len = (pt: number) => formatLength(pt, unit);
  const scope = useEditorScope();
  const paged = usePaged();
  const { constraints, results, pending } = useConstraintState();
  const { issues } = usePublicationIssues();
  const selection = paged.selection.elementSelection;
  const preview = useFixPreview();
  // Selection first: with items selected, the constraints that name them
  // (the user's choice of All rules kept until the selection empties).
  const [all, setAll] = useState(false);
  const selected = new Set(selection.map(itemKey));
  const names = (c: (typeof constraints)[number]) =>
    c.members.some((m) => selected.has(itemKey(m)));
  const bySelection = selection.length > 0 && !all;
  const shown = bySelection ? constraints.filter(names) : constraints;
  const rest = bySelection ? constraints.filter((c) => !names(c)) : [];
  const restBroken = rest.filter(
    (c) => results.get(c.id)?.status === "broken",
  ).length;
  const objectNames = useObjectNames(
    shown.flatMap((c) => (results.get(c.id)?.fix ? c.members : [])),
  );
  // A repair previewed from this panel: Escape dismisses it, writing
  // nothing (the "transient" tier, after a focused field's own Escape).
  const ownPreview =
    preview !== null &&
    constraints.some((c) => repairPreviewId(c) === preview.id);
  useEscapeHandler({
    id: "paged.constraints.repairPreview",
    tier: "transient",
    enabled: ownPreview,
    isActive: () => {
      const p = fixPreviewOf(scope);
      return p !== null && constraints.some((c) => repairPreviewId(c) === p.id);
    },
    resolve: () => setFixPreview(scope, null),
  });
  // Closing the panel takes its preview with it.
  useEffect(
    () => () => {
      const p = fixPreviewOf(scope);
      if (p?.id.startsWith(constraintIssueId(""))) setFixPreview(scope, null);
    },
    [scope],
  );
  const remove = (id: string) => {
    void removeConstraint(paged, id).then((ok) => {
      const feedback = operationFeedbackOf(scope);
      if (ok)
        feedback.report({
          action: strings.t(M.removeAction),
          outcome: "success",
          title: strings.t(M.removed),
          source: "paged.constraints",
          key: "paged.constraints|remove",
        });
      else
        feedback.report({
          action: strings.t(M.removeAction),
          outcome: "blocked",
          reason: strings.t(M.refused),
          document: "unchanged",
          source: "paged.constraints",
        });
    });
  };
  return (
    <div
      data-constraints-panel=""
      data-constraints-pending={pending ? "true" : undefined}
      style={{ padding: 12, font: `12px ${font.sans}`, color: "var(--pg-fg)" }}
    >
      <p style={{ margin: "0 0 8px", color: "var(--pg-muted-fg)" }}>
        {strings.t(M.intro)}
      </p>
      <button
        type="button"
        data-constraints-add=""
        title={strings.t(M.addTitle)}
        disabled={selection.length === 0}
        onClick={() => openAddConstraint(scope, selection)}
        style={buttonStyle}
      >
        {strings.t(M.add)}
      </button>
      {selection.length > 0 && constraints.length > 0 ? (
        <div
          role="group"
          aria-label={strings.t(M.show)}
          data-constraints-scope={bySelection ? "selection" : "all"}
          style={{ display: "flex", gap: 0, marginTop: 8 }}
        >
          <Segment
            pressed={bySelection}
            onClick={() => setAll(false)}
            data-constraints-scope-option="selection"
            style={segmentStyle}
          >
            {strings.t(M.forSelection)}
          </Segment>
          <Segment
            pressed={!bySelection}
            onClick={() => setAll(true)}
            data-constraints-scope-option="all"
            style={segmentStyle}
          >
            {strings.t(M.allRules)}
          </Segment>
        </div>
      ) : null}
      {constraints.length === 0 ? (
        <p
          data-constraints-empty=""
          style={{ margin: "10px 0 0", color: "var(--pg-muted-fg)" }}
        >
          {strings.t(M.empty)}
        </p>
      ) : shown.length === 0 ? (
        <p
          data-constraints-none-selected=""
          style={{ margin: "10px 0 0", color: "var(--pg-muted-fg)" }}
        >
          {strings.t(M.noneForSelection)}
        </p>
      ) : (
        <ul style={{ listStyle: "none", margin: "10px 0 0", padding: 0 }}>
          {shown.map((c) => {
            const r = results.get(c.id);
            const status = r?.status ?? "unknown";
            const issue = issues.find((i) => i.id === constraintIssueId(c.id));
            return (
              <li
                key={c.id}
                data-constraint-row={c.id}
                data-constraint-kind={c.kind}
                data-constraint-status={r ? status : "pending"}
                style={{
                  padding: "6px 0",
                  borderTop: `1px solid ${color.border}`,
                  display: "grid",
                  gap: 3,
                }}
              >
                <div
                  style={{ display: "flex", alignItems: "baseline", gap: 8 }}
                >
                  <span
                    aria-hidden
                    style={{
                      width: 7,
                      height: 7,
                      borderRadius: "50%",
                      flex: "none",
                      background: DOT[status],
                    }}
                  />
                  {issue ? (
                    <button
                      type="button"
                      data-constraint-go=""
                      title={strings.t(M.goTo)}
                      onClick={() => activateIssue(scope, issue)}
                      style={linkStyle}
                    >
                      {constraintTitle(c, len)}
                    </button>
                  ) : (
                    <span style={{ flex: 1 }}>{constraintTitle(c, len)}</span>
                  )}
                </div>
                <span
                  data-constraint-state=""
                  style={{ paddingLeft: 15, color: "var(--pg-muted-fg)" }}
                >
                  {r ? resultText(r, len) : strings.t(M.checking)}
                </span>
                {r && r.status === "broken" ? (
                  <ConstraintRepair c={c} r={r} names={objectNames} len={len} />
                ) : null}
                <div style={{ display: "flex", gap: 6, paddingLeft: 15 }}>
                  <button
                    type="button"
                    data-constraint-select=""
                    onClick={() =>
                      void revealItems(
                        paged,
                        {
                          invoke: (id, p) =>
                            paged.registries.commands.invoke(id, p),
                        },
                        c.members,
                      )
                    }
                    style={buttonStyle}
                  >
                    {strings.t(M.select)}
                  </button>
                  <button
                    type="button"
                    data-constraint-remove=""
                    onClick={() => remove(c.id)}
                    style={buttonStyle}
                  >
                    {strings.t(M.remove)}
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {rest.length > 0 ? (
        <p
          data-constraints-others={rest.length}
          style={{ margin: "8px 0 0", color: "var(--pg-muted-fg)" }}
        >
          {restBroken > 0
            ? strings.t(M.othersBroken, {
                count: rest.length - restBroken,
                broken: restBroken,
              })
            : strings.t(M.others, { count: rest.length })}
        </p>
      ) : null}
    </div>
  );
}

const buttonStyle: React.CSSProperties = {
  font: `11px ${font.sans}`,
  cursor: "pointer",
  background: "transparent",
  color: "var(--pg-fg)",
  border: `1px solid ${color.border}`,
  borderRadius: 4,
  padding: "2px 8px",
};

const segmentStyle: React.CSSProperties = {
  ...buttonStyle,
  borderRadius: 0,
};

const linkStyle: React.CSSProperties = {
  flex: 1,
  border: "none",
  background: "transparent",
  padding: 0,
  font: "inherit",
  color: "var(--pg-primary)",
  cursor: "pointer",
  textAlign: "left",
};

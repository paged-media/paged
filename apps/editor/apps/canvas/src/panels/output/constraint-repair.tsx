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

// Direct Layout 21.02 (editor ADR 1233, amended by ADR 1248): a broken
// constraint's repair, in the panel. The items it relates come first —
// the reference and what would move, by name — with the measured deviation
// (the actual edge against the target), what the repair will do, a
// preview of it on the page that a keyboard reaches and Escape dismisses
// without writing, and Apply repair: one batch, one undo step. The panel
// still never moves anything by itself.

import {
  itemKey,
  kindWords,
  operationFeedbackOf,
  useEditorScope,
  usePaged,
} from "@paged-media/shell";
import type { ElementId } from "@paged-media/client";
import { color, font } from "@paged-media/panel-kit";
import { defineMessages, useStrings } from "@paged-media/strings";

import { moveFixWords } from "../../constraints/describe";
import { edgeValue, type ConstraintResult } from "../../constraints/evaluate";
import { applyMoveFix } from "../../constraints/fixes";
import type { Constraint } from "../../constraints/model";
import { constraintIssueId } from "../../constraints/source";
import { setFixPreview, useFixPreview } from "../../constraints/store";

const M = defineMessages("app.constraintRepair", {
  reference: "Reference",
  move: "Move",
  actual: "Actual {value}",
  target: "Target {value}",
  preview: "Preview repair on the page",
  dismiss: "Dismiss",
  apply: "Apply repair",
  applyAction: "repair the constraint",
  applied: "Constraint repaired",
  refused: "the engine refused the repair",
});

/** The preview id a constraint's repair shows under: its issue's, so the
 *  issue's own fix preview and the panel's are the same preview. */
export const repairPreviewId = (c: Pick<Constraint, "id">) =>
  constraintIssueId(c.id);

/** The deviation an align repair corrects: the first moved item's edge
 *  and the reference's. Null for another kind, or a baseline. */
function alignDeviation(
  c: Constraint,
  r: ConstraintResult,
  first: ElementId,
): { actual: number; target: number } | null {
  if (c.kind !== "align" || r.measure?.kind !== "align") return null;
  const edge = c.params.edge;
  const ref = r.boxes[0];
  if (!edge || edge === "baseline" || !ref) return null;
  const at = c.members.findIndex((m) => itemKey(m) === itemKey(first));
  if (at < 1) return null;
  const target = edgeValue(ref.box, edge);
  return { actual: target + r.measure.offsets[at]!, target };
}

export function ConstraintRepair({
  c,
  r,
  names,
  len,
}: {
  c: Constraint;
  r: ConstraintResult;
  names: ReadonlyMap<string, string>;
  len: (pt: number) => string;
}) {
  const strings = useStrings();
  const scope = useEditorScope();
  const paged = usePaged();
  const shown = useFixPreview();
  const plan = r.fix?.kind === "move" ? r.fix : null;
  if (!plan || plan.moves.length === 0) return null;
  const id = repairPreviewId(c);
  const previewing = shown?.id === id;
  const nameOf = (item: ElementId) =>
    names.get(itemKey(item)) ?? kindWords(strings, item);
  const moved = plan.moves.map((m) => nameOf(m.member));
  const deviation = alignDeviation(c, r, plan.moves[0]!.member);
  const words = moveFixWords(c, plan, len);

  const togglePreview = () =>
    setFixPreview(scope, previewing ? null : { id, ghosts: plan.ghosts });
  const apply = () => {
    setFixPreview(scope, null);
    void applyMoveFix(paged, plan).then((ok) => {
      const feedback = operationFeedbackOf(scope);
      if (ok)
        feedback.report({
          action: strings.t(M.applyAction),
          outcome: "success",
          title: strings.t(M.applied),
          source: "paged.constraints",
          key: "paged.constraints|repair",
        });
      else
        feedback.report({
          action: strings.t(M.applyAction),
          outcome: "blocked",
          reason: strings.t(M.refused),
          document: "unchanged",
          source: "paged.constraints",
        });
    });
  };

  return (
    <div
      data-constraint-repair={c.id}
      data-repair-previewing={previewing ? "true" : "false"}
      style={{
        display: "grid",
        gap: 4,
        margin: "2px 0 0 15px",
        padding: "6px 8px",
        border: `1px solid ${color.border}`,
        borderRadius: 4,
      }}
    >
      <div style={rowStyle} data-repair-reference="">
        <span style={labelStyle}>{strings.t(M.reference)}</span>
        <span>{nameOf(c.members[0]!)}</span>
      </div>
      <div style={rowStyle} data-repair-moves="">
        <span style={labelStyle}>{strings.t(M.move)}</span>
        <span>{moved.join(", ")}</span>
      </div>
      {deviation ? (
        <div style={rowStyle} data-repair-deviation="">
          <span className="pg-value" data-repair-actual="">
            {strings.t(M.actual, { value: len(deviation.actual) })}
          </span>
          <span className="pg-value" data-repair-target="">
            {strings.t(M.target, { value: len(deviation.target) })}
          </span>
        </div>
      ) : null}
      <span style={{ color: "var(--pg-muted-fg)" }} data-repair-words="">
        {words.preview}
      </span>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
        <button
          type="button"
          aria-pressed={previewing}
          data-repair-preview=""
          onClick={togglePreview}
          style={buttonStyle}
        >
          {strings.t(M.preview)}
        </button>
        {previewing ? (
          <button
            type="button"
            data-repair-dismiss=""
            onClick={() => setFixPreview(scope, null)}
            style={buttonStyle}
          >
            {strings.t(M.dismiss)}
          </button>
        ) : null}
        <button
          type="button"
          data-repair-apply=""
          onClick={apply}
          style={{
            ...buttonStyle,
            background: "var(--pg-primary)",
            color: "var(--pg-primary-fg, #fff)",
            borderColor: "var(--pg-primary)",
          }}
        >
          {strings.t(M.apply)}
        </button>
      </div>
    </div>
  );
}

const rowStyle: React.CSSProperties = {
  display: "flex",
  justifyContent: "space-between",
  gap: 8,
};

const labelStyle: React.CSSProperties = { color: "var(--pg-muted-fg)" };

const buttonStyle: React.CSSProperties = {
  font: `11px ${font.sans}`,
  cursor: "pointer",
  background: "transparent",
  color: "var(--pg-fg)",
  border: `1px solid ${color.border}`,
  borderRadius: 4,
  padding: "2px 8px",
};

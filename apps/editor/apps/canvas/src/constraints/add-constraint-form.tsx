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

// The form of Object ▸ Constraints ▸ Add constraint… (add-constraint.tsx
// holds the door and loads this with the first use, or in the background
// once the editor is up).

import { useState } from "react";
import type { CSSProperties } from "react";

import {
  ModalDialog,
  ModalDialogTitle,
  operationFeedbackOf,
  useEditorScope,
  useEscapeHandler,
  usePaged,
  useScoped,
} from "@paged-media/shell";
import {
  formatLength,
  KitSelect,
  NumericField,
  useDocumentUnit,
} from "@paged-media/ui";
import { color, radius } from "@paged-media/panel-kit";
import { useStrings } from "@paged-media/strings";

import { constraintTitle, edgeLabel, kindLabel, marginLabel } from "./describe";
import {
  kindsFor,
  type AlignEdge,
  type ConstraintKind,
  type ConstraintParams,
  type MarginEdge,
} from "./model";
import { Draft, M, OPEN, addConstraint } from "./add-constraint";

const ALIGN_EDGES: AlignEdge[] = [
  "left",
  "right",
  "top",
  "bottom",
  "centerX",
  "centerY",
  "baseline",
];

const MARGIN_EDGES: MarginEdge[] = [
  "outer",
  "inner",
  "left",
  "right",
  "top",
  "bottom",
];

export default function AddConstraintForm({ draft }: { draft: Draft }) {
  const strings = useStrings();
  const unit = useDocumentUnit();
  const scope = useEditorScope();
  const paged = usePaged();
  const store = useScoped(OPEN);
  const kinds = kindsFor(draft.members);
  const [kind, setKind] = useState<ConstraintKind>(kinds[0] ?? "margin");
  const [edge, setEdge] = useState<AlignEdge>("left");
  const [margin, setMargin] = useState<MarginEdge>("outer");
  const [axis, setAxis] = useState<"horizontal" | "vertical">("horizontal");
  const [lines, setLines] = useState(3);
  const [gap, setGap] = useState(12);
  const [busy, setBusy] = useState(false);
  const close = () => store.set(null);
  useEscapeHandler({
    id: "paged.addConstraintDialog",
    tier: "modal",
    isActive: () => true,
    resolve: () => close(),
  });
  const allText = draft.members.every((m) => m.kind === "textFrame");
  const params = (): ConstraintParams => {
    switch (kind) {
      case "align":
        return { edge };
      case "margin":
        return { margin };
      case "equal-spacing":
        return { axis };
      case "max-lines":
        return { lines };
      case "min-gap":
        return { gap };
      case "fits":
        return {};
    }
  };
  const submit = () => {
    if (busy) return;
    setBusy(true);
    const constraint = { kind, members: draft.members, params: params() };
    void addConstraint(paged, constraint).then((result) => {
      setBusy(false);
      const feedback = operationFeedbackOf(scope);
      if (result.ok) {
        close();
        feedback.report({
          action: strings.t(M.addAction),
          outcome: "success",
          title: strings.t(M.added, {
            title: constraintTitle(result.constraint, (pt) =>
              formatLength(pt, unit),
            ),
          }),
          source: "paged.constraints",
          key: "paged.constraints|add",
        });
      } else
        feedback.report({
          action: strings.t(M.addAction),
          outcome: "blocked",
          reason: result.reason,
          document: "unchanged",
          channel: "inline",
          source: "paged.constraints",
        });
    });
  };
  return (
    <ModalDialog
      onClose={close}
      dismissOnOutside
      data-add-constraint-dialog=""
      style={dialogStyle}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
        style={{ display: "grid", gap: 10 }}
      >
        <ModalDialogTitle id="add-constraint-title" style={titleStyle}>
          {strings.t(M.title)}
        </ModalDialogTitle>
        <p style={mutedStyle}>
          {strings.t(M.forItems, { count: draft.members.length })}
        </p>
        <label style={rowStyle}>
          <span>{strings.t(M.kind)}</span>
          <KitSelect
            data-add-constraint-kind=""
            value={kind}
            onChange={(e) => setKind(e.target.value as ConstraintKind)}
          >
            {kinds.map((k) => (
              <option key={k} value={k}>
                {kindLabel(k)}
              </option>
            ))}
          </KitSelect>
        </label>
        {kind === "align" && (
          <label style={rowStyle}>
            <span>{strings.t(M.edge)}</span>
            <KitSelect
              data-add-constraint-edge=""
              value={edge}
              onChange={(e) => setEdge(e.target.value as AlignEdge)}
            >
              {ALIGN_EDGES.filter((x) => x !== "baseline" || allText).map(
                (x) => (
                  <option key={x} value={x}>
                    {edgeLabel(x)}
                  </option>
                ),
              )}
            </KitSelect>
          </label>
        )}
        {kind === "margin" && (
          <label style={rowStyle}>
            <span>{strings.t(M.margin)}</span>
            <KitSelect
              data-add-constraint-margin=""
              value={margin}
              onChange={(e) => setMargin(e.target.value as MarginEdge)}
            >
              {MARGIN_EDGES.map((x) => (
                <option key={x} value={x}>
                  {marginLabel(x)}
                </option>
              ))}
            </KitSelect>
          </label>
        )}
        {kind === "equal-spacing" && (
          <label style={rowStyle}>
            <span>{strings.t(M.axis)}</span>
            <KitSelect
              data-add-constraint-axis=""
              value={axis}
              onChange={(e) =>
                setAxis(e.target.value as "horizontal" | "vertical")
              }
            >
              <option value="horizontal">{strings.t(M.across)}</option>
              <option value="vertical">{strings.t(M.down)}</option>
            </KitSelect>
          </label>
        )}
        {kind === "max-lines" && (
          <div style={rowStyle} data-add-constraint-lines="">
            <span>{strings.t(M.lines)}</span>
            <NumericField
              value={lines}
              min={1}
              max={999}
              precision={0}
              onCommit={(v) => setLines(Math.max(1, Math.round(v)))}
            />
          </div>
        )}
        {kind === "min-gap" && (
          <div style={rowStyle} data-add-constraint-gap="">
            <span>{strings.t(M.gap)}</span>
            <NumericField
              value={gap}
              length
              min={0}
              onCommit={(v) => setGap(Math.max(0, v))}
            />
          </div>
        )}
        <p data-add-constraint-note="" style={mutedStyle}>
          {strings.t(M.note)}
        </p>
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
          <button
            type="button"
            data-add-constraint-cancel=""
            onClick={close}
            style={buttonStyle}
          >
            {strings.t(M.cancel)}
          </button>
          <button
            type="submit"
            data-add-constraint-confirm=""
            disabled={busy || kinds.length === 0}
            style={{ ...buttonStyle, ...primaryStyle }}
          >
            {strings.t(M.add)}
          </button>
        </div>
      </form>
    </ModalDialog>
  );
}

const dialogStyle: CSSProperties = {
  width: "min(400px, 92vw)",
  padding: 16,
  borderRadius: radius.lg,
  border: `1px solid ${color.border}`,
  background: color.elevated,
  color: color.fg,
  boxShadow: "0 16px 48px rgba(0,0,0,0.5)",
  fontSize: 12,
};

const titleStyle: CSSProperties = { margin: 0, fontSize: 14, fontWeight: 600 };

const mutedStyle: CSSProperties = {
  margin: 0,
  color: color.mutedFg,
  fontSize: 11,
};

const rowStyle: CSSProperties = {
  display: "grid",
  gridTemplateColumns: "88px 1fr",
  alignItems: "center",
  gap: 8,
};

const buttonStyle: CSSProperties = {
  padding: "4px 12px",
  borderRadius: radius.sm,
  border: `1px solid ${color.border}`,
  background: color.bg,
  color: color.fg,
  fontSize: 12,
  cursor: "pointer",
};

const primaryStyle: CSSProperties = {
  background: "var(--pg-primary)",
  borderColor: "var(--pg-primary)",
  color: "var(--pg-primary-fg, white)",
};

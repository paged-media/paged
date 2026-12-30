/*
 * This file is part of paged (https://paged.media).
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

// Direct Layout 30.01 — the six steps of data ADR 566 on the Data layout's
// bar, which has the width a narrow dock lacks: each step with where it
// stands, the one to do next marked; choosing one opens the data workspace
// at it. Where the bar is short the group draws its compact form, one step
// selector (the step to do next, the previous and the next), the way the
// workspace collapses its tabs in a narrow dock (`panels/step-selector.tsx`).

import type { ControlProps } from "@paged-media/plugin-api";
import { useStrings } from "@paged-media/strings";
import type { ComponentType, CSSProperties, ReactElement } from "react";

import { WORKFLOW } from "../messages";
import { useSessionSnapshot } from "../panels/use-session";
import type { DataSourceSession, SessionState } from "../session";
import {
  WORKFLOW_STEPS,
  workflowStates,
  type WorkflowStepId,
  type WorkflowStepState,
} from "../workflow";
import { BAR } from "./messages";

/** The width the compact form needs (one selector and two arrows). */
export const STEPS_COMPACT_WIDTH = 220;

/** Each step's state, read from the session's state as the bar reads it. */
export function barStepStates(
  st: SessionState,
): Record<WorkflowStepId, WorkflowStepState> {
  const output =
    st.output && st.queries.includes(st.output)
      ? st.output
      : (st.queries[0] ?? null);
  return workflowStates({
    sources: st.sources.length,
    records: output ? (st.records?.[output] ?? 0) : 0,
    bindings: st.bindings.length,
    previewed: output !== null && st.preview?.[output] !== undefined,
    problems: null,
    published: false,
  });
}

/** The step to do next (else the last): its index. */
function nextIndex(states: Record<WorkflowStepId, WorkflowStepState>): number {
  const i = WORKFLOW_STEPS.findIndex(
    (s) => states[s] === "current" || states[s] === "attention",
  );
  return i < 0 ? WORKFLOW_STEPS.length - 1 : i;
}

export function makeStepsControl(
  session: DataSourceSession,
  showStep: (step: WorkflowStepId) => void,
): ComponentType<ControlProps> {
  function Steps({ compact }: ControlProps): ReactElement {
    const { t } = useStrings();
    const [snapshot] = useSessionSnapshot(session);
    const states = barStepStates(snapshot);
    const total = WORKFLOW_STEPS.length;
    const at = nextIndex(states);
    if (compact) {
      const step = WORKFLOW_STEPS[at]!;
      const go = (i: number) =>
        showStep(WORKFLOW_STEPS[Math.max(0, Math.min(total - 1, i))]!);
      return (
        <span style={row} data-data-bar-steps="selector">
          <button
            type="button"
            aria-label={t(BAR.previousStep)}
            disabled={at === 0}
            onClick={() => go(at - 1)}
            className="pg-outline-button pg-square-button"
          >
            ‹
          </button>
          <button
            type="button"
            data-data-bar-step={step}
            data-state={states[step]}
            title={t(BAR.stepTitle, {
              n: at + 1,
              total,
              step: t(WORKFLOW[step]),
            })}
            onClick={() => showStep(step)}
            className="pg-outline-button"
          >
            {t(BAR.stepNamed, { n: at + 1, total, step: t(WORKFLOW[step]) })}
          </button>
          <button
            type="button"
            aria-label={t(BAR.nextStep)}
            disabled={at === total - 1}
            onClick={() => go(at + 1)}
            className="pg-outline-button pg-square-button"
          >
            ›
          </button>
        </span>
      );
    }
    return (
      <span
        style={row}
        role="group"
        aria-label={t(BAR.steps)}
        data-data-bar-steps="all"
      >
        {WORKFLOW_STEPS.map((step, i) => (
          <button
            key={step}
            type="button"
            data-data-bar-step={step}
            data-state={states[step]}
            aria-current={i === at ? "step" : undefined}
            title={t(BAR.stepTitle, {
              n: i + 1,
              total,
              step: t(WORKFLOW[step]),
            })}
            onClick={() => showStep(step)}
            style={i === at ? current : button}
          >
            {states[step] === "done" ? "✓ " : `${i + 1} `}
            {t(WORKFLOW[step])}
          </button>
        ))}
      </span>
    );
  }
  return Steps;
}

const row: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: 4,
};

const button: CSSProperties = {
  height: 26,
  padding: "0 8px",
  border: "1px solid var(--chrome-divider, var(--pg-border))",
  borderRadius: "var(--radius-sm, 4px)",
  background: "transparent",
  color: "var(--pg-fg)",
  fontSize: "var(--dock-text, 14px)",
  cursor: "pointer",
  whiteSpace: "nowrap",
};

const current: CSSProperties = {
  ...button,
  borderColor: "var(--pg-accent)",
  fontWeight: 600,
};

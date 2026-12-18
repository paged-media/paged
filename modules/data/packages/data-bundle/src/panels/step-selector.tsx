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

// The data workspace's steps in a narrow dock (Direct Layout 30.01): one
// step selector in place of the six tabs. It names the step shown and where
// it stands ("Step · 2 of 6"), moves to the previous or next step, and picks
// any step directly. The six tabs come back when the panel is wide enough.

import type { CSSProperties, ReactElement } from "react";

import { FieldSelect } from "@paged-media/panel-kit";
import { useStrings } from "@paged-media/strings";

import { WORKFLOW } from "../messages";
import {
  WORKFLOW_STEPS,
  type WorkflowStepId,
  type WorkflowStepState,
} from "../workflow";

/** Below this content width (CSS px) the six steps do not fit one row: the
 *  workspace shows the step selector. */
export const STEPS_MIN_WIDTH = 560;

/** Whether a workspace `width` wide shows the step selector (null: not
 *  measured, the tabs). */
export function compactSteps(width: number | null): boolean {
  return width !== null && width < STEPS_MIN_WIDTH;
}

const LABEL = {
  connect: WORKFLOW.connect,
  records: WORKFLOW.records,
  bind: WORKFLOW.bind,
  preview: WORKFLOW.preview,
  validate: WORKFLOW.validate,
  publish: WORKFLOW.publish,
} as const;

const STATE = {
  done: WORKFLOW.stateDone,
  current: WORKFLOW.stateCurrent,
  todo: null,
  attention: WORKFLOW.stateAttention,
} as const;

export function StepSelector({
  states,
  selected,
  onGo,
  id,
}: {
  states: Record<WorkflowStepId, WorkflowStepState>;
  selected: WorkflowStepId;
  onGo(step: WorkflowStepId): void;
  /** The selector's id (the step body names it as its label). */
  id?: string;
}): ReactElement {
  const { t } = useStrings();
  const at = WORKFLOW_STEPS.indexOf(selected);
  const last = WORKFLOW_STEPS.length - 1;
  const optionText = (step: WorkflowStepId, i: number) => {
    const state = STATE[states[step]];
    const name = `${i + 1}. ${t(LABEL[step])}`;
    return state ? `${name} · ${t(state)}` : name;
  };
  return (
    <div
      data-data-step-selector=""
      role="group"
      aria-label={t(WORKFLOW.title)}
      style={row}
    >
      <button
        type="button"
        data-data-step-previous=""
        aria-label={t(WORKFLOW.previousStep)}
        title={t(WORKFLOW.previousStep)}
        disabled={at <= 0}
        onClick={() => onGo(WORKFLOW_STEPS[at - 1]!)}
        style={arrowButton}
      >
        ‹
      </button>
      <label style={label}>
        <span data-data-step-position="" style={position}>
          {t(WORKFLOW.stepOf, { n: at + 1, total: WORKFLOW_STEPS.length })}
        </span>
        <FieldSelect
          id={id}
          data-data-step-select=""
          data-state={states[selected]}
          value={selected}
          onChange={(e) => onGo(e.target.value as WorkflowStepId)}
          title={t(WORKFLOW.stepPicker)}
          style={select}
        >
          {WORKFLOW_STEPS.map((step, i) => (
            <option key={step} value={step} data-data-step-option={step}>
              {optionText(step, i)}
            </option>
          ))}
        </FieldSelect>
      </label>
      <button
        type="button"
        data-data-step-next=""
        aria-label={t(WORKFLOW.nextStep)}
        title={t(WORKFLOW.nextStep)}
        disabled={at >= last}
        onClick={() => onGo(WORKFLOW_STEPS[at + 1]!)}
        style={arrowButton}
      >
        ›
      </button>
    </div>
  );
}

const row: CSSProperties = {
  display: "flex",
  alignItems: "flex-end",
  gap: 4,
  margin: "0 0 8px",
  fontSize: 12,
};
const label: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 2,
  flex: 1,
  minWidth: 0,
};
const position: CSSProperties = {
  fontSize: 10,
  fontWeight: 700,
  letterSpacing: "0.06em",
  textTransform: "uppercase",
  color: "var(--pg-muted-fg, #5b5b57)",
};
const select: CSSProperties = {
  minHeight: 24,
  font: "inherit",
  color: "var(--pg-fg, #1a1a17)",
  background: "var(--pg-bg, #ffffff)",
  border: "1px solid var(--chrome-border, #c9c9c4)",
  borderRadius: 4,
};
const arrowButton: CSSProperties = {
  minWidth: 24,
  minHeight: 24,
  font: "inherit",
  border: "1px solid var(--chrome-border, #c9c9c4)",
  borderRadius: 4,
  background: "var(--pg-bg, #ffffff)",
  cursor: "pointer",
};

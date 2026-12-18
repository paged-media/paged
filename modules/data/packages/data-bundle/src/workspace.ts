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
// Editor ADR 1245 — the data workspace: one panel, the six steps of data ADR
// 566 as its tabs. A command, a menu row or an import asks it for a step
// (Data ▸ Data sources… → Connect source); the panel shows the step asked
// for last. One store per activation, so two editors on a page never steer
// each other's workspace.

import type { WorkflowStepId } from "./workflow";

export const WORKSPACE_PANEL_ID = "media.paged.data.panel.workspace";

/** The step asked for last, and a number that grows with every request (the
 *  same step asked for twice is two requests: the second brings it back).
 *  `from`: the Data overview row whose action asked (its object's address),
 *  so the step can show that object and lead back to its row (Direct
 *  Layout 30.02). */
export interface StepRequest {
  readonly step: WorkflowStepId | null;
  readonly seq: number;
  readonly from?: string;
}

export interface StepRequests {
  request(step: WorkflowStepId, from?: string): void;
  read(): StepRequest;
  subscribe(listener: () => void): () => void;
}

export function stepRequests(): StepRequests {
  let current: StepRequest = { step: null, seq: 0 };
  const listeners = new Set<() => void>();
  return {
    request(step, from) {
      current = {
        step,
        seq: current.seq + 1,
        ...(from !== undefined ? { from } : {}),
      };
      for (const l of [...listeners]) l();
    },
    read: () => current,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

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

// Step 4 of the Export PDF dialog, EXPORT: the stages as they happen
// (preparing, page n of N with a determinate bar, finishing), and a failure
// or a cancel worded in the dialog.

import type { Phase } from "./run";
import { barFillStyle, barTrackStyle } from "./styles";

export function RunStatus({
  phase,
  stageText,
}: {
  phase: Phase;
  /** The words for the stage (`stageText`). */
  stageText: string;
}) {
  return (
    <>
      {phase.kind === "exporting" && (
        <div
          data-export-progress
          data-export-stage={phase.stage}
          role="status"
          style={{ marginTop: 4 }}
        >
          <div style={{ fontSize: "var(--dock-text)", marginBottom: 4 }}>
            {stageText}
          </div>
          {phase.stage === "pages" && phase.total > 0 ? (
            <div
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={phase.total}
              aria-valuenow={phase.done}
              aria-label={stageText}
              style={barTrackStyle}
            >
              <div
                style={{
                  ...barFillStyle,
                  width: `${(phase.done / phase.total) * 100}%`,
                }}
              />
            </div>
          ) : (
            // A stage with no measure shows no percent (UXI-FBK-004).
            <div
              role="progressbar"
              aria-label={stageText}
              data-export-indeterminate
              style={barTrackStyle}
            >
              <div style={{ ...barFillStyle, width: "100%", opacity: 0.35 }} />
            </div>
          )}
        </div>
      )}
      {phase.kind === "error" && (
        <div
          data-export-error
          role="alert"
          style={{ color: "var(--status-error)", fontSize: "var(--dock-text)" }}
        >
          {phase.message}
        </div>
      )}
      {phase.kind === "canceled" && (
        <div
          data-export-canceled
          role="status"
          style={{ fontSize: "var(--dock-text)" }}
        >
          {phase.message}
        </div>
      )}
    </>
  );
}

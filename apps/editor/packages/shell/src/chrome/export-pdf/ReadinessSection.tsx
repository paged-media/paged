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

// Step 2 of the Export PDF dialog, READINESS: checked live from the options
// and what the document says about itself, before anything starts. A
// blocker refuses the export with its reason and the panel that fixes it; a
// warning is said and the export may go ahead.

import type { Strings } from "@paged-media/strings";
import { fixCommandOf, type ReadinessCheck } from "../../lib/export-readiness";
import { EXPORT_PDF } from "../messages";
import {
  checkStyle,
  dotStyle,
  kickerStyle,
  linkStyle,
  sectionStyle,
} from "./styles";

export function ReadinessSection({
  strings,
  checks,
  blockers,
  warnings,
  onFix,
}: {
  strings: Strings;
  checks: readonly ReadinessCheck[];
  blockers: number;
  warnings: number;
  /** Open the panel that fixes `check`. */
  onFix: (check: ReadinessCheck) => void;
}) {
  return (
    <section
      data-export-step="readiness"
      data-export-blockers={blockers}
      data-export-warnings={warnings}
      style={sectionStyle}
    >
      <h3 style={kickerStyle}>{strings.t(EXPORT_PDF.stepReadiness)}</h3>
      <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
        {checks.map((c) => (
          <li
            key={c.id}
            data-export-check={c.id}
            data-export-check-level={c.level}
            // The X-4 blocker keeps the attribute the export's specs
            // have always read.
            data-export-validation={
              c.id === "standard" && c.level === "blocker" ? "" : undefined
            }
            style={checkStyle}
          >
            <span aria-hidden style={dotStyle(c.level)} />
            <span style={{ flex: 1 }}>
              <span className="sr-only">
                {strings.t(
                  c.level === "blocker"
                    ? EXPORT_PDF.levelBlocker
                    : c.level === "warning"
                      ? EXPORT_PDF.levelWarning
                      : EXPORT_PDF.levelOk,
                )}
                {": "}
              </span>
              {c.text}
            </span>
            {c.fix && (
              <button
                type="button"
                data-export-check-fix={fixCommandOf(c.fix).id}
                onClick={() => onFix(c)}
                style={linkStyle}
              >
                {c.fix.label}
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

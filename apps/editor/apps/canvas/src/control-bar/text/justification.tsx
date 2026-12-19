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

// Left, centre, right and justified, as one joined row of the paragraph's
// controls.

import { useObjectProperty } from "@paged-media/shell";
import { defineMessages, useStrings } from "@paged-media/strings";

import { ToolPill } from "../pills";

const M = defineMessages("app.barJustification", {
  alignLeft: "Align left",
  alignCenter: "Align center",
  alignRight: "Align right",
  justify: "Justify",
});

const JUSTIFY: ReadonlyArray<readonly [string, string, string]> = [
  ["LeftAlign", "ui-align-left", M.alignLeft],
  ["CenterAlign", "ui-align-center", M.alignCenter],
  ["RightAlign", "ui-align-right", M.alignRight],
  ["LeftJustified", "ui-align-justify", M.justify],
];

/** Left, centre, right, justified. */
export function JustificationButtons() {
  const strings = useStrings();
  const justify = useObjectProperty({
    path: "paragraphJustification",
    scope: "content",
  });
  // Text nobody aligned reads "": the engine sets it to the left.
  const current =
    justify.state.state === "value"
      ? String(justify.state.value || "LeftAlign")
      : null;
  return (
    <span className="pg-bar-segments">
      {JUSTIFY.map(([value, icon, title]) => (
        <ToolPill
          key={value}
          icon={icon}
          title={strings.t(title)}
          on={current === value}
          disabled={!justify.commit}
          onClick={() => void justify.commit?.(value)}
          testId={`justify-${value}`}
        />
      ))}
    </span>
  );
}

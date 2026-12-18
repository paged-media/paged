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

// A fact shown, never edited (Direct Layout 11.22, "Read-only and
// unavailable"; ch32 "Read only"): selectable text the user may copy, with
// no scrub, no caret and no write. Three ways a fact can fail to be one
// plain value, each its own look and words, so none passes for another:
//
//   · `mixed`: the targets disagree. "Mixed" beside the mixed mark (a
//     dash between two values), in secondary text.
//   · `unavailable`: there is no value to show here, and `reason` says
//     why when it is known ("Unavailable: no linked file"). Italic, no
//     mark: an absence, not a value.
//   · `locked`: the value shows, and cannot be changed here: the lock and
//     whose lock it is (`owner`), in words beside the value.

import type { CSSProperties } from "react";
import { FIELD_STATE } from "@paged-media/panel-kit";
import { useStrings } from "@paged-media/strings";

import { Icon } from "../icons";
import { FIELD } from "./messages";

export type ReadoutState =
  | { state: "value"; text: string }
  | { state: "mixed"; count?: number }
  | { state: "unavailable"; reason?: string }
  | { state: "locked"; text: string; owner: string };

/** One readout: the fact as selectable text, or its standing. */
export function ReadoutValue({
  readout,
  style,
}: {
  readout: ReadoutState;
  style?: CSSProperties;
}) {
  const strings = useStrings();
  const base: CSSProperties = {
    userSelect: "text",
    fontVariantNumeric: "tabular-nums",
    ...style,
  };
  switch (readout.state) {
    case "value":
      return (
        <span data-readout-state="value" className="pg-value" style={base}>
          {readout.text}
        </span>
      );
    case "mixed": {
      const words =
        readout.count !== undefined && readout.count > 1
          ? strings.t(FIELD_STATE.mixedCount, { count: readout.count })
          : strings.t(FIELD_STATE.mixed);
      return (
        <span
          data-readout-state="mixed"
          style={{
            ...base,
            display: "inline-flex",
            alignItems: "center",
            gap: 4,
            color: "var(--pg-text-secondary)",
          }}
        >
          <Icon name="ui-minus" size={10} />
          {words}
        </span>
      );
    }
    case "unavailable":
      return (
        <span
          data-readout-state="unavailable"
          style={{
            ...base,
            fontStyle: "italic",
            color: "var(--pg-text-secondary)",
          }}
        >
          {readout.reason
            ? strings.t(FIELD_STATE.unavailable, { reason: readout.reason })
            : strings.t(FIELD.unavailable)}
        </span>
      );
    case "locked":
      return (
        <span
          data-readout-state="locked"
          style={{
            ...base,
            display: "inline-flex",
            alignItems: "center",
            gap: 4,
          }}
        >
          <span className="pg-value">{readout.text}</span>
          <span
            data-readout-lock=""
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 3,
              color: "var(--pg-text-secondary)",
            }}
          >
            <Icon name="ui-lock" size={10} />
            {strings.t(FIELD_STATE.locked, { owner: readout.owner })}
          </span>
        </span>
      );
  }
}

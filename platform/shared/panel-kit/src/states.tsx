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

// The states a panel's content can be in besides its content (the Direct
// Layout state kit, apps/editor/docs/direct-layout-plan.md §3).
//
//   · `LoadFailed`: the panel could not read what it lists. It is never
//     the empty state: "No fonts in use" after a failed read tells the
//     user something false about the document. It says what could not be
//     read, the engine's words when there are any, and offers Retry.

import * as React from "react";
import { defineMessages, useStrings } from "@paged-media/strings";

import { StatusLine } from "./feedback";
import { color, font } from "./tokens";

const M = defineMessages("panelState", {
  retry: "Retry",
});

export function LoadFailed(props: {
  /** What could not be read, as a sentence ("The fonts could not be
   *  read."). */
  message: string;
  /** The engine's or the platform's words, when there are any. */
  detail?: string | null;
  /** Read again. */
  onRetry: () => void;
  /** A `data-*` attribute for tests (default `data-panel-load-failed`). */
  attr?: string;
}): React.ReactElement {
  const strings = useStrings();
  const attr = props.attr ?? "data-panel-load-failed";
  return (
    <div {...{ [attr]: "" }} style={{ padding: "4px 12px" }}>
      <StatusLine tone="error">
        {props.message}
        {props.detail ? (
          <span style={{ display: "block", color: color.mutedFg }}>
            {props.detail}
          </span>
        ) : null}
      </StatusLine>
      <button
        type="button"
        data-panel-retry=""
        onClick={props.onRetry}
        style={{
          font: `12px/1.4 ${font.sans}`,
          color: color.fg,
          background: "transparent",
          border: `1px solid ${color.border}`,
          borderRadius: 4,
          padding: "2px 8px",
          cursor: "pointer",
        }}
      >
        {strings.t(M.retry)}
      </button>
    </div>
  );
}

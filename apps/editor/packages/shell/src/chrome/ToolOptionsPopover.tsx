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

import type { CSSProperties } from "react";
import { useStrings } from "@paged-media/strings";

import type { ToolOptionsSpec } from "../tools/tool-options";
import { Deferred } from "./ContainedError";
import { lazyPart } from "./lazy-part";
import { TOOL_OPTIONS } from "./messages";

// Concept 1 (T8) — the double-click tool-options popover, and the same
// fields in a row on the context toolbar (`ToolOptionsInline`). Both are
// drawn on demand, so their fields (tool-option-control.tsx) load with
// the first one: the popover and the row stand at their place until
// then. Settings ▸ Tool options and the control bar import the fields
// directly.

/** Fetch the option fields ahead of the first popover (the rail does as
 *  the pointer comes to a tool with options); the module loader keeps the
 *  chunk, so a second import() is the same one. */
export const loadToolOptionFields = () => import("./tool-option-control");
const ToolOptionsFields = lazyPart(() =>
  loadToolOptionFields().then((m) => ({ default: m.ToolOptionsFields })),
);

export function ToolOptionsPopover({
  spec,
  style,
}: {
  spec: ToolOptionsSpec;
  style?: CSSProperties;
}) {
  const strings = useStrings();
  return (
    <div
      style={{ ...popoverStyle, ...style }}
      role="dialog"
      aria-label={strings.t(TOOL_OPTIONS.label)}
      data-tool-options={spec.toolId}
    >
      <Deferred>
        <ToolOptionsFields spec={spec} />
      </Deferred>
    </div>
  );
}

/** The same fields in a row, for the context toolbar: the tool in hand's
 *  options where the work is (image ADR 487, UX audit F-43). */
export function ToolOptionsInline({ spec }: { spec: ToolOptionsSpec }) {
  const strings = useStrings();
  return (
    <span
      role="group"
      aria-label={strings.t(TOOL_OPTIONS.label)}
      data-tool-options-inline={spec.toolId}
      style={inlineStyle}
    >
      <Deferred>
        <ToolOptionsFields spec={spec} />
      </Deferred>
    </span>
  );
}

const inlineStyle: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: 10,
  fontSize: 12,
  minWidth: 0,
  overflow: "hidden",
};

const popoverStyle: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 8,
  minWidth: 220,
  padding: 12,
  borderRadius: 6,
  border: "1px solid var(--chrome-divider)",
  background: "var(--elevated)",
  boxShadow: "var(--shadow-pop)",
  fontSize: 12,
  color: "var(--chrome-menu-text)",
};

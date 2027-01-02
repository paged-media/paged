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

// What a source's own text says about it, in the person's language. The
// finding comes from web-render's `lint.rs` with a code and what it is
// about; the English here is the sentence a command line prints.

import { defineMessages, t } from "@paged-media/strings";

import type { WebDiagnostic } from "../../web-model/src";

const FINDINGS = defineMessages("web.finding", {
  empty: "empty web frame",
  script:
    "page JavaScript never executes in a web frame (platform policy) — remove <script>",
  eventHandler:
    "event-handler attribute on <{tag}> is ignored (no page JavaScript)",
  neverClosed: "<{tag}> is never closed",
  noOpenTag: "</{tag}> has no matching open tag",
  flowInto:
    "CSS Regions: '{selector}' flows into '{flow}' across the frame chain",
  namedFlows:
    "multiple named flows ({flows}); thread frames into any of them via the Web frame panel's flow picker",
  flowFrom:
    "flow-from '{flow}' on '{selector}' — DOM regions are not used; the frame chain receives the flow",
});

/** `finding` with its sentence translated. One without a code says what the
 *  layout engine or the template pass said. */
export function inWords(finding: WebDiagnostic): WebDiagnostic {
  const { code, values } = finding;
  return code !== undefined && code in FINDINGS
    ? {
        ...finding,
        message: t(FINDINGS[code as keyof typeof FINDINGS], values),
      }
    : finding;
}

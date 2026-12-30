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

// A plug-in that did not load or start: its panels, tools and file types are
// missing from a shell that shows nothing in their place, so the person is
// told once, in the feedback channel, and the cause stays in Problems.

import { defineMessages, t } from "@paged-media/strings";
import { operationFeedbackOf, type EditorScope } from "@paged-media/shell";

import {
  editorProblemsOf,
  problemsOf,
  type ProblemsStore,
} from "../panels/review/problems-store";

const M = defineMessages("app.pluginFailure", {
  action: "load {name}",
  reason:
    "its panels, tools and file types are missing until the page is loaded again",
});

/** "media.paged.sheet" → "Sheet": all there is of a name when the plug-in's
 *  own files did not arrive. */
function nameOf(pluginId: string): string {
  const last = pluginId.split(".").at(-1) ?? pluginId;
  return last.charAt(0).toUpperCase() + last.slice(1);
}

/** The loaders' `publishProblem` for `scope`'s editor: what did not start is
 *  missing in every document (editor ADR 1250). */
export function pluginFailures(scope: EditorScope): ProblemsStore["publish"] {
  return (pluginId, key, diagnostics) => {
    // The SDK's loader files the same failure under the document on screen;
    // the row belongs to all of them, once.
    problemsOf(scope).clear(pluginId, key);
    editorProblemsOf(scope).publish(pluginId, key, diagnostics);
    operationFeedbackOf(scope).report({
      action: t(M.action, { name: nameOf(pluginId) }),
      outcome: "recoverable-failure",
      reason: t(M.reason),
      detail: diagnostics.map((d) => d.message).join("\n"),
      document: "unchanged",
      source: pluginId,
      key: `${pluginId}|${key}`,
    });
  };
}

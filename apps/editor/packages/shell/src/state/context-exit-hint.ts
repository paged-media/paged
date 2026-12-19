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

// What leaving a context does with its work, said before the user leaves
// (Direct Layout 09.47, "the exit states whether pending image edits will
// commit"; editor ADR 1256). The trail shows it beside its way out. The
// way out the trail offers is the breadcrumb's, so the answer is the exit
// resolver's for it: a clean context has nothing to apply, a dirty one
// whose policy commits there applies (counting its unfinished adjustments
// where the module lists them), and a policy that asks says so. While a
// draft is being applied the trail says that instead.

import { useEffect, useState } from "react";

import type { EditContextContribution } from "../registries/edit-context";
import { resolveContextExit } from "./context-exit";
import type { EditContextFrame } from "./edit-context-store";

/** What the trail says about leaving. */
export type ExitHint =
  | { kind: "clean" }
  | { kind: "applies"; count: number }
  | { kind: "asks" }
  | { kind: "applying" };

/** The hint for a context in this state. Pure. */
export function exitHintOf(state: {
  dirty: boolean;
  policy: EditContextFrame["exitPolicy"];
  pendingCount: number;
  applying: boolean;
}): ExitHint {
  if (state.applying) return { kind: "applying" };
  if (!state.dirty) return { kind: "clean" };
  return resolveContextExit("breadcrumb", {
    dirty: true,
    exitPolicy: state.policy,
  }) === "ask"
    ? { kind: "asks" }
    : { kind: "applies", count: state.pendingCount };
}

/** Re-render when `contribution` says its work changed (its history
 *  notification): the hint reads `isDirty` and `pendingWork` again on each
 *  render. Answers a counter that moves with each notification. */
export function useContextWorkVersion(
  contribution: EditContextContribution | null,
): number {
  const [version, setVersion] = useState(0);
  useEffect(() => {
    if (!contribution?.onDidChangeHistory) return;
    return contribution.onDidChangeHistory(() => setVersion((v) => v + 1));
  }, [contribution]);
  return version;
}

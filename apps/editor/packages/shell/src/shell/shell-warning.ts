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

import { t } from "@paged-media/strings";
import { FEEDBACK_ACTIONS } from "../state/messages";
import type { OperationReport } from "../state/operation-feedback";

/** The sinks the shell's file flows report through: the header's status
 *  line and a warning (`shellWarning`). */
export interface ShellSinks {
  setStatus: (s: string) => void;
  pushWarning: (w: string) => void;
}

/** A warning the shell's flows word as one sentence (a load that failed, a
 *  page picture that did not render) as an operation's end: a toast, the
 *  same sentence again updating its count. A failed open of a document is
 *  also a Problems entry until a later open succeeds (UX audit F-02). */
export function shellWarning(w: string): OperationReport {
  return {
    action: t(FEEDBACK_ACTIONS.shell),
    outcome: "recoverable-failure",
    title: w,
    key: `paged.shell|${w}`,
    source: "paged.shell",
  };
}

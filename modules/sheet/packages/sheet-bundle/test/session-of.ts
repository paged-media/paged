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

import { mock } from "bun:test";

import * as sessionModule from "../src/session";
import type { WorkbookSession } from "../src/session";

// The bundle's workbook session, as `activate` creates it. A command whose
// effect is grid UI state (a card under the bar, the circles over invalid
// cells, the AutoFilter's buttons, hidden rows) changes nothing the object
// model or a host door reports, so a scenario reads it off the session the
// bundle runs on. The factory is wrapped, never replaced: every session is
// the real one.
const realCreateSession = sessionModule.createWorkbookSession;
const createdSessions: WorkbookSession[] = [];
mock.module("../src/session", () => ({
  ...sessionModule,
  createWorkbookSession: (
    ...args: Parameters<typeof realCreateSession>
  ): WorkbookSession => {
    const s = realCreateSession(...args);
    createdSessions.push(s);
    return s;
  },
}));

/** Activate `run` and answer the session it created. */
export function sessionOf<T>(run: () => T): {
  out: T;
  session: WorkbookSession;
} {
  const before = createdSessions.length;
  const out = run();
  const session = createdSessions[before];
  if (!session || createdSessions.length !== before + 1)
    throw new Error("the sheet bundle did not create exactly one session");
  return { out, session };
}

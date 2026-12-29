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

// "Some work is not in the document" (editor ADR 1259). Before a save, a
// copy or a switch, the modules that keep work outside the document (an
// open image, cells just typed) put it in. When one of them cannot, going
// on without a word loses that work in a file that says "Saved": this asks
// instead. The app's `prepareDocument` asks, the shell's
// `UnpreparedDialog` renders.

import { defineQuestion, type PendingQuestion } from "./question";

/** What the document was being prepared for. */
export type PreparePurpose =
  /** File ▸ Save. */
  | "save"
  /** File ▸ Save a copy…. */
  | "copy"
  /** The embedding host takes the bytes. */
  | "host"
  /** Another document comes on screen. */
  | "switch";

export interface UnpreparedRequest {
  readonly purpose: PreparePurpose;
  /** Why, in each module's words; empty when none gave a reason in time. */
  readonly reasons: readonly string[];
}

/** `proceed`: on with the document's last committed state. A save then
 *  writes a copy, and the document stays unsaved. */
export type UnpreparedAnswer = "retry" | "keep" | "proceed";

export type PendingUnprepared = PendingQuestion<
  UnpreparedRequest,
  UnpreparedAnswer
>;

const UNPREPARED = defineQuestion<UnpreparedRequest, UnpreparedAnswer>(
  "unprepared",
  "keep",
);

export const {
  subscribe: subscribeUnprepared,
  current: currentUnprepared,
  /** A surface going away answers Keep editing. */
  attach: attachUnpreparedSurface,
  /** Null when no dialog is mounted. */
  ask: askUnprepared,
} = UNPREPARED;

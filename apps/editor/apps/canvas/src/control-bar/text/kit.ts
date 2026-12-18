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

// The text contexts' share of the host's controls (CB-2b): their groups and
// controls, each context a module of its own (./range, ./frame, ./thread),
// built with the object contexts' builders (`../contexts/types`), and the
// contexts they apply in.

import { BAR_CONTEXT } from "@paged-media/shell/control-bar-ui";

import { barContribution, type BarContribution } from "../contexts/types";

export type TextBarContribution = BarContribution;

/** The group and control builders (`paged.layout.` ids). */
export const textBar = barContribution;

/** A text selection: a caret or a range, in a story or a table cell. */
export const TEXT_CONTEXTS = [BAR_CONTEXT.text, BAR_CONTEXT.cell] as const;

/** Available over a range only; at a caret the reason. */
export const rangeOnly =
  (reason: () => string) => (s: { contexts: readonly string[] }) =>
    s.contexts.includes(BAR_CONTEXT.caret)
      ? { available: false as const, reason: reason() }
      : { available: true as const };

/** Available at a caret only. */
export const caretOnly =
  (reason: () => string) => (s: { contexts: readonly string[] }) =>
    s.contexts.includes(BAR_CONTEXT.caret)
      ? { available: true as const }
      : { available: false as const, reason: reason() };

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
// The module's typed commands (ADR 323): what a script, the CLI and an
// assistant run by id.

import type {
  TypedCommandContribution,
  ValueType,
} from "@paged-media/plugin-api";

import type { DeckModel } from "./model.js";

/** A typed command answered here. */
export const typed = <A, R>(
  id: string,
  title: string,
  args: unknown,
  result: unknown,
  handler: (a: A) => Promise<R> | R,
): TypedCommandContribution =>
  ({
    id,
    title,
    args: args as ValueType,
    result: result as ValueType,
    handler: (_ctx: unknown, a: A) => handler(a ?? ({} as A)),
  }) as TypedCommandContribution;

/** A typed command the deck's model answers, under its own name. */
export const modelled = (
  model: DeckModel,
  id: string,
  title: string,
  args: unknown,
  result: unknown,
): TypedCommandContribution =>
  typed(id, title, args, result, (a: object) =>
    model.run(id.replace(/^media\.paged\.slide\.(command\.)?/, ""), a),
  );

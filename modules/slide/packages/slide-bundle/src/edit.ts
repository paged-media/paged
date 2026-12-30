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
// One engine operation on the deck: its result, or an error that says why
// the engine refused it.

import type {
  BundleHost,
  MutationInput,
  MutationOutcome,
} from "@paged-media/plugin-api";
import { refusalText } from "@paged-media/panel-kit";

export type Edited = Extract<MutationOutcome, { applied: true }>;

export async function edit(
  host: BundleHost,
  mutation: MutationInput,
  bytes?: Uint8Array,
): Promise<Edited> {
  const out = await (bytes
    ? host.document.mutateWithBytes(mutation, bytes)
    : host.document.mutate(mutation));
  if (!out.applied) throw new Error(`failed: ${refusalText(out.error)}`);
  return out;
}

/** Whether it changed anything: an operation that finds the document as it
 *  would leave it writes nothing and leaves no undo step. */
export function changed(out: Edited): boolean {
  return out.changedIds?.length !== 0;
}

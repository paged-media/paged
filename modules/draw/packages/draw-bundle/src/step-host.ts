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

// ONE STEP: a view of a host whose writes join an undo step that exists
// (engine ADR 1004: `mutate(…, { amend })` applies a write INTO a step already
// made). The automatic recipe update joins the edit it follows.

import { isNotAmendable } from "@paged-media/helpers";
import type {
  BundleHost,
  MutateOptions,
  MutateWithBytesOptions,
  MutationInput,
  MutationOutcome,
} from "@paged-media/plugin-api";

import { shareLinkIndex } from "./link-index";

export interface StepView {
  host: BundleHost;
  /** Why nothing more is written, or null. */
  refused(): unknown;
  /** The step's number. */
  seq(): number;
}

/**
 * A view of `host` whose `document.mutate` and `mutateWithBytes` write into
 * the step `step`: a write that can no longer join it is refused, and so is
 * every later one, and the user's selection is left alone. `own` collects the
 * numbers the writes answered. Everything else is `host`'s own, and stays on
 * the document it is kept on.
 */
export function stepView(
  host: BundleHost,
  options: { step: number; own?: Set<number> },
): StepView {
  let seq = options.step;
  let refusal: unknown = null;
  const write = async (
    send: (options: { amend: number }) => Promise<MutationOutcome>,
  ): Promise<MutationOutcome> => {
    if (refusal !== null) return { applied: false, error: refusal };
    const out = await send({ amend: seq });
    if (out.applied && typeof out.appliedSeq === "number") {
      seq = out.appliedSeq;
      options.own?.add(seq);
    } else if (!out.applied && isNotAmendable(out.error)) refusal = out.error;
    return out;
  };
  const document = Object.create(host.document) as BundleHost["document"];
  document.mutate = (mutation: MutationInput, o?: MutateOptions) =>
    write((amend) => host.document.mutate(mutation, { ...o, ...amend }));
  document.mutateWithBytes = (
    mutation: MutationInput,
    bytes: Uint8Array,
    o?: MutateWithBytesOptions,
  ) =>
    write((amend) =>
      host.document.mutateWithBytes(mutation, bytes, { ...o, ...amend }),
    );
  const view = Object.create(host) as BundleHost;
  Object.defineProperty(view, "document", { value: document });
  const selection = Object.create(host.selection) as BundleHost["selection"];
  selection.set = async () => [...host.selection.get()];
  Object.defineProperty(view, "selection", { value: selection });
  shareLinkIndex(view, host);
  return { host: view, refused: () => refusal, seq: () => seq };
}

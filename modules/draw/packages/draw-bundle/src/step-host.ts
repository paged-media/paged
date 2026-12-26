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

// ONE STEP — a view of a host whose writes are one undo step (engine ADR
// 1004: `mutate(…, { amend })` applies a write INTO a step already made).
//
// Two uses. The automatic recipe update joins a step that EXISTS, the edit
// it follows (`stepView` with `step`). A recipe command makes a step of its
// own (`oneStep`): its first write opens it, every later write joins it, in
// whatever order the command makes them. The library that describes the
// artwork is one of those writes (`recipe-store.ts`), so undo takes the
// settings back with the artwork (draw ADR 375).
//
// A STEP CAN BE CALLED OFF. A command reads its library through the view;
// when the library cannot be read, the store refuses the step and nothing
// the command goes on to write is applied.

import { isNotAmendable } from "@paged-media/helpers";
import type {
  BundleHost,
  MutateOptions,
  MutateWithBytesOptions,
  MutationInput,
  MutationOutcome,
} from "@paged-media/plugin-api";

import { shareLinkIndex } from "./link-index";
import { hostHere } from "./open-document";

const AMENDS = "document.mutate.amend@1";
const AMENDS_BYTES = "document.mutate.amend@2";

export interface StepView {
  host: BundleHost;
  /** Why nothing more is written, or null. */
  refused(): unknown;
  /** The step's number; null while the view has written nothing. */
  seq(): number | null;
  /** Write nothing from here on. */
  refuse(reason: unknown): void;
}

/** The views, by host: a view's own views find it by their prototype. */
const views = new WeakMap<object, StepView>();

/** The step `host` writes into, or null when each write is a step. */
export function stepOf(host: object): StepView | null {
  for (let h: object | null = host; h; h = Object.getPrototypeOf(h)) {
    const view = views.get(h);
    if (view) return view;
  }
  return null;
}

/**
 * A view of `host` whose `document.mutate` and `mutateWithBytes` write into
 * one step. With `step`, the one it names: a write that can no longer join it
 * is refused, and so is every later one, and the user's selection is left
 * alone. Without, the step its own first write makes: a write that cannot
 * join it, because something else was written meanwhile, opens a new one.
 * `own` collects the numbers the writes answered. Everything else is
 * `host`'s own, and stays on the document it is kept on.
 */
export function stepView(
  host: BundleHost,
  options: { step?: number; own?: Set<number> } = {},
): StepView {
  const joins = options.step !== undefined;
  let seq: number | null = options.step ?? null;
  let refusal: unknown = null;
  const write = async (
    canAmend: boolean,
    send: (options: { amend?: number }) => Promise<MutationOutcome>,
  ): Promise<MutationOutcome> => {
    if (refusal !== null) return { applied: false, error: refusal };
    let out = await send(
      seq !== null && (canAmend || joins) ? { amend: seq } : {},
    );
    if (!out.applied && !joins && seq !== null && isNotAmendable(out.error))
      out = await send({});
    if (out.applied && typeof out.appliedSeq === "number") {
      seq = out.appliedSeq;
      options.own?.add(seq);
    } else if (!out.applied && isNotAmendable(out.error)) refusal = out.error;
    return out;
  };
  const document = Object.create(host.document) as BundleHost["document"];
  document.mutate = (mutation: MutationInput, o?: MutateOptions) =>
    write(true, (amend) => host.document.mutate(mutation, { ...o, ...amend }));
  document.mutateWithBytes = (
    mutation: MutationInput,
    bytes: Uint8Array,
    o?: MutateWithBytesOptions,
  ) =>
    write(host.supports(AMENDS_BYTES), (amend) =>
      host.document.mutateWithBytes(mutation, bytes, { ...o, ...amend }),
    );
  if (!joins)
    document.undo = async () => {
      // What is undone is the step: the next write opens another.
      const out = await host.document.undo();
      seq = null;
      return out;
    };
  const view = Object.create(host) as BundleHost;
  Object.defineProperty(view, "document", { value: document });
  if (joins) {
    const selection = Object.create(host.selection) as BundleHost["selection"];
    selection.set = async () => [...host.selection.get()];
    Object.defineProperty(view, "selection", { value: selection });
  }
  shareLinkIndex(view, host);
  const step: StepView = {
    host: view,
    refused: () => refusal,
    seq: () => seq,
    refuse(reason) {
      refusal ??= reason;
    },
  };
  views.set(view, step);
  return step;
}

/** The host a recipe command works through: kept on the document on screen,
 *  its writes one undo step. A host that is a step already is itself, so a
 *  command another one runs joins it. On an engine without `amend`, the
 *  kept host. */
export function oneStep(host: BundleHost): BundleHost {
  const here = hostHere(host);
  if (stepOf(here) || !here.supports(AMENDS)) return here;
  return stepView(here).host;
}

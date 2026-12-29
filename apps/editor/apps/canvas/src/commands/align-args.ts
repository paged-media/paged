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

// ADR 323 — Align / Distribute as a TYPED COMMAND (`paged.align.objects`):
// the names the panel, the control bar, a script and a binding use, and the
// `alignItems` they mean (engine ADR 1528). The engine reads the objects
// when the operation applies and works out where they go; nothing is
// measured here.
//
// The kinds: six alignments; DISTRIBUTE OBJECTS by an edge or centre
// (`distributeLeft`, `distributeH` — horizontal centres —,
// `distributeRight`, `distributeTop`, `distributeV`, `distributeBottom`),
// which spaces that edge evenly; and DISTRIBUTE SPACING (`spaceH`,
// `spaceV`), which makes the gaps between objects equal. A `spacing` (pt)
// fixes the step or the gap — InDesign's "Use spacing". What it aligns
// AGAINST (`to`): the selection, a key object, or each object's page,
// margins or spread.

import type { ShellObjectOp, ShellValueType } from "@paged-media/shell";

export const ALIGN_KINDS = [
  "left",
  "centerH",
  "right",
  "top",
  "centerV",
  "bottom",
  "distributeLeft",
  "distributeH",
  "distributeRight",
  "distributeTop",
  "distributeV",
  "distributeBottom",
  "spaceH",
  "spaceV",
] as const;
export type AlignKind = (typeof ALIGN_KINDS)[number];

export const ALIGN_SCOPES = [
  "selection",
  "keyObject",
  "margins",
  "page",
  "spread",
] as const;
export type AlignScope = (typeof ALIGN_SCOPES)[number];

export const ALIGN_COMMAND = "paged.align.objects";

/** The declared args: which alignment, over which object addresses,
 *  against what, and an optional fixed spacing. */
export const ALIGN_ARGS: ShellValueType = {
  kind: "struct",
  fields: {
    kind: { kind: "enum", members: ALIGN_KINDS },
    targets: { kind: "list", of: { kind: "text" } },
    to: { kind: "enum", members: ALIGN_SCOPES, optional: true },
    key: { kind: "text", optional: true },
    spacing: { kind: "number", unit: "pt", optional: true },
  },
};

export interface AlignArgs {
  kind: AlignKind;
  targets: readonly string[];
  to?: AlignScope;
  key?: string;
  spacing?: number;
}

/** The arguments of `alignItems`, its items as the caller names them. The
 *  key counts only with the key object scope, and only while it is one of
 *  the targets (a stale one: the first target is the key). */
export function alignItemsArgs<Item>(
  args: AlignArgs,
  itemOf: (address: string) => Item,
) {
  const key =
    args.to === "keyObject" && args.key && args.targets.includes(args.key)
      ? args.key
      : null;
  return {
    items: args.targets.map(itemOf),
    align: args.kind,
    to: args.to ?? "selection",
    ...(key ? { key: itemOf(key) } : {}),
    ...(typeof args.spacing === "number" && Number.isFinite(args.spacing)
      ? { spacing: args.spacing }
      : {}),
  };
}

export const alignOps = (args: AlignArgs): ShellObjectOp[] =>
  args.targets.length === 0
    ? []
    : [
        {
          op: "invoke",
          command: "core.alignItems",
          args: alignItemsArgs(args, (address) => address),
        },
      ];

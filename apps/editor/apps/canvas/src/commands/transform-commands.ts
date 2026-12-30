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

// WP4.4 — the typed commands over several objects: Align
// (`paged.align.objects`, align-args.ts), Transform Each
// (`paged.object.transformEach`, transform-each-args.ts) and, for a
// recorded canvas gesture (editor ADR 1240, amendment 1), Transform the
// selection (`paged.object.transformSelection`,
// transform-selection-args.ts). Each names one engine operation on the set
// (engine ADR 1528) and commits it through `host.objects`: one undo step,
// none when nothing changes. The canvas app and the headless editor
// register them from here, so the two run the same code.

import type {
  CommandContribution,
  ShellObjectOp,
  ShellObjectWriteResult,
} from "@paged-media/shell";
import { defineMessages, t } from "@paged-media/strings";

import { STEP } from "./step-names";

import {
  ALIGN_ARGS,
  ALIGN_COMMAND,
  alignOps,
  type AlignArgs,
} from "./align-args";
import {
  TRANSFORM_EACH_ARGS,
  TRANSFORM_EACH_COMMAND,
  transformEachOps,
  type TransformEachArgs,
} from "./transform-each-args";
import {
  TRANSFORM_SELECTION_ARGS,
  TRANSFORM_SELECTION_COMMAND,
  transformSelectionOps,
  transformSelectionRefusal,
  type TransformSelectionArgs,
} from "./transform-selection-args";

const M = defineMessages("app.transformCommands", {
  alignObjects: "Align objects",
  transformEach: "Transform each",
  transformSelection: "Transform the selection",
});

/** What the commands commit through (`host.objects`' batch). */
export interface TransformCommandObjects {
  batch(
    ops: readonly ShellObjectOp[],
    opts?: { label?: string },
  ): Promise<ShellObjectWriteResult>;
}

const NOTHING: ShellObjectWriteResult = { applied: true, undoSteps: 0 };

export function buildTransformCommands(
  objects: TransformCommandObjects,
): CommandContribution[] {
  const commit = async (ops: readonly ShellObjectOp[], step: string) =>
    ops.length === 0 ? NOTHING : objects.batch(ops, { label: t(step) });
  return [
    {
      id: ALIGN_COMMAND,
      get title() {
        return t(M.alignObjects);
      },
      category: "Object",
      args: ALIGN_ARGS,
      handler: (_paged: unknown, payload?: unknown) => {
        const args = payload as AlignArgs;
        const spaced = /^(distribute|space)/.test(args.kind);
        return commit(alignOps(args), spaced ? STEP.distribute : STEP.align);
      },
    },
    {
      id: TRANSFORM_EACH_COMMAND,
      get title() {
        return t(M.transformEach);
      },
      category: "Object",
      args: TRANSFORM_EACH_ARGS,
      handler: (_paged: unknown, payload?: unknown) =>
        commit(
          transformEachOps(payload as TransformEachArgs),
          STEP.transformEach,
        ),
    },
    {
      id: TRANSFORM_SELECTION_COMMAND,
      get title() {
        return t(M.transformSelection);
      },
      category: "Object",
      args: TRANSFORM_SELECTION_ARGS,
      handler: async (_paged: unknown, payload?: unknown) => {
        const args = payload as TransformSelectionArgs;
        const refused = transformSelectionRefusal(args);
        if (refused) throw new Error(`invalidValue: ${refused}`);
        return commit(transformSelectionOps(args), STEP[args.transform]);
      },
    },
  ];
}

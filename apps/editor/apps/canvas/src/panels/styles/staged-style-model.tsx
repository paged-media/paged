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

// Style options stage a change of a SHARED definition (the brief's 16.06,
// "Staged Style options"): every field of the form drafts into the
// editor's open "Edit style…" review (shell state/style-edit-review.ts)
// instead of writing. The form reads the draft back, the review checks the
// uses and the pages the change moves, and only Update style writes the
// whole draft as one batch, one undo step; Cancel writes nothing.
//
// The form is the schema-driven one (options/schema-sections.tsx): its
// fields read and write through `host.objects`. This provider stands in
// for the object model under the form. A read of the style takes the
// drafted value first; a write of the style drafts; everything else (the
// schema, other addresses, commands) goes to the editor's object model.

import { useEffect, useLayoutEffect, useState, type ReactNode } from "react";

import {
  ObjectModelProvider,
  useActiveStyleReview,
  useObjectModel,
  type ShellObjectModelHost,
  type ShellObjectOp,
  type ShellObjectsSurface,
  type ShellObjectWriteResult,
  type StyleEditReview,
  type StyleEditReviewState,
} from "@paged-media/shell";

type OpenReview = {
  review: StyleEditReview;
  state: Extract<StyleEditReviewState, { status: "open" }>;
};

/** The open review of `address`, or null (none, or another style's). */
export function useStyleDraft(address: string | null): OpenReview | null {
  const active = useActiveStyleReview();
  if (!active || !address || active.state.status !== "open") return null;
  if (active.state.style !== address) return null;
  return active as OpenReview;
}

interface Live {
  address: string | null;
  open: OpenReview | null;
  outer: ShellObjectModelHost | null;
  /** Opens a review of the style (the view the user is in is captured). */
  start: (style: string) => StyleEditReview;
}

const STAGED: ShellObjectWriteResult = { applied: true, undoSteps: 0 };

function stagedHost(
  live: () => Live,
  listeners: Set<(e: { addresses: readonly string[]; origin: string }) => void>,
): ShellObjectModelHost {
  const outer = () => live().outer!;
  const draftOf = (address: string, path: string) => {
    const { address: staged, open } = live();
    if (address !== staged || !open) return undefined;
    return open.state.draft.find((c) => c.path === path);
  };
  /** The review the style's draft goes to: the open one, else a new one
   *  (an open review of another style is cancelled first: one review at
   *  a time). */
  const reviewFor = (address: string): StyleEditReview => {
    const { open, start } = live();
    return open?.state.style === address ? open.review : start(address);
  };
  const stage = async (
    address: string,
    changes: readonly { path: string; value: unknown }[],
  ): Promise<ShellObjectWriteResult> => {
    const review = reviewFor(address);
    for (const c of changes) void review.change(c.path, c.value);
    return STAGED;
  };
  return {
    get objects(): ShellObjectsSurface {
      const objects = outer().objects;
      return {
        ...objects,
        async get(address, path) {
          const drafted = draftOf(address, path);
          if (drafted) return { kind: "value" as const, value: drafted.value };
          return objects.get(address, path);
        },
        set(address, path, value, opts) {
          if (address === live().address)
            return stage(address, [{ path, value }]);
          return objects.set(address, path, value, opts);
        },
        batch(ops, opts) {
          const staged = live().address;
          const sets = ops.filter(
            (o): o is Extract<ShellObjectOp, { op: "set" }> =>
              o.op === "set" && o.address === staged,
          );
          if (staged && sets.length > 0 && sets.length === ops.length)
            return stage(staged, sets);
          return objects.batch(ops, opts);
        },
        onDidChange(listener) {
          listeners.add(listener);
          const inner = objects.onDidChange(listener);
          return {
            dispose() {
              listeners.delete(listener);
              inner.dispose();
            },
          };
        },
      };
    },
    addressOf: (id) => outer().addressOf(id),
    isInferred: (row) => outer().isInferred?.(row) ?? false,
    wireOf: (path) => outer().wireOf?.(path) ?? null,
    elementIdOf: (address) => outer().elementIdOf?.(address) ?? null,
    // No editValue: a list or struct edit is applied by the field and
    // written whole, through `set`, so it drafts too.
  };
}

/** The object model under a style's options form: writes of `address`
 *  draft into the review `start` opens. */
export function StagedStyleModel({
  address,
  start,
  children,
}: {
  address: string | null;
  start: (style: string) => StyleEditReview;
  children: ReactNode;
}) {
  const outer = useObjectModel();
  const open = useStyleDraft(address);
  // The host, and the latest props it reads when a field reads or writes:
  // written after each render (ADR 229: never during it).
  const [staged] = useState(() => {
    let current: Live = { address, open, outer, start };
    const listeners = new Set<
      (e: { addresses: readonly string[]; origin: string }) => void
    >();
    return {
      host: stagedHost(() => current, listeners),
      update(next: Live) {
        current = next;
      },
      /** The style's fields read again. */
      reread(address: string) {
        for (const l of [...listeners])
          l({ addresses: [address], origin: "draft" });
      },
    };
  });
  useLayoutEffect(() => {
    staged.update({ address, open, outer, start });
  });

  // A drafted value, a new draft or a closed review: the fields of the
  // style read again (the draft, or the definition as it now is).
  const draftKey = open ? JSON.stringify(open.state.draft) : "";
  useEffect(() => {
    if (address) staged.reread(address);
  }, [address, draftKey, staged]);

  return (
    <ObjectModelProvider host={outer ? staged.host : null}>
      {children}
    </ObjectModelProvider>
  );
}

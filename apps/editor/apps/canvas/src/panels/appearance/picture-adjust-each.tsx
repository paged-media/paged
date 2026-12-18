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

// Direct Layout 18.20 (ADR 1248) — Picture adjustments over pictures whose
// stacks differ. Each picture's corrections stay in view (its name and
// its ops) before a batch edit; a new op is set up on its own (compare it,
// or drop it) and then appended to EACH stack, so every picture keeps what
// it had; replacing the stacks is a separate step that first lists exactly
// which corrections it would discard. Either write is one batch, one undo.

import { useEffect, useState } from "react";

import {
  itemKey,
  mutateReported,
  useCanvasClient,
  useSelection,
} from "@paged-media/shell";
import {
  onDocumentChange,
  type ElementId,
  type Mutation,
} from "@paged-media/client";
import { defineMessages, useStrings } from "@paged-media/strings";

import { useObjectNames } from "../output/object-names";
import {
  OpRow,
  opName,
  unwrapStack,
  type RasterOp,
} from "./picture-adjustments-panel";

const M = defineMessages("app.pictureAdjustEach", {
  none: "No corrections",
  pending: "New adjustment",
  append: "Append to each",
  cancel: "Cancel",
  replace: "Replace all stacks…",
  discards: "Replacing discards:",
  confirm: "Discard and replace",
  unread: "Its corrections could not be read.",
});

const PATH = "frameImageAdjustments";

export interface EachStack {
  ids: readonly ElementId[];
  /** Each picture's stack, by `itemKey`; undefined while reading, null
   *  when the read failed. */
  stacks: ReadonlyMap<string, RasterOp[] | null> | undefined;
  append: (ops: readonly RasterOp[]) => void;
  replace: (ops: readonly RasterOp[]) => void;
}

/** The selected pictures' own stacks, read again when the document
 *  changes, and the two batch writes over them. */
export function useEachStack(): EachStack {
  const client = useCanvasClient();
  const { elementSelection } = useSelection();
  const key = JSON.stringify(elementSelection);
  const [read, setRead] = useState<{
    key: string;
    stacks: Map<string, RasterOp[] | null>;
  } | null>(null);
  useEffect(() => {
    const ids = JSON.parse(key) as ElementId[];
    if (ids.length < 2) return;
    let alive = true;
    const load = () => {
      void Promise.all(
        ids.map((id) =>
          client.elementProperties(id).then(
            (props) => {
              const entry = props?.entries.find((e) => e.path === PATH);
              return unwrapStack((entry?.value ?? null) as never) ?? [];
            },
            () => null,
          ),
        ),
      ).then((found) => {
        if (!alive) return;
        setRead({
          key,
          stacks: new Map(ids.map((id, i) => [itemKey(id), found[i]!])),
        });
      });
    };
    load();
    const off = onDocumentChange(client, load);
    return () => {
      alive = false;
      off();
    };
  }, [client, key]);
  const stacks = read?.key === key ? read.stacks : undefined;
  const write = (next: (own: RasterOp[]) => RasterOp[]) => {
    if (!stacks) return;
    const ops: Mutation[] = [];
    for (const id of elementSelection) {
      const own = stacks.get(itemKey(id));
      // A stack that could not be read is never overwritten blind.
      if (own === null || own === undefined) continue;
      ops.push({
        op: "setElementProperty",
        args: {
          elementId: id,
          path: PATH,
          value: { type: "imageAdjustments", value: next(own) },
        },
      } as Mutation);
    }
    if (ops.length === 0) return;
    void mutateReported(
      client,
      ops.length === 1 ? ops[0]! : ({ op: "batch", args: { ops } } as Mutation),
    );
  };
  return {
    ids: elementSelection,
    stacks,
    append: (ops) => write((own) => [...own, ...ops]),
    replace: (ops) => write(() => [...ops]),
  };
}

export function EachPicture({
  each,
  pending,
  setPending,
  note,
}: {
  each: EachStack;
  pending: RasterOp | null;
  setPending: (op: RasterOp | null) => void;
  note: string;
}) {
  const strings = useStrings();
  const names = useObjectNames(each.ids);
  const [replacing, setReplacing] = useState(false);
  const button =
    "h-[24px] rounded-[6px] border border-input px-2 text-[11px] disabled:opacity-55";
  const list = (id: ElementId) => each.stacks?.get(itemKey(id));
  return (
    <div className="flex flex-col gap-1.5 pb-2" data-adjust-mixed="">
      <div className="text-[11px]" style={{ color: "var(--pg-muted-fg)" }}>
        {note}
      </div>
      <ul className="flex flex-col gap-0.5" data-adjust-each="">
        {each.ids.map((id) => {
          const ops = list(id);
          const name = names.get(itemKey(id)) ?? id.kind;
          return (
            <li
              key={itemKey(id)}
              className="flex justify-between gap-2 text-[11px]"
              data-adjust-each-row={name}
              data-adjust-each-count={ops ? ops.length : undefined}
            >
              <span style={{ color: "var(--pg-fg)" }}>{name}</span>
              <span style={{ color: "var(--pg-muted-fg)" }}>
                {ops === undefined
                  ? "…"
                  : ops === null
                    ? strings.t(M.unread)
                    : ops.length === 0
                      ? strings.t(M.none)
                      : ops.map((o) => opName(strings, o)).join(", ")}
              </span>
            </li>
          );
        })}
      </ul>
      {pending && (
        <div
          className="flex flex-col gap-1 rounded-[6px] p-2"
          style={{ background: "var(--pg-muted)" }}
          data-adjust-pending={pending.op}
        >
          <span className="text-[11px] font-semibold">
            {strings.t(M.pending)}
          </span>
          <OpRow
            op={pending}
            index={0}
            count={1}
            disabled={false}
            onChange={setPending}
            onMove={() => {}}
            onRemove={() => setPending(null)}
          />
          <div className="flex justify-end gap-1.5">
            <button
              type="button"
              className={button}
              data-adjust-pending-cancel=""
              onClick={() => setPending(null)}
            >
              {strings.t(M.cancel)}
            </button>
            <button
              type="button"
              className={button}
              data-adjust-append=""
              disabled={!each.stacks}
              onClick={() => {
                each.append([pending]);
                setPending(null);
              }}
            >
              {strings.t(M.append)}
            </button>
          </div>
        </div>
      )}
      {!replacing ? (
        <button
          type="button"
          className={`${button} self-start`}
          data-adjust-replace=""
          disabled={!each.stacks}
          onClick={() => setReplacing(true)}
        >
          {strings.t(M.replace)}
        </button>
      ) : (
        <div
          className="flex flex-col gap-1 rounded-[6px] p-2 text-[11px]"
          style={{ background: "var(--pg-muted)" }}
          data-adjust-replace-preview=""
        >
          <span>{strings.t(M.discards)}</span>
          <ul>
            {each.ids.map((id) => {
              const ops = list(id) ?? [];
              if (ops.length === 0) return null;
              const name = names.get(itemKey(id)) ?? id.kind;
              return (
                <li key={itemKey(id)} data-adjust-discard={name}>
                  {name}: {ops.map((o) => opName(strings, o)).join(", ")}
                </li>
              );
            })}
          </ul>
          <div className="flex justify-end gap-1.5">
            <button
              type="button"
              className={button}
              onClick={() => setReplacing(false)}
            >
              {strings.t(M.cancel)}
            </button>
            <button
              type="button"
              className={button}
              data-adjust-replace-confirm=""
              onClick={() => {
                each.replace(pending ? [pending] : []);
                setPending(null);
                setReplacing(false);
              }}
            >
              {strings.t(M.confirm)}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

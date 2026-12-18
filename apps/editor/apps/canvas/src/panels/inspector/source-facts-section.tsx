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

// Direct Layout 11.22 — what the engine knows about a picture's source,
// as readouts the user can select and copy but never edit: its size in
// pixels, its effective and actual resolution, its colour space (X-Ray's
// link facts, engine ADRs 1309 and 1393), and, when its frame is locked,
// whose lock it is: the frame's own, its layer's, its frame's, the role's
// or the master's it is inherited from. A master's item is edited on the
// master; "Show master" opens the master pages where the editor offers
// that route (a restricted embed withholds it, and then nothing here
// leads there).

import { useEffect, useRef, useState } from "react";

import {
  changesTheDocument,
  type ElementId,
  type Explanation,
} from "@paged-media/client";
import {
  Icon,
  ReadoutValue,
  useCanvasClient,
  useRegistries,
  useRegistryView,
  useSelection,
  type ReadoutState,
} from "@paged-media/shell";
import { defineMessages, useStrings } from "@paged-media/strings";

export const SOURCE_FACTS = defineMessages("app.sourceFacts", {
  imageSize: "Image size",
  pixels: "{width} × {height} px",
  effective: "Effective resolution",
  actual: "Actual resolution",
  ppi: "{ppi} ppi",
  colorSpace: "Color space",
  unassigned: "Unassigned",
  locked: "Frame position locked",
  byItem: "Locked",
  byContainer: "Locked with its frame",
  byLayer: "On the locked layer {layer}",
  byRole: "Your role, {role}, may not move it",
  byMaster: "Inherited from {master}",
  showMaster: "Show master",
});

/** The command that opens the master pages. */
export const SHOW_MASTERS = "paged.panel.show.paged.master-pages";

type LockReason = Explanation["lock"]["reasons"][number];

/** Why the frame cannot move, in the editor's words. PURE (given `t`). */
export function lockWords(
  reason: LockReason | undefined,
  t: (key: string, p?: Record<string, string | number>) => string,
): string {
  switch (reason?.kind) {
    case "layer":
      return t(SOURCE_FACTS.byLayer, { layer: reason.name });
    case "container":
      return t(SOURCE_FACTS.byContainer);
    case "role":
      return t(SOURCE_FACTS.byRole, { role: reason.role });
    case "master":
      return t(SOURCE_FACTS.byMaster, { master: reason.name });
    default:
      return t(SOURCE_FACTS.byItem);
  }
}

/** The explanation of the one selected item, re-read when the document
 *  changes; null with no single item or while it reads. */
function useExplanation(item: ElementId | null): Explanation | null {
  const client = useCanvasClient();
  const [x, setX] = useState<Explanation | null>(null);
  const runRef = useRef(0);
  const key = item ? JSON.stringify(item) : "";
  useEffect(() => {
    const target: ElementId | null = key
      ? (JSON.parse(key) as ElementId)
      : null;
    const refresh = () => {
      const run = ++runRef.current;
      if (!target) {
        setX(null);
        return;
      }
      void client
        .explain(target)
        .catch(() => null)
        .then((read) => {
          if (run === runRef.current) setX(read);
        });
    };
    refresh();
    return client.subscribe((msg) => {
      if (changesTheDocument(msg)) refresh();
    });
  }, [client, key]);
  return x;
}

export function SourceFactsSection() {
  const strings = useStrings();
  const t = (k: string, p?: Record<string, string | number>) => strings.t(k, p);
  const { elementSelection } = useSelection();
  const item = elementSelection.length === 1 ? elementSelection[0]! : null;
  const x = useExplanation(item);
  const registries = useRegistries();
  const commands = useRegistryView(registries.commands);
  // Whether this editor offers the route to the master pages at all.
  const canShowMaster =
    commands.get(SHOW_MASTERS) !== undefined &&
    (commands.offered?.(SHOW_MASTERS) ?? true);
  const link = x?.link ?? null;
  const lock = x?.lock.locked ? x.lock.reasons[0] : null;
  const master = lock?.kind === "master" ? lock : null;
  // A fact the engine does not know is Unavailable, never a value
  // (Direct Layout 11.22).
  const unknown: ReadoutState = { state: "unavailable" };
  const facts: [string, string, ReadoutState][] = link
    ? [
        [
          "size",
          t(SOURCE_FACTS.imageSize),
          link.pixelSize
            ? {
                state: "value",
                text: t(SOURCE_FACTS.pixels, {
                  width: link.pixelSize[0],
                  height: link.pixelSize[1],
                }),
              }
            : unknown,
        ],
        [
          "effective",
          t(SOURCE_FACTS.effective),
          link.effectivePpi
            ? {
                state: "value",
                text: t(SOURCE_FACTS.ppi, {
                  ppi: Math.round(link.effectivePpi),
                }),
              }
            : unknown,
        ],
        [
          "actual",
          t(SOURCE_FACTS.actual),
          link.actualPpi
            ? {
                state: "value",
                text: t(SOURCE_FACTS.ppi, { ppi: Math.round(link.actualPpi) }),
              }
            : unknown,
        ],
        [
          "colorSpace",
          t(SOURCE_FACTS.colorSpace),
          {
            state: "value",
            text: link.colorspace ?? t(SOURCE_FACTS.unassigned),
          },
        ],
      ]
    : [];
  if (!link && !lock) return null;
  return (
    <div
      className="flex flex-col gap-[6px] px-3 pb-3 text-[11px]"
      data-source-facts=""
    >
      {facts.length > 0 && (
        <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-3 gap-y-[3px]">
          {facts.map(([id, label, value]) => (
            <div key={id} className="contents" data-source-fact={id}>
              <dt style={{ color: "var(--pg-muted-fg)" }}>{label}</dt>
              <dd className="m-0 select-text">
                <ReadoutValue readout={value} />
              </dd>
            </div>
          ))}
        </dl>
      )}
      {lock !== null && (
        <div
          className="flex items-center gap-2"
          data-source-lock={lock?.kind ?? "item"}
        >
          <span className="flex-1 select-text">
            <span
              style={{
                display: "inline-flex",
                verticalAlign: "-1px",
                marginRight: 4,
                color: "var(--pg-text-secondary)",
              }}
            >
              <Icon name="ui-lock" size={10} />
            </span>
            {t(SOURCE_FACTS.locked)} · {lockWords(lock ?? undefined, t)}
          </span>
          {master && canShowMaster ? (
            <button
              type="button"
              data-show-master={master.id}
              className="h-[22px] rounded-[5px] border px-[8px] text-[10.5px]"
              style={{ borderColor: "var(--pg-control-border)" }}
              onClick={() =>
                void commands.invoke(SHOW_MASTERS).catch(() => undefined)
              }
            >
              {t(SOURCE_FACTS.showMaster)}
            </button>
          ) : null}
        </div>
      )}
    </div>
  );
}

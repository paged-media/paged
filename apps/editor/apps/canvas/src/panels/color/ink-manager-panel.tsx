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

// Concept 2 — the Ink Manager: the production surface between
// swatches and export. One row per spot ink (derived from the spot
// swatches) with output-time settings — convert-to-process and
// alias-to-another-ink — plus the global "Use Standard Lab Values
// for Spots" toggle. None of these edit the swatch identity (AC-8):
// they are separations decisions, consumed by the PDF export
// (Concept 3) and, for standard-Lab, by the preview resolver.
//
// Direct Layout 19.08: an alias is staged, not written, when it is
// chosen. While aliases are staged the panel shows the plate count they
// make ("6 plates → 5 plates") and which inks come to share a plate;
// "Apply aliases" writes them as one batch of `set`s (one undo step), and
// Cancel drops them. An alias loop is refused before anything is written,
// naming its plates; an alias to an ink that is itself an alias prints on
// the plate its chain ends at and is written as that plate (`ink-plates.ts`).
// Separations, the plates as they print, is one click away; the panel does
// not draw plates itself.

import { useCallback, useEffect, useState } from "react";

import {
  useCanvasClient,
  useRegistries,
  useRegistryView,
} from "@paged-media/shell";
import type { InkSummary, Mutation } from "@paged-media/client";
import { onDocumentChange } from "@paged-media/client";
import {
  FieldSelect,
  LoadFailed,
  Refusal,
  StatusLine,
  refusalText,
} from "@paged-media/panel-kit";
import { defineMessages, useStrings } from "@paged-media/strings";

import {
  aliasLoops,
  aliasWrites,
  destinationOf,
  plateCount,
  sharedPlates,
  stagedChanges,
  withStaged,
  type StagedAliases,
} from "./ink-plates";
import { swatchAddress } from "./swatch-model";

const M = defineMessages("app.inkManagerPanel", {
  standardLab: "Use Standard Lab Values for Spots",
  processCyan: "Process Cyan",
  processMagenta: "Process Magenta",
  processYellow: "Process Yellow",
  processBlack: "Process Black",
  spotInk: "Spot ink",
  convertToProcess: "Convert to process at output",
  aliasHint: "Output as another ink's plate",
  ownPlate: "own plate",
  empty: "No spot inks in this document.",
  footnote:
    "Output-time settings — the swatches themselves are never modified. Consumed by PDF separations at export.",
  loadFailed: "The document's inks could not be read.",
  inkSetting: "The output setting of {name}",
  writeFailed: "{what} was not changed: {reason}",
  plates: "Plates",
  plateTotal: "{count, plural, one {# plate} other {# plates}}",
  separations: "Separations",
  separationsHint: "Opens the Separations panel: the plates as they print",
  processInks: "Process inks",
  spotInks: "Spot inks",
  outputOwn: "Own plate",
  outputPlate: "Output plate · {plate}",
  outputThrough: "Output plate · {plate}, through {through}",
  outputProcess: "Output plate · process",
  outputProcessThrough: "Output plate · process, as {ink} converts",
  outputLoop: "Output plate · none: the aliases loop",
  staged: "Not applied",
  platePreview:
    "{before, plural, one {# plate} other {# plates}} → {after, plural, one {# plate} other {# plates}}.",
  shared: "{inks} share one output plate.",
  loop: "These aliases loop: {chain}. Give one of these inks its own plate or another alias.",
  chainNote:
    "An alias to an ink that is itself an alias prints on the plate its chain ends at, and is written as that plate.",
  cancel: "Cancel",
  applyAliases: "Apply aliases",
  aliasesFailed: "The aliases were not applied: {reason}",
});

/** The process plates, with their words. */
const PROCESS = [
  ["Cyan", M.processCyan],
  ["Magenta", M.processMagenta],
  ["Yellow", M.processYellow],
  ["Black", M.processBlack],
] as const;

/** The command that opens the Separations panel. */
const SEPARATIONS = "paged.panel.show.paged.separations";

export function InkManagerPanel() {
  const strings = useStrings();
  const client = useCanvasClient();
  const registries = useRegistries();
  const commands = useRegistryView(registries.commands);
  const [inks, setInks] = useState<InkSummary[]>([]);
  const [standardLab, setStandardLab] = useState(false);
  // Why the inks could not be read: never "no spot inks" (Direct Layout,
  // PP). And why the last write did not land, until the next one.
  const [loadError, setLoadError] = useState<string | null>(null);
  const [writeError, setWriteError] = useState<string | null>(null);
  // The aliases chosen and not applied yet (Direct Layout 19.08).
  const [staged, setStaged] = useState<StagedAliases>({});

  // eslint-disable-next-line no-restricted-syntax -- keeps an effect dependency stable (ADR 229)
  const refresh = useCallback(() => {
    void Promise.all([
      client.collection<InkSummary>("inks"),
      client.documentMeta(),
    ]).then(
      ([i, m]) => {
        setInks([...i]);
        setStandardLab(m.useStandardLabForSpots ?? false);
        setLoadError(null);
      },
      (err: unknown) =>
        setLoadError(err instanceof Error ? err.message : String(err)),
    );
  }, [client]);

  useEffect(() => {
    refresh();
    const off = onDocumentChange(client, () => refresh());
    return off;
  }, [client, refresh]);

  // A write the engine refused, or that never reached it, changes nothing
  // on screen (`revert` puts back what was shown first) and says so.
  const write = (mutation: Mutation, what: string, revert?: () => void) => {
    setWriteError(null);
    const failed = (reason: unknown) => {
      revert?.();
      setWriteError(
        strings.t(M.writeFailed, { what, reason: refusalText(reason) }),
      );
    };
    void client.mutate(mutation).then((reply) => {
      if (reply.kind === "mutationFailed") failed(reply.payload.error);
    }, failed);
  };

  // The rows show the engine's values: a refused write leaves them as
  // they were, and the next read after a landed one shows the change.
  // Converting writes at once and keeps the alias the engine holds.
  const setConvert = (ink: InkSummary, convertToProcess: boolean) => {
    write(
      {
        op: "setInkSetting",
        args: {
          spotId: ink.spotId,
          convertToProcess,
          aliasTo: ink.aliasTo ?? null,
        },
      } as Mutation,
      strings.t(M.inkSetting, { name: ink.name }),
    );
  };

  const toggleStandardLab = (enabled: boolean) => {
    setStandardLab(enabled); // optimistic, put back if the write fails
    write(
      { op: "setUseStandardLabForSpots", args: { enabled } } as Mutation,
      strings.t(M.standardLab),
      () => setStandardLab(!enabled),
    );
  };

  // What the staged aliases make of the plates.
  const next = withStaged(inks, staged);
  const changed = new Set(stagedChanges(inks, staged).map((i) => i.spotId));
  const loops = aliasLoops(next);
  const looping = new Set(loops.flat());
  const writes = aliasWrites(inks, staged);
  const nameOf = (id: string) => inks.find((i) => i.spotId === id)?.name ?? id;
  const list = (ids: string[]) =>
    new Intl.ListFormat(strings.locale, { type: "conjunction" }).format(
      ids.map(nameOf),
    );
  const shared = sharedPlates(next).filter((p) =>
    p.inks.some((id) => changed.has(id)),
  );
  const chained = [...changed].some((id) => {
    const to = destinationOf(next, id);
    return to.kind === "spot" && to.through.length > 0;
  });

  const output = (ink: InkSummary) => {
    const to = destinationOf(next, ink.spotId);
    switch (to.kind) {
      case "own":
        return strings.t(M.outputOwn);
      case "loop":
        return strings.t(M.outputLoop);
      case "process":
        return to.through === null
          ? strings.t(M.outputProcess)
          : strings.t(M.outputProcessThrough, { ink: nameOf(to.through) });
      case "spot":
        return to.through.length === 0
          ? strings.t(M.outputPlate, { plate: nameOf(to.plate) })
          : strings.t(M.outputThrough, {
              plate: nameOf(to.plate),
              through: to.through.map(nameOf).join(" → "),
            });
    }
  };

  const stage = (ink: InkSummary, aliasTo: string | null) => {
    setWriteError(null);
    setStaged((was) => ({ ...was, [ink.spotId]: aliasTo }));
  };
  const cancel = () => {
    setWriteError(null);
    setStaged({});
  };
  const applyAliases = () => {
    if (writes === null || writes.length === 0) return;
    setWriteError(null);
    const failed = (reason: unknown) =>
      setWriteError(
        strings.t(M.aliasesFailed, { reason: refusalText(reason) }),
      );
    const mutation = {
      op: "batch",
      args: {
        ops: writes.map((w) => ({
          op: "set",
          args: {
            address: swatchAddress(w.spotId),
            path: "inkAliasTo",
            value: { type: "text", value: w.aliasTo ?? "" },
          },
        })),
      },
    } as Mutation;
    void client.mutate(mutation).then((reply) => {
      if (reply.kind === "mutationFailed") failed(reply.payload.error);
      else setStaged({});
    }, failed);
  };

  if (loadError !== null) {
    return (
      <div className="p-3 text-sm" data-ink-manager="failed">
        <LoadFailed
          message={strings.t(M.loadFailed)}
          detail={loadError}
          onRetry={refresh}
        />
      </div>
    );
  }

  const heading =
    "text-[10px] uppercase tracking-wide text-muted-foreground pt-1";
  const button = "text-xs border border-input rounded px-2 py-0.5";
  const separations = commands.get(SEPARATIONS) !== undefined;

  return (
    <div className="p-3 text-sm flex flex-col gap-2" data-ink-manager="ready">
      <div className="flex items-center gap-2 text-xs" data-ink-plates="">
        <span className="font-medium">{strings.t(M.plates)}</span>
        <span
          className="pg-value flex-1"
          data-ink-plate-count={plateCount(inks)}
        >
          {strings.t(M.plateTotal, { count: plateCount(inks) })}
        </span>
        {separations && (
          <button
            type="button"
            className={button}
            data-action="open-separations"
            title={strings.t(M.separationsHint)}
            onClick={() => void commands.invoke(SEPARATIONS)}
          >
            {strings.t(M.separations)}
          </button>
        )}
      </div>

      {/* Process plates — informational rows. */}
      <div className={heading}>{strings.t(M.processInks)}</div>
      <ul className="text-xs">
        {PROCESS.map(([p, label]) => (
          <li
            key={p}
            className="flex items-center gap-2 px-1 py-0.5 border-b border-input/30 text-muted-foreground"
            data-ink-process={p.toLowerCase()}
          >
            <span
              className="w-3 h-3 rounded-sm border border-input"
              style={{
                background: {
                  Cyan: "#00b7eb",
                  Magenta: "#ec008c",
                  Yellow: "#ffe600",
                  Black: "#000",
                }[p],
              }}
            />
            <span className="flex-1">{strings.t(label)}</span>
          </li>
        ))}
      </ul>

      <div className={heading}>{strings.t(M.spotInks)}</div>
      <ul className="text-xs">
        {inks.map((ink) => (
          <li
            key={ink.spotId}
            className="flex flex-col gap-0.5 px-1 py-1 border-b border-input/30"
            data-ink-spot={ink.spotId}
            data-ink-staged={changed.has(ink.spotId) ? "" : undefined}
            data-ink-conflict={looping.has(ink.spotId) ? "" : undefined}
          >
            <div className="flex items-center gap-2">
              <span
                className="w-3 h-3 rounded-full border border-input"
                title={strings.t(M.spotInk)}
                style={{ background: "var(--status-draft)" }}
              />
              <span className="flex-1 truncate" title={ink.name}>
                {ink.name}
              </span>
              <label
                className="flex items-center gap-1 text-[10px]"
                title={strings.t(M.convertToProcess)}
              >
                <input
                  type="checkbox"
                  data-action="convert-to-process"
                  checked={ink.convertToProcess}
                  onChange={(e) => setConvert(ink, e.target.checked)}
                />
                →CMYK
              </label>
              <FieldSelect
                className="text-[10px] border border-input rounded max-w-[80px]"
                data-action="alias-ink"
                aria-label={strings.t(M.aliasHint)}
                title={strings.t(M.aliasHint)}
                value={next.find((i) => i.spotId === ink.spotId)?.aliasTo ?? ""}
                onChange={(e) => stage(ink, e.target.value || null)}
              >
                <option value="">{strings.t(M.ownPlate)}</option>
                {inks
                  .filter((other) => other.spotId !== ink.spotId)
                  .map((other) => (
                    <option key={other.spotId} value={other.spotId}>
                      {other.name}
                    </option>
                  ))}
              </FieldSelect>
            </div>
            <div className="flex items-center gap-2 pl-5 text-[10px] text-muted-foreground">
              <span className="flex-1" data-ink-output={ink.spotId}>
                {output(ink)}
              </span>
              {changed.has(ink.spotId) && <span>{strings.t(M.staged)}</span>}
            </div>
          </li>
        ))}
        {inks.length === 0 && (
          <li className="px-1 py-1 text-muted-foreground" data-inks="empty">
            {strings.t(M.empty)}
          </li>
        )}
      </ul>

      <label className="flex items-center gap-2 text-xs">
        <input
          type="checkbox"
          data-action="standard-lab"
          checked={standardLab}
          onChange={(e) => toggleStandardLab(e.target.checked)}
        />
        {strings.t(M.standardLab)}
      </label>

      {loops.length > 0 && (
        <Refusal
          attr="data-ink-loop"
          text={loops
            .map((loop) =>
              strings.t(M.loop, {
                chain: [...loop, loop[0]!].map(nameOf).join(" → "),
              }),
            )
            .join(" ")}
        />
      )}
      {changed.size > 0 && (
        <div className="flex flex-col gap-1" data-ink-staged-aliases="">
          <StatusLine attr="data-ink-plate-preview">
            {[
              strings.t(M.platePreview, {
                before: plateCount(inks),
                after: plateCount(next),
              }),
              ...shared.map((p) => strings.t(M.shared, { inks: list(p.inks) })),
            ].join(" ")}
          </StatusLine>
          {chained && (
            <div
              className="text-[10px] text-muted-foreground"
              data-ink-chain-note=""
            >
              {strings.t(M.chainNote)}
            </div>
          )}
          <div className="flex justify-end gap-2">
            <button
              type="button"
              className={button}
              data-action="cancel-aliases"
              onClick={cancel}
            >
              {strings.t(M.cancel)}
            </button>
            <button
              type="button"
              className={button}
              data-action="apply-aliases"
              disabled={writes === null}
              onClick={applyAliases}
            >
              {strings.t(M.applyAliases)}
            </button>
          </div>
        </div>
      )}
      <Refusal text={writeError} attr="data-ink-write-error" />
      <div className="text-[10px] text-muted-foreground">
        {strings.t(M.footnote)}
      </div>
    </div>
  );
}

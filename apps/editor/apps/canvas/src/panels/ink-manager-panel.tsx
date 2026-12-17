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

import { useCallback, useEffect, useState } from "react";

import { useCanvasClient } from "@paged-media/shell";
import type { InkSummary, Mutation } from "@paged-media/client";
import { onDocumentChange } from "@paged-media/client";
import { LoadFailed, Refusal, refusalText } from "@paged-media/panel-kit";
import { defineMessages, useStrings } from "@paged-media/strings";

const M = defineMessages("app.inkManagerPanel", {
  standardLab: "Use Standard Lab Values for Spots",
  inks: "Inks",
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
});

/** The process plates, with their words. */
const PROCESS = [
  ["Cyan", M.processCyan],
  ["Magenta", M.processMagenta],
  ["Yellow", M.processYellow],
  ["Black", M.processBlack],
] as const;

export function InkManagerPanel() {
  const strings = useStrings();
  const client = useCanvasClient();
  const [inks, setInks] = useState<InkSummary[]>([]);
  const [standardLab, setStandardLab] = useState(false);
  // Why the inks could not be read: never "no spot inks" (Direct Layout,
  // PP). And why the last write did not land, until the next one.
  const [loadError, setLoadError] = useState<string | null>(null);
  const [writeError, setWriteError] = useState<string | null>(null);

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
  const setInk = (ink: InkSummary, patch: Partial<InkSummary>) => {
    write(
      {
        op: "setInkSetting",
        args: {
          spotId: ink.spotId,
          convertToProcess: patch.convertToProcess ?? ink.convertToProcess,
          aliasTo:
            patch.aliasTo !== undefined ? patch.aliasTo : (ink.aliasTo ?? null),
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

  return (
    <div className="p-3 text-sm flex flex-col gap-2" data-ink-manager="ready">
      <label className="flex items-center gap-2 text-xs">
        <input
          type="checkbox"
          data-action="standard-lab"
          checked={standardLab}
          onChange={(e) => toggleStandardLab(e.target.checked)}
        />
        {strings.t(M.standardLab)}
      </label>

      {/* Process plates — informational rows. */}
      <div className="text-[10px] uppercase tracking-wide text-muted-foreground pt-1">
        {strings.t(M.inks)}
      </div>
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
        {inks.map((ink) => (
          <li
            key={ink.spotId}
            className="flex items-center gap-2 px-1 py-1 border-b border-input/30"
            data-ink-spot={ink.spotId}
          >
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
                onChange={(e) =>
                  setInk(ink, { convertToProcess: e.target.checked })
                }
              />
              →CMYK
            </label>
            <select
              className="text-[10px] border border-input rounded max-w-[80px]"
              data-action="alias-ink"
              title={strings.t(M.aliasHint)}
              value={ink.aliasTo ?? ""}
              onChange={(e) => setInk(ink, { aliasTo: e.target.value || null })}
            >
              <option value="">{strings.t(M.ownPlate)}</option>
              {inks
                .filter((other) => other.spotId !== ink.spotId)
                .map((other) => (
                  <option key={other.spotId} value={other.spotId}>
                    {other.name}
                  </option>
                ))}
            </select>
          </li>
        ))}
        {inks.length === 0 && (
          <li className="px-1 py-1 text-muted-foreground" data-inks="empty">
            {strings.t(M.empty)}
          </li>
        )}
      </ul>
      <Refusal text={writeError} attr="data-ink-write-error" />
      <div className="text-[10px] text-muted-foreground">
        {strings.t(M.footnote)}
      </div>
    </div>
  );
}

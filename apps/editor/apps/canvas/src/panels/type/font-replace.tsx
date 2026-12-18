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

// Fonts ▸ Replace… (the brief's 17.07): one face the text asks for, set in
// another face the document resolves, as ONE `replaceFont` (one undo step,
// engine ADR 1394). Only faces that resolve are offered. Before anything is
// written the replacement is dry-run on a copy of the document: the pages
// it sets anew and any story it would leave overset are named; Cancel
// writes nothing.

import { useState } from "react";

import {
  CockpitBtn,
  CockpitRow,
  mutateReported,
  useCanvasClient,
} from "@paged-media/shell";
import type { PageSummary } from "@paged-media/client";
import { FieldSelect } from "@paged-media/panel-kit";
import { defineMessages, useStrings } from "@paged-media/strings";

import { useEngineRead } from "../../document/use-engine-read";
import {
  faceKey,
  faceName,
  folio,
  pagesNamed,
  previewReplace,
  replaceMutation,
  type Face,
} from "./font-actions";

export const R = defineMessages("app.fontReplace", {
  replaceWith: "Replace with",
  noCandidate:
    "No face of this document resolves yet: load one, or set text in an installed face first.",
  checking: "Checking the pages…",
  changes:
    "{count, plural, one {Sets page {pages} anew.} other {Sets pages {pages} anew.}}",
  noChange: "No page changes.",
  overset:
    "{count, plural, one {Leaves # story overset.} other {Leaves # stories overset.}}",
  refused: "Cannot replace: {reason}",
  cancel: "Cancel",
  replace: "Replace",
  action: "Replace font",
  oneStep: "Every use changes in one step; Undo puts them back.",
});

const INPUT =
  "h-[28px] w-full rounded-[6px] border border-input bg-background px-2 text-[12px] text-foreground";
const MUTED = { color: "var(--pg-muted-fg)", lineHeight: 1.45 };

/** Pages by folio, as a list ("6 and 14"). */
export function folioList(
  locale: string,
  pages: readonly PageSummary[],
): string {
  return new Intl.ListFormat(locale, { type: "conjunction" }).format(
    pages.map(folio),
  );
}

export function FontReplace({
  face,
  candidates,
  pages,
  onClose,
}: {
  face: Face;
  /** Faces of this document that resolve (not `face`). */
  candidates: readonly Face[];
  pages: readonly PageSummary[];
  onClose: () => void;
}) {
  const strings = useStrings();
  const client = useCanvasClient();
  const [pick, setPick] = useState(candidates[0] ? faceKey(candidates[0]) : "");
  const by = candidates.find((c) => faceKey(c) === pick) ?? candidates[0];
  const mutation = by ? replaceMutation(face, by) : null;
  const ordered = [...pages].sort((a, b) => a.index - b.index);
  const pageIds = ordered.map((p) => p.selfId);
  const preview = useEngineRead(
    mutation ? JSON.stringify(mutation) : null,
    (c) => previewReplace(c, pageIds, mutation!),
  );
  const p = preview.value;
  const changed = p ? pagesNamed(pages, p.changed) : [];
  return (
    <div
      data-font-replace={faceName(face.family, face.style)}
      className="flex flex-col gap-1 pt-1"
    >
      {!by ? (
        <div className="pg-ui-xs" style={MUTED} data-font-replace-none="">
          {strings.t(R.noCandidate)}
        </div>
      ) : (
        <>
          <CockpitRow label={strings.t(R.replaceWith)}>
            <FieldSelect
              data-font-replace-with=""
              className={INPUT}
              value={faceKey(by)}
              onChange={(e) => setPick(e.target.value)}
            >
              {candidates.map((c) => (
                <option key={faceKey(c)} value={faceKey(c)}>
                  {faceName(c.family, c.style)}
                </option>
              ))}
            </FieldSelect>
          </CockpitRow>
          <div
            className="pg-ui-xs"
            style={MUTED}
            data-font-replace-preview={
              preview.error !== null
                ? "failed"
                : p === null
                  ? "checking"
                  : p.refused !== null
                    ? "refused"
                    : "ready"
            }
            data-font-replace-pages={changed.map((x) => x.selfId).join(" ")}
          >
            {preview.error !== null
              ? strings.t(R.refused, { reason: preview.error })
              : p === null
                ? strings.t(R.checking)
                : p.refused !== null
                  ? strings.t(R.refused, { reason: p.refused })
                  : changed.length > 0
                    ? strings.t(R.changes, {
                        count: changed.length,
                        pages: folioList(strings.locale, changed),
                      })
                    : strings.t(R.noChange)}
          </div>
          {p && p.overset > 0 ? (
            <div
              className="pg-ui-xs"
              style={{ color: "var(--status-warning)" }}
              data-font-replace-overset={p.overset}
            >
              {strings.t(R.overset, { count: p.overset })}
            </div>
          ) : null}
          <div className="pg-ui-xs" style={MUTED}>
            {strings.t(R.oneStep)}
          </div>
        </>
      )}
      <div className="flex justify-end gap-[5px] pb-1">
        <CockpitBtn sm testId="font-replace-cancel" onClick={onClose}>
          {strings.t(R.cancel)}
        </CockpitBtn>
        <CockpitBtn
          sm
          primary
          testId="font-replace-apply"
          disabled={!mutation || !p || p.refused !== null}
          onClick={() => {
            if (!mutation) return;
            void mutateReported(client, mutation, {
              action: strings.t(R.action),
            }).then(onClose);
          }}
        >
          {strings.t(R.replace)}
        </CockpitBtn>
      </div>
    </div>
  );
}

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

// Outputs as a compact target selector (the brief's 21.08): the recent
// output jobs above the formats, and the sources a PNG can be drawn from —
// the page in view, or one page object alone — each with its own preview,
// pixel size and scope. The chosen source is the editor's
// (`image-source.ts`), so Export settings and the run follow it.

import type { CSSProperties } from "react";

import type { ElementId } from "@paged-media/client";
import {
  chooseOutputJob,
  itemKey,
  outputJobChoices,
  printStandardLabel,
  useCanvasClient,
  useDocument,
  useDocumentMeta,
  useEditorScope,
  usePaged,
  useOutputJob,
} from "@paged-media/shell";
import { ChoiceGroup, ChoiceRow } from "@paged-media/panel-kit";
import { defineMessages, useStrings, type Strings } from "@paged-media/strings";

import {
  setSelectedExportTarget,
  useImageSettings,
  useSelectedExportTarget,
} from "../export-targets";
import { useObjectNames } from "../object-names";
import {
  objectSource,
  pixelsAt,
  setImageSource,
  useImageSource,
  useImageSourceState,
  useSourcePreview,
  type ImageSource,
} from "./image-source";
import { useRecentJobs } from "./recent-jobs";

const M = defineMessages("app.outputsSources", {
  recent: "Recent presets",
  recentJob: "{name} · {standard}",
  pngSources: "PNG sources",
  wholePage: "Whole page {n} · Page image · {w} × {h} px",
  object: "{name} · Object image · {w} × {h} px",
  objectUnnamed: "Selected object",
  objectPick: "{name} · Object image",
  pageScope: "The whole page as it prints.",
  objectScope:
    "Only this object: the page and every other page object are left out.",
  previewFailed: "The preview could not be drawn: {error}",
  previewOf: "Preview of {name}",
});

/** The recent jobs; choosing one makes it the output job. */
export function RecentJobs() {
  const strings = useStrings();
  const scope = useEditorScope();
  const job = useOutputJob();
  const recent = useRecentJobs();
  const t = (key: string) => strings.t(key);
  const choices = outputJobChoices(scope, t);
  const rows = recent.flatMap((id) => {
    const p = choices.find((c) => c.id === id);
    return p ? [p] : [];
  });
  const selected = useSelectedExportTarget();
  if (rows.length === 0) return null;
  return (
    <section data-outputs-recent style={sectionStyle}>
      <div style={kicker}>{strings.t(M.recent)}</div>
      <ChoiceGroup label={strings.t(M.recent)}>
        {rows.map((p) => {
          const on = selected === "pdf-x4" && job.preset === p.id;
          return (
            <ChoiceRow
              key={p.id}
              data-outputs-recent-job={p.id}
              data-selected={on || undefined}
              checked={on}
              onChoose={() => {
                chooseOutputJob(scope, p.id, t);
                setSelectedExportTarget(scope, "pdf-x4");
              }}
              style={rowStyle(on)}
            >
              {strings.t(M.recentJob, {
                name: p.name,
                standard: printStandardLabel(
                  p.fields.standard ?? job.form.standard,
                ),
              })}
            </ChoiceRow>
          );
        })}
      </ChoiceGroup>
    </section>
  );
}

/** The sources a PNG is drawn from, and the chosen one's preview. */
export function PngSources() {
  const strings = useStrings();
  const scope = useEditorScope();
  const client = useCanvasClient();
  const paged = usePaged();
  const meta = useDocumentMeta();
  const { handle } = useDocument();
  const image = useImageSettings();
  const selectedTarget = useSelectedExportTarget();
  const state = useImageSourceState();
  const source = useImageSource();
  // The object a selection offers: one page item.
  const picked =
    paged.selection.elementSelection.length === 1
      ? paged.selection.elementSelection[0]!
      : null;
  const stored = state.object;
  const names = useObjectNames([stored?.item ?? null, picked]);
  const pageIds = handle?.pageIds ?? [];
  const active = Math.max(
    0,
    meta?.activePage ? pageIds.indexOf(meta.activePage) : 0,
  );
  const pageId = pageIds[active] ?? null;
  if (!handle || pageId === null) return null;
  const [pw, ph] = handle.pageSizesPt[active] ?? [612, 792];
  const page = pixelsAt(pw, ph, image.dpi);
  const nameOf = (id: ElementId) => names.get(itemKey(id)) ?? null;
  const offerPicked =
    picked !== null && (!stored || itemKey(stored.item) !== itemKey(picked));
  const isImage = selectedTarget === "image";
  const choose = (next: ImageSource) => {
    setImageSource(scope, next);
    setSelectedExportTarget(scope, "image");
  };
  const objectLabel = (name: string | null, w: number, h: number) =>
    strings.t(M.object, {
      name: name ?? strings.t(M.objectUnnamed),
      w,
      h,
    });
  const storedPx = stored
    ? pixelsAt(stored.region.width, stored.region.height, image.dpi)
    : null;
  return (
    <section data-outputs-png-sources style={sectionStyle}>
      <div style={kicker}>{strings.t(M.pngSources)}</div>
      <ChoiceGroup label={strings.t(M.pngSources)}>
        <ChoiceRow
          data-outputs-source="page"
          data-selected={(isImage && source.kind === "page") || undefined}
          checked={isImage && source.kind === "page"}
          onChoose={() => choose({ kind: "page" })}
          style={rowStyle(isImage && source.kind === "page")}
        >
          {strings.t(M.wholePage, {
            n: active + 1,
            w: page.widthPx,
            h: page.heightPx,
          })}
        </ChoiceRow>
        {stored && storedPx && (
          <ChoiceRow
            data-outputs-source="object"
            data-selected={(isImage && source.kind === "object") || undefined}
            checked={isImage && source.kind === "object"}
            onChoose={() => choose(stored)}
            style={rowStyle(isImage && source.kind === "object")}
          >
            {objectLabel(
              nameOf(stored.item) ?? stored.name,
              storedPx.widthPx,
              storedPx.heightPx,
            )}
          </ChoiceRow>
        )}
        {offerPicked && (
          <ChoiceRow
            data-outputs-source="selection"
            checked={false}
            onChoose={() =>
              void objectSource(client, picked, nameOf(picked)).then((next) => {
                if (next) choose(next);
              })
            }
            style={rowStyle(false)}
          >
            {strings.t(M.objectPick, {
              name: nameOf(picked) ?? strings.t(M.objectUnnamed),
            })}
          </ChoiceRow>
        )}
      </ChoiceGroup>
      {isImage && (
        <SourcePreview
          strings={strings}
          source={source}
          pageId={pageId}
          size={source.kind === "page" ? page : (storedPx ?? page)}
          name={
            source.kind === "page"
              ? String(active + 1)
              : (nameOf(source.item) ??
                source.name ??
                strings.t(M.objectUnnamed))
          }
        />
      )}
    </section>
  );
}

function SourcePreview({
  strings,
  source,
  pageId,
  size,
  name,
}: {
  strings: Strings;
  source: ImageSource;
  pageId: string | null;
  size: { widthPx: number; heightPx: number };
  name: string;
}) {
  const preview = useSourcePreview(source, pageId);
  return (
    <div data-outputs-preview={source.kind} style={previewStyle}>
      {preview.url ? (
        <img
          data-outputs-preview-image
          src={preview.url}
          alt={strings.t(M.previewOf, { name })}
          style={{ maxWidth: 96, maxHeight: 96, flex: "none" }}
        />
      ) : preview.error ? (
        <span data-outputs-preview-failed className="pg-ui-xs">
          {strings.t(M.previewFailed, { error: preview.error })}
        </span>
      ) : null}
      <div className="pg-ui-xs" style={{ display: "grid", gap: 2 }}>
        <span data-outputs-preview-size className="pg-value">
          {size.widthPx} × {size.heightPx} px
        </span>
        <span
          data-outputs-preview-scope
          style={{ color: "var(--pg-muted-fg)" }}
        >
          {strings.t(source.kind === "page" ? M.pageScope : M.objectScope)}
        </span>
      </div>
    </div>
  );
}

const sectionStyle: CSSProperties = {
  display: "grid",
  gap: 4,
  marginBottom: 10,
};

const kicker: CSSProperties = {
  padding: "6px 10px 2px",
  color: "var(--pg-muted-fg)",
  textTransform: "uppercase",
  letterSpacing: "0.04em",
  fontSize: 10.5,
};

const rowStyle = (on: boolean): CSSProperties => ({
  display: "flex",
  alignItems: "center",
  padding: "7px 10px",
  borderRadius: "var(--radius-lg)",
  cursor: "pointer",
  fontSize: 12.5,
  background: on ? "var(--selected-bg)" : "transparent",
});

const previewStyle: CSSProperties = {
  display: "flex",
  gap: 10,
  alignItems: "center",
  padding: "8px 10px",
  border: "1px solid var(--pg-border)",
  borderRadius: "var(--radius-lg)",
};

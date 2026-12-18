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

// Check → Fonts (`paged.fonts`; the brief's 17.07). The faces the text
// asks for, as the engine resolves them (v91, engine ADR 1389): a face the
// document lacks is set in a temporary substitute and listed first, under
// Needs attention, with what stands in for it and how many runs it sets;
// every other face under Resolved faces. The one remedy the host has is
// offered: Load face…, which gives the document the missing face's bytes
// (`registerDocumentFont`) without touching the font name the text asks
// for; Recheck reads the faces again. An unreadable inventory says so and
// offers Retry: it never reads as a document without fonts.
//
// Not shown: the pages a missing face sets text on and its first use.
// The engine does not attribute faces to pages in this version; the
// panel names the runs instead.

import { useRef, useState } from "react";

import {
  CockpitBtn,
  CockpitSection,
  ListRows,
  useCanvasClient,
  useCollectionRead,
  type ListRowSpec,
} from "@paged-media/shell";
import type { FontSummary } from "@paged-media/client";
import {
  EmptyCollection,
  LoadFailed,
  NoResults,
  offersSearch,
  Segment,
  StatusLine,
} from "@paged-media/panel-kit";
import { defineMessages, useStrings } from "@paged-media/strings";

type FontFilter = "used" | "substituted";

const M = defineMessages("app.fontsPanel", {
  loading: "Loading fonts…",
  used: "Used",
  substituted: "Substituted",
  find: "Find a family or face",
  empty: "No fonts in use. The faces the text asks for are listed here.",
  noMatch: "No family or face matches “{query}”.",
  loadFailed: "The document's fonts could not be read.",
  noneSubstituted:
    "No substituted faces: every face the text asks for resolved.",
  needsAttention: "Needs attention",
  resolvedFaces: "Resolved faces",
  unavailable: "Unavailable",
  runs: "{count, plural, one {# run} other {# runs}}",
  uses: "{count, plural, one {# use} other {# uses}}",
  substitute: "Temporary substitute · {face}",
  noSubstitute: "No substitute face: the text is not set.",
  loadFace: "Load face…",
  recheck: "Recheck",
  loadNote:
    "Loading the face keeps the font name the text asks for. Check line endings where the text runs after loading it.",
  loaded: "{face} loaded.",
  loadRefused: "{face} could not be loaded: {reason}",
});

const FILTER_LABEL: Record<FontFilter, string> = {
  used: M.used,
  substituted: M.substituted,
};

/** One face the text asks for. */
interface Face {
  family: string;
  style: string | null;
  substituted: boolean;
  substitute: string | null;
  /** Runs set in it; null when only the family's reference count is
   *  known. */
  runs: number | null;
  references: number;
}

const faceName = (family: string, style: string | null) =>
  style ? `${family} ${style}` : family;

/** Each family's faces; a family without face facts is one face. */
function facesOf(fonts: readonly FontSummary[]): Face[] {
  return fonts.flatMap((f): Face[] =>
    f.faces && f.faces.length > 0
      ? f.faces.map((r) => ({
          family: f.family,
          style: r.requestedStyle,
          substituted: r.substituted,
          substitute: r.resolvedFamily
            ? faceName(r.resolvedFamily, r.resolvedStyle)
            : null,
          runs: r.runs,
          references: f.referenceCount,
        }))
      : [
          {
            family: f.family,
            style: null,
            substituted: f.isMissing === true,
            substitute: null,
            runs: null,
            references: f.referenceCount,
          },
        ],
  );
}

export function FontsPanel() {
  const strings = useStrings();
  const client = useCanvasClient();
  const read = useCollectionRead<FontSummary>("fonts");
  const items = read.items;
  const [filter, setFilter] = useState<FontFilter>("used");
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState<Face | null>(null);
  const [outcome, setOutcome] = useState<{ ok: boolean; text: string } | null>(
    null,
  );
  const fileRef = useRef<HTMLInputElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  // A read that failed is no empty list: "No fonts in use" would be false.
  if (read.error !== null) {
    return (
      <div data-fonts-panel="failed">
        <LoadFailed
          message={strings.t(M.loadFailed)}
          detail={read.error}
          onRetry={read.retry}
          busy={read.loading}
        />
      </div>
    );
  }
  if (items === null) {
    return (
      <div
        className="p-3 text-xs text-muted-foreground"
        data-fonts-panel="loading"
      >
        {strings.t(M.loading)}
      </div>
    );
  }

  const faces = facesOf(items);
  const needle = query.trim().toLowerCase();
  const found = needle
    ? faces.filter((f) =>
        faceName(f.family, f.style).toLowerCase().includes(needle),
      )
    : faces;
  const missing = found.filter((f) => f.substituted);
  const resolved = filter === "used" ? found.filter((f) => !f.substituted) : [];
  // The query hides every face the filter keeps: no results, not "none".
  const hidden = needle !== "" && missing.length === 0 && resolved.length === 0;
  const substitutedCount = faces.filter((f) => f.substituted).length;
  const count = (f: Face) =>
    f.runs !== null
      ? strings.t(M.runs, { count: f.runs })
      : strings.t(M.uses, { count: f.references });

  const onFile = async (file: File) => {
    const face = loading;
    if (!face) return;
    const name = faceName(face.family, face.style);
    const bytes = new Uint8Array(await file.arrayBuffer());
    const reply = await client
      .registerDocumentFont(face.family, bytes, face.style)
      .catch((err: unknown) => ({
        kind: "failed",
        payload: { error: err instanceof Error ? err.message : String(err) },
      }));
    setLoading(null);
    if (reply.kind === "fontRegistered") {
      setOutcome({ ok: true, text: strings.t(M.loaded, { face: name }) });
      read.retry();
    } else {
      const error = (reply as { payload?: { error?: unknown } }).payload?.error;
      setOutcome({
        ok: false,
        text: strings.t(M.loadRefused, {
          face: name,
          reason: typeof error === "string" ? error : reply.kind,
        }),
      });
    }
  };

  const missingRows = missing.map((f) => (
    <div
      key={`${f.family}|${f.style ?? ""}`}
      className="flex flex-col gap-1 py-1.5 text-xs"
      data-font-face-missing={faceName(f.family, f.style)}
    >
      <div className="flex items-baseline gap-2">
        <span
          aria-hidden
          className="inline-block h-[7px] w-[7px] shrink-0 rounded-full"
          style={{ background: "var(--status-error)" }}
        />
        <span className="flex-1 font-semibold">
          {faceName(f.family, f.style)}
        </span>
        <span style={{ color: "var(--status-error)" }}>
          {strings.t(M.unavailable)}
        </span>
        <span className="pg-value text-muted-foreground">{count(f)}</span>
      </div>
      <div className="pl-[15px] text-muted-foreground" data-font-substitute="">
        {f.substitute
          ? strings.t(M.substitute, { face: f.substitute })
          : strings.t(M.noSubstitute)}
      </div>
      <div className="pl-[15px]">
        <CockpitBtn
          sm
          tone="soft"
          onClick={() => {
            setOutcome(null);
            setLoading(f);
            fileRef.current?.click();
          }}
          testId={`font-load-face:${faceName(f.family, f.style)}`}
        >
          {strings.t(M.loadFace)}
        </CockpitBtn>
      </div>
    </div>
  ));

  const resolvedRows: ListRowSpec[] = resolved.map((f) => ({
    key: `${f.family}|${f.style ?? ""}`,
    dot: "ready",
    icon: "panel-fonts",
    primary: faceName(f.family, f.style),
    secondary: count(f),
  }));

  return (
    <div data-fonts-panel="ready">
      <input
        ref={fileRef}
        type="file"
        accept=".ttf,.otf,.woff,.woff2,font/ttf,font/otf,font/woff,font/woff2"
        hidden
        data-font-file=""
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void onFile(file);
        }}
      />
      <div className="flex gap-1 px-3 pt-3">
        {(["used", "substituted"] as FontFilter[]).map((f) => (
          <Segment
            key={f}
            pressed={filter === f}
            data-font-filter={f}
            onClick={() => setFilter(f)}
            className="text-xs px-2 h-[24px] rounded-[6px] border inline-flex items-center gap-1"
            style={{
              borderColor:
                filter === f ? "var(--pg-primary)" : "var(--pg-border)",
              background:
                filter === f ? "var(--pg-primary-soft)" : "var(--pg-bg)",
              color: filter === f ? "var(--pg-primary)" : "var(--pg-muted-fg)",
            }}
          >
            {strings.t(FILTER_LABEL[f])}
            {f === "substituted" && substitutedCount > 0 && (
              <span
                data-missing-count
                className="text-[9.5px] font-semibold"
                style={{ color: "var(--status-error)" }}
              >
                {substitutedCount}
              </span>
            )}
          </Segment>
        ))}
      </div>
      {offersSearch(items.length, query) && (
        <div className="px-3 pt-2">
          <input
            ref={searchRef}
            type="search"
            className="h-[26px] w-full rounded-[6px] border border-input bg-transparent px-2 text-xs"
            placeholder={strings.t(M.find)}
            aria-label={strings.t(M.find)}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            data-font-find=""
          />
        </div>
      )}
      {items.length === 0 ? (
        <EmptyCollection attr="data-empty-fonts" message={strings.t(M.empty)} />
      ) : hidden ? (
        <NoResults
          attr="data-font-no-match"
          message={strings.t(M.noMatch, { query: query.trim() })}
          filters={filter === "used" ? [] : [strings.t(FILTER_LABEL[filter])]}
          search={searchRef}
          onClear={() => {
            setQuery("");
            setFilter("used");
          }}
        />
      ) : (
        <>
          {missing.length > 0 && (
            <CockpitSection title={strings.t(M.needsAttention)}>
              <div data-fonts-needs-attention="">
                {missingRows}
                <div className="py-1 text-xs text-muted-foreground">
                  {strings.t(M.loadNote)}
                </div>
                {outcome && (
                  <StatusLine
                    tone={outcome.ok ? "ok" : "error"}
                    attr="data-font-load-outcome"
                  >
                    {outcome.text}
                  </StatusLine>
                )}
                <div className="pb-2">
                  <CockpitBtn
                    sm
                    tone="soft"
                    onClick={read.retry}
                    testId="fonts-recheck"
                  >
                    {strings.t(M.recheck)}
                  </CockpitBtn>
                </div>
              </div>
            </CockpitSection>
          )}
          {filter === "substituted" && missing.length === 0 && (
            <div
              className="p-3 text-xs text-muted-foreground"
              data-fonts-missing-empty
            >
              {strings.t(M.noneSubstituted)}
            </div>
          )}
          {missing.length === 0 && outcome && (
            <div className="px-3">
              <StatusLine
                tone={outcome.ok ? "ok" : "error"}
                attr="data-font-load-outcome"
              >
                {outcome.text}
              </StatusLine>
            </div>
          )}
          {resolvedRows.length > 0 && (
            <CockpitSection title={strings.t(M.resolvedFaces)}>
              <div data-font-list>
                <ListRows
                  rows={resolvedRows}
                  label={strings.t(M.resolvedFaces)}
                />
              </div>
            </CockpitSection>
          )}
        </>
      )}
    </div>
  );
}

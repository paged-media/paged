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
// asks for, as the engine resolves them (v91, engine ADR 1389, with the
// pages and the first use of each face from protocol 92, engine ADR 1394):
// a face the document lacks is set in a temporary substitute and listed
// first, under Needs attention, with what stands in for it, how many runs
// it sets, the pages it is on and where it is first used; every other
// face under Resolved faces, with its pages.
//
// The remedies are the ones the host has:
//   · Locate first use takes the user to the first character set in the
//     face (the camera onto it, the character selected); a page of
//     Affected pages goes to that page.
//   · Load face… gives the document the missing face's bytes
//     (`registerDocumentFont`) without touching the font name the text
//     asks for; Recheck reads the faces again.
//   · Replace… sets every use in a face that resolves, as one
//     `replaceFont` (one undo step), after a dry run names the pages it
//     sets anew (font-replace.tsx).
// An unreadable inventory says so and offers Retry: it never reads as a
// document without fonts.
//
// Declared lists the fonts the document declares, its IDML's font list,
// used or not (declared-fonts.tsx; the `declaredFonts` lookup, engine ADR
// 1500).

import { useRef, useState } from "react";

import {
  CockpitBtn,
  CockpitSection,
  ListRows,
  useCanvasClient,
  useCollection,
  useCollectionRead,
  useEditorScope,
  type ListRowSpec,
} from "@paged-media/shell";
import type { FontSummary, PageSummary } from "@paged-media/client";
import {
  EmptyCollection,
  LoadFailed,
  NoResults,
  offersSearch,
  Segment,
  StatusLine,
} from "@paged-media/panel-kit";
import { defineMessages, useStrings } from "@paged-media/strings";

import { pageDoorsOf } from "../../plugins/plugin-pages";
import {
  faceKey,
  faceName,
  facesOf,
  folio,
  locateFirstUse,
  pagesNamed,
  type Face,
} from "./font-actions";
import { DeclaredFonts } from "./declared-fonts";
import { FontReplace, folioList } from "./font-replace";

type FontFilter = "used" | "substituted" | "declared";

const M = defineMessages("app.fontsPanel", {
  loading: "Loading fonts…",
  used: "Used",
  substituted: "Substituted",
  declared: "Declared",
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
  onPages: "{count} on {pages, plural, one {# page} other {# pages}}",
  substitute: "Temporary substitute · {face}",
  noSubstitute: "No substitute face: the text is not set.",
  affectedPages: "Affected pages",
  notPlaced: "None: its text is not on a page (overset or unplaced).",
  goToPage: "Go to page {page}",
  locate: "Locate first use",
  located: "Showing the first use of {face}.",
  notLocated:
    "The first use of {face} is not on a page: its text is overset or unplaced.",
  loadFace: "Load face…",
  replace: "Replace…",
  recheck: "Recheck",
  loadNote:
    "Loading the face keeps the font name the text asks for. Check line endings on the affected pages after loading it.",
  loaded: "{face} loaded.",
  loadRefused: "{face} could not be loaded: {reason}",
});

const FILTER_LABEL: Record<FontFilter, string> = {
  used: M.used,
  substituted: M.substituted,
  declared: M.declared,
};

const LINK = {
  border: "none",
  background: "transparent",
  padding: 0,
  color: "var(--pg-link, var(--pg-primary))",
  textDecoration: "underline",
  cursor: "pointer",
  font: "inherit",
} as const;

export function FontsPanel() {
  const strings = useStrings();
  const client = useCanvasClient();
  const scope = useEditorScope();
  const read = useCollectionRead<FontSummary>("fonts");
  const pages = useCollection<PageSummary>("pages") ?? [];
  const items = read.items;
  const [filter, setFilter] = useState<FontFilter>("used");
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState<Face | null>(null);
  const [replacing, setReplacing] = useState<string | null>(null);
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
  // The faces a replacement may use: the ones that resolve.
  const resolving = faces.filter((f) => !f.substituted);
  // The query hides every face the filter keeps: no results, not "none".
  const hidden = needle !== "" && missing.length === 0 && resolved.length === 0;
  const substitutedCount = faces.filter((f) => f.substituted).length;
  const runCount = (f: Face) =>
    f.runs !== null
      ? strings.t(M.runs, { count: f.runs })
      : strings.t(M.uses, { count: f.references });
  const count = (f: Face) =>
    f.pages.length > 0
      ? strings.t(M.onPages, { count: runCount(f), pages: f.pages.length })
      : runCount(f);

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

  const onLocate = async (f: Face) => {
    const name = faceName(f.family, f.style);
    const shown = f.firstUse
      ? await locateFirstUse(client, scope, f.firstUse).catch(() => false)
      : false;
    setOutcome(
      shown
        ? { ok: true, text: strings.t(M.located, { face: name }) }
        : { ok: false, text: strings.t(M.notLocated, { face: name }) },
    );
  };

  const missingRows = missing.map((f) => {
    const name = faceName(f.family, f.style);
    const onPages = pagesNamed(pages, f.pages);
    return (
      <div
        key={faceKey(f)}
        className="flex flex-col gap-1 py-1.5 text-xs"
        data-font-face-missing={name}
        data-font-face-pages={onPages.map((p) => p.selfId).join(" ")}
      >
        <div className="flex items-baseline gap-2">
          <span
            aria-hidden
            className="inline-block h-[7px] w-[7px] shrink-0 rounded-full"
            style={{ background: "var(--status-error)" }}
          />
          <span className="flex-1 font-semibold">{name}</span>
          <span style={{ color: "var(--status-error)" }}>
            {strings.t(M.unavailable)}
          </span>
          <span className="pg-value text-muted-foreground">{count(f)}</span>
        </div>
        <div
          className="pl-[15px] text-muted-foreground"
          data-font-substitute=""
        >
          {f.substitute
            ? strings.t(M.substitute, { face: f.substitute })
            : strings.t(M.noSubstitute)}
        </div>
        <div
          className="pl-[15px] text-muted-foreground"
          data-font-affected-pages={folioList(strings.locale, onPages)}
        >
          {strings.t(M.affectedPages)}
          {" · "}
          {onPages.length === 0
            ? strings.t(M.notPlaced)
            : new Intl.ListFormat(strings.locale, { type: "conjunction" })
                .formatToParts(onPages.map(folio))
                .map((part, i) => {
                  if (part.type !== "element")
                    return <span key={`s${i}`}>{part.value}</span>;
                  const p = onPages.find((x) => folio(x) === part.value)!;
                  return (
                    <button
                      key={p.selfId}
                      type="button"
                      style={LINK}
                      className="pg-value"
                      aria-label={strings.t(M.goToPage, { page: folio(p) })}
                      data-font-page={p.selfId}
                      onClick={() =>
                        void pageDoorsOf(scope).pages.goToPage(p.selfId, "page")
                      }
                    >
                      {part.value}
                    </button>
                  );
                })}
        </div>
        <div className="flex flex-wrap gap-[5px] pl-[15px]">
          <CockpitBtn
            sm
            primary
            disabled={!f.firstUse || onPages.length === 0}
            onClick={() => void onLocate(f)}
            testId={`font-locate:${name}`}
          >
            {strings.t(M.locate)}
          </CockpitBtn>
          <CockpitBtn
            sm
            tone="soft"
            onClick={() => {
              setOutcome(null);
              setLoading(f);
              fileRef.current?.click();
            }}
            testId={`font-load-face:${name}`}
          >
            {strings.t(M.loadFace)}
          </CockpitBtn>
          <CockpitBtn
            sm
            tone="soft"
            onClick={() =>
              setReplacing((r) => (r === faceKey(f) ? null : faceKey(f)))
            }
            testId={`font-replace:${name}`}
          >
            {strings.t(M.replace)}
          </CockpitBtn>
        </div>
        {replacing === faceKey(f) ? (
          <div className="pl-[15px]">
            <FontReplace
              face={f}
              candidates={resolving}
              pages={pages}
              onClose={() => setReplacing(null)}
            />
          </div>
        ) : null}
      </div>
    );
  });

  const resolvedRows: ListRowSpec[] = resolved.map((f) => ({
    key: faceKey(f),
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
        {(["used", "substituted", "declared"] as FontFilter[]).map((f) => (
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
      {filter === "declared" ? (
        <DeclaredFonts
          query={query}
          search={searchRef}
          onClear={() => setQuery("")}
        />
      ) : items.length === 0 ? (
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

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

// Cross-references (Direct Layout 20.03), a member of the References
// family.
//
// Two separate jobs. Refer to… makes a reference at the text cursor: the
// insertion point is kept while the user browses (searching, or visiting a
// target's page and coming back), the targets are the document's headings
// and named text anchors, searchable, and the result shows inline before
// anything is written ("see page 6"): a prefix, then the target as its
// page number (the default), its text, or above / below. The prefix and
// the reference go in as one undo step. Mark destination here names the
// place at the text cursor as a destination (the host's
// `paged.insert.bookmark`, which paged.doc's References dialog calls too).
// The document's cross-references are listed with what each says now,
// where it stands and where it goes, and which an update would change
// (engine ADR 1394's `crossReferences` lookup for an InDesign source, the
// `textFields` lookup for a reference made here, a Word field); Update
// cross-references rewrites them all from their destinations as one undo
// step (references/cross-reference-sources.tsx).

import { useState } from "react";

import { REFERENCE_INSERT_COMMANDS } from "@paged-media/helpers";
import {
  ListRows,
  useCanvasClient,
  useCollectionRead,
  useContentSelection,
  useDocument,
  useEditorScope,
  useRegistries,
} from "@paged-media/shell";
import type {
  CrossReferenceSummary,
  Mutation,
  PageSummary,
} from "@paged-media/client";
import { FieldSelect, refusalText } from "@paged-media/panel-kit";
import { defineMessages, useStrings } from "@paged-media/strings";
import { M as PANEL_TITLES } from "../panel-titles";

import { pageDoorsOf } from "../../plugins/plugin-pages";
import { FamilyTabs } from "../panel-family";
import { headingsOf } from "../pages/page-headings";
import { REFERENCE_PANELS, REFERENCES_FAMILY } from "./references/family";
import { byteLength, type TextSpan } from "./references/selected-words";
import {
  button,
  field,
  heading,
  line,
  Outcome,
  pageIndex,
  ReadStates,
  Reason,
  section,
} from "./references/shared";
import { useTextAnchors } from "./references/text-anchors";
import {
  fieldReferences,
  sourceRows,
  updateCrossReferences,
} from "./references/cross-reference-sources";
import { useLookup } from "../../document/use-engine-read";

const M = defineMessages("app.crossReferencesPanel", {
  loading: "Loading cross-references…",
  failed: "The cross-references could not be read.",
  empty: "No cross-references in this document.",
  update: "Update cross-references",
  referTo: "Refer to…",
  search: "Search headings and destinations",
  noTargets: "No headings or named destinations match.",
  headingTarget: "Heading · page {folio}",
  anchorTarget: "Destination",
  anchorTargetOn: "Destination · page {folio}",
  prefix: "Text before it",
  defaultPrefixPage: "see page ",
  defaultPrefixText: "see ",
  insertAs: "Insert as",
  asPage: "Page number",
  asText: "Its text",
  asAboveBelow: "Above / below",
  aboveOrBelow: "above or below",
  pageUnknown: "its page",
  result: "Reads: {text}",
  insert: "+ Insert cross-reference",
  inserted: "The cross-reference was inserted.",
  placeCursor: "Place the text cursor where it goes",
  keptAt: "Inserts at the text cursor, kept while you look around.",
  visit: "Show page {folio}",
  back: "Back to the insertion point",
  markHeading: "Mark destination here",
  destinationName: "Destination name",
  markHere: "+ Mark destination here",
});

/** What a reference can point at. */
interface Target {
  key: string;
  label: string;
  kind: "heading" | "anchor";
  level: number;
  target: { storyId: string; paragraph: number } | { bookmark: string };
  pageId: string | null;
}

/** The headings the resolver numbered and the named text anchors. */
function useTargets(): Target[] {
  const { handle, resolution } = useDocument();
  const anchors = useTextAnchors() ?? [];
  const pageIds = (handle?.pageIds ?? []).map(String);
  const numbering = resolution?.numbering ?? {};
  const headings: Target[] = headingsOf(numbering, pageIds).flatMap((h) => {
    const at = /^h:(.*):(\d+)$/.exec(h.id);
    if (!at) return [];
    return [
      {
        key: h.id,
        label: h.text,
        kind: "heading",
        level: h.level,
        target: { storyId: at[1]!, paragraph: Number(at[2]) },
        pageId: pageIds[h.pageIndex] ?? null,
      },
    ];
  });
  // A bookmark whose name starts with "_" is hidden, as Word hides it (the
  // `_Ref` one a heading reference makes): no target of its own.
  const named: Target[] = anchors
    .filter((a) => !a.name.startsWith("_"))
    .map((a) => ({
      key: `a:${a.selfId}`,
      label: a.name,
      kind: "anchor",
      level: 0,
      target: { bookmark: a.name },
      // An anchor in a heading is on the heading's page.
      pageId: numbering[`h:${a.storyId}:${a.paragraph}`]?.pageId ?? null,
    }));
  return [...headings, ...named];
}

type ReferKind = "pageNumber" | "text" | "aboveBelow";

/** Refer to…: the kept insertion point, the targets, the inline result. */
function ReferTo({
  pages,
  onOutcome,
}: {
  pages: ReturnType<typeof pageIndex>;
  onOutcome: (o: { ok: boolean; text: string }) => void;
}) {
  const strings = useStrings();
  const client = useCanvasClient();
  const scope = useEditorScope();
  const { contentSelection } = useContentSelection();
  const targets = useTargets();
  const caret: TextSpan | null =
    contentSelection && !contentSelection.cell
      ? {
          storyId: contentSelection.storyId,
          start: Math.min(contentSelection.start, contentSelection.end),
          end: Math.max(contentSelection.start, contentSelection.end),
        }
      : null;
  // The insertion point: the last text cursor, kept when the cursor goes
  // (a visit to the target's page, a click into this panel).
  const [kept, setKept] = useState<TextSpan | null>(null);
  const keyOf = (s: TextSpan | null) =>
    s ? `${s.storyId}:${s.start}:${s.end}` : "";
  if (caret && keyOf(caret) !== keyOf(kept)) setKept(caret);
  const [query, setQuery] = useState("");
  const [chosen, setChosen] = useState<string | null>(null);
  const [referTo, setReferTo] = useState<ReferKind>("pageNumber");
  const [typedPrefix, setPrefix] = useState<string | null>(null);
  const [visited, setVisited] = useState(false);
  const prefix =
    typedPrefix ??
    strings.t(
      referTo === "pageNumber" ? M.defaultPrefixPage : M.defaultPrefixText,
    );
  const q = query.trim().toLowerCase();
  const shown = targets.filter(
    (t) => q === "" || t.label.toLowerCase().includes(q),
  );
  const target = targets.find((t) => t.key === chosen) ?? null;
  const folio = target?.pageId
    ? (pages.get(target.pageId)?.folio ?? null)
    : null;
  const result =
    target === null
      ? null
      : referTo === "pageNumber"
        ? (folio ?? strings.t(M.pageUnknown))
        : referTo === "text"
          ? target.label
          : strings.t(M.aboveOrBelow);
  const insert = async () => {
    if (!kept || !target) return;
    const reference = {
      op: "insertCrossReference",
      args: {
        storyId: kept.storyId,
        offset: 0,
        contentOffset: kept.start + byteLength(prefix),
        target: target.target,
        referTo,
        hyperlink: true,
      },
    };
    const ops =
      prefix === ""
        ? [reference]
        : [
            {
              op: "insertText",
              args: { storyId: kept.storyId, offset: kept.start, text: prefix },
            },
            reference,
          ];
    const reply = await client.mutate(
      (ops.length === 1
        ? ops[0]
        : { op: "batch", args: { ops } }) as unknown as Mutation,
    );
    onOutcome(
      reply.kind === "mutationFailed"
        ? {
            ok: false,
            text: refusalText(reply.payload.error, "Cross-reference"),
          }
        : { ok: true, text: strings.t(M.inserted) },
    );
  };
  return (
    <div className={section} style={line} data-cross-reference-insert>
      <div className={heading}>{strings.t(M.referTo)}</div>
      {kept ? (
        <div className="text-[11px] text-muted-foreground" data-kept-insertion>
          {strings.t(M.keptAt)}
        </div>
      ) : (
        <Reason attr="data-place-cursor">{strings.t(M.placeCursor)}</Reason>
      )}
      <input
        className={field}
        style={line}
        aria-label={strings.t(M.search)}
        placeholder={strings.t(M.search)}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        data-xref-search
      />
      {/* An empty list is no listbox: nothing in it takes focus. */}
      {shown.length === 0 ? (
        <div
          className="text-[11px] italic text-muted-foreground px-1 py-1"
          data-xref-targets
        >
          {strings.t(M.noTargets)}
        </div>
      ) : (
        <div
          role="listbox"
          aria-label={strings.t(M.referTo)}
          className="flex flex-col max-h-[180px] overflow-y-auto"
          data-xref-targets
        >
          {shown.map((t) => {
            const page = t.pageId ? pages.get(t.pageId)?.folio : undefined;
            return (
              <button
                key={t.key}
                type="button"
                role="option"
                aria-selected={t.key === chosen}
                className="text-left text-xs rounded-[5px] px-2 py-1"
                style={{
                  paddingLeft: 8 + Math.max(0, t.level - 1) * 12,
                  background:
                    t.key === chosen ? "var(--pg-selected-ref)" : undefined,
                  color:
                    t.key === chosen ? "var(--pg-selected-ref-fg)" : undefined,
                }}
                onClick={() => {
                  setChosen(t.key);
                  setVisited(false);
                }}
                data-xref-target={t.key}
              >
                <span className="block truncate">{t.label}</span>
                <span className="block text-[10.5px] text-muted-foreground">
                  {t.kind === "heading"
                    ? strings.t(M.headingTarget, { folio: page ?? "?" })
                    : page
                      ? strings.t(M.anchorTargetOn, { folio: page })
                      : strings.t(M.anchorTarget)}
                </span>
              </button>
            );
          })}
        </div>
      )}
      <label className="text-xs text-muted-foreground flex items-center gap-2">
        {strings.t(M.prefix)}
        <input
          className={field}
          style={line}
          value={prefix}
          onChange={(e) => setPrefix(e.target.value)}
          data-xref-prefix
        />
      </label>
      <label className="text-xs text-muted-foreground flex items-center gap-2">
        {strings.t(M.insertAs)}
        <FieldSelect
          className={field}
          style={line}
          value={referTo}
          onChange={(e) => setReferTo(e.target.value as ReferKind)}
          data-refer-to
        >
          <option value="pageNumber">{strings.t(M.asPage)}</option>
          <option value="text">{strings.t(M.asText)}</option>
          <option value="aboveBelow">{strings.t(M.asAboveBelow)}</option>
        </FieldSelect>
      </label>
      {result !== null && (
        <div className="text-xs" data-xref-preview>
          {strings.t(M.result, { text: `${prefix}${result}` })}
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={button}
          style={line}
          disabled={!kept || !target}
          title={kept ? undefined : strings.t(M.placeCursor)}
          onClick={() => void insert()}
          data-insert-cross-reference
        >
          {strings.t(M.insert)}
        </button>
        {target?.pageId && folio !== null && (
          <button
            type="button"
            className={button}
            style={line}
            onClick={() => {
              void pageDoorsOf(scope).pages.goToPage(target.pageId!, "page");
              setVisited(true);
            }}
            data-xref-visit
          >
            {strings.t(M.visit, { folio })}
          </button>
        )}
        {visited && kept && (
          <button
            type="button"
            className={button}
            style={line}
            onClick={() => {
              void pageDoorsOf(scope).text.revealText(kept, true);
              setVisited(false);
            }}
            data-xref-back
          >
            {strings.t(M.back)}
          </button>
        )}
      </div>
    </div>
  );
}

/** Mark destination here: name the place at the text cursor. */
function MarkDestination() {
  const strings = useStrings();
  const registries = useRegistries();
  const { contentSelection } = useContentSelection();
  const [name, setName] = useState("");
  const caret = !!contentSelection && !contentSelection.cell;
  return (
    <div className={section} style={line} data-mark-destination>
      <div className={heading}>{strings.t(M.markHeading)}</div>
      <input
        className={field}
        style={line}
        placeholder={strings.t(M.destinationName)}
        aria-label={strings.t(M.destinationName)}
        value={name}
        onChange={(e) => setName(e.target.value)}
        data-destination-name
      />
      <button
        type="button"
        className={button}
        style={line}
        disabled={!caret || !name.trim()}
        title={caret ? undefined : strings.t(M.placeCursor)}
        onClick={() => {
          void registries.commands.invoke(REFERENCE_INSERT_COMMANDS.bookmark, {
            name,
          });
          setName("");
        }}
        data-new-destination
      >
        {strings.t(M.markHere)}
      </button>
      {!caret && <Reason>{strings.t(M.placeCursor)}</Reason>}
    </div>
  );
}

export function CrossReferencesPanel() {
  const strings = useStrings();
  const client = useCanvasClient();
  const { resolution, handle } = useDocument();
  const read = useCollectionRead<CrossReferenceSummary>("crossReferences");
  const pagesRead = useCollectionRead<PageSummary>("pages");
  const pages = pageIndex(pagesRead.items);
  const results = useLookup(handle ? { kind: "crossReferences" } : null);
  const fields = useLookup(handle ? { kind: "textFields" } : null);
  const anchors = useTextAnchors() ?? [];
  const references = fieldReferences(fields.value ?? []);
  const [outcome, setOutcome] = useState<{ ok: boolean; text: string } | null>(
    null,
  );
  const folioOf = (pageId: string) => pages.get(pageId)?.folio;
  // The lookups' failure is the list's: never read as "no references".
  const lookupError = results.error ?? fields.error;
  return (
    <div className="flex flex-col">
      <FamilyTabs
        family={REFERENCES_FAMILY}
        current={REFERENCE_PANELS.crossReferences}
      />
      <ReadStates
        read={
          lookupError !== null && read.error === null
            ? {
                ...read,
                error: lookupError,
                retry: () => {
                  results.retry();
                  fields.retry();
                  read.retry();
                },
              }
            : read
        }
        panel="data-cross-references-panel"
        loading={strings.t(M.loading)}
        failed={strings.t(M.failed)}
      >
        {(items) => {
          const rows = sourceRows(
            items,
            results.value ?? [],
            references,
            anchors,
            resolution?.numbering ?? {},
            folioOf,
            strings.t,
          );
          return (
            <div data-cross-references-panel="ready">
              {rows.length === 0 ? (
                <div
                  className="p-3 text-xs text-muted-foreground"
                  data-empty-cross-references
                >
                  {strings.t(M.empty)}
                </div>
              ) : (
                <>
                  <div data-cross-reference-list>
                    <ListRows
                      label={strings.t(PANEL_TITLES.crossReferences)}
                      rows={rows}
                    />
                  </div>
                  <div className="px-3 pb-2">
                    <button
                      type="button"
                      className={button}
                      style={line}
                      onClick={() =>
                        void updateCrossReferences(
                          client,
                          items.length > 0,
                          references,
                          strings.t,
                        ).then(setOutcome)
                      }
                      data-update-cross-references
                    >
                      {strings.t(M.update)}
                    </button>
                  </div>
                </>
              )}
              <Outcome text={outcome?.text ?? null} ok={outcome?.ok ?? true} />
              <ReferTo pages={pages} onOutcome={setOutcome} />
              <MarkDestination />
            </div>
          );
        }}
      </ReadStates>
    </div>
  );
}

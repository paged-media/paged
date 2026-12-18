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

// Generated pages (paged.data-grid, development only; Direct Layout 23.02):
// a page of the document and where its generated objects came from, read
// from the provenance the data merge stored on them
// (`generated-provenance.ts`):
//
//   · Page preview: the page (the current one, or one chosen here), and
//     how many objects on it the merge generated;
//   · Provenance: the record they show, by its key, and the pages it is
//     on; the query; the revision of the result the merge read;
//   · Reveal record opens the Records table on that query with the record
//     selected, found by its key wherever the rows now stand;
//   · Clear provenance removes the page's merge labels, one undo step.
//
// Without a key there is no record to follow: the page says Unknown source
// and Reveal record is off. The position a label also records is never
// used to guess one.

import { useEffect, useRef, useState } from "react";

import {
  onDocumentChange,
  type CanvasClient,
  type PageSummary,
} from "@paged-media/client";
import {
  CockpitBtn,
  CockpitRow,
  CockpitSection,
  useCanvasClient,
  useCockpitActions,
  useCollection,
  useCurrentPage,
  useDataService,
  useDocument,
  useEditorScope,
  type PanelProps,
} from "@paged-media/shell";
import { refusalText, status } from "@paged-media/panel-kit";
import { defineMessages, useStrings } from "@paged-media/strings";

import {
  clearProvenanceMutation,
  generatedItems,
  pageProvenance,
  pageRun,
  recordKeyOf,
  type GeneratedItem,
} from "./generated-provenance";
import { DATA_PANEL_ID, recordRevealOf } from "./record-reveal";

const M = defineMessages("app.generatedPages", {
  preview: "Page preview",
  provenance: "Provenance",
  page: "Page",
  pageName: "Page {name}",
  previousPage: "Previous page",
  nextPage: "Next page",
  generated: "Generated objects",
  frames: "{count, plural, one {# frame} other {# frames}}",
  recordChoice: "Record shown",
  onePage: "Page {pages}",
  somePages: "Pages {pages}",
  recordPages: "{key} · {pages}",
  source: "Source",
  revision: "Revision",
  unknown: "Unknown source",
  byPosition:
    "These objects name their record only by where it stood among the rows, and rows move: no record is guessed from it.",
  noProvenance: "No object on this page carries a data merge's provenance.",
  reveal: "Reveal record",
  revealHint: "Open the record in the Records table, found by its key",
  clear: "Clear provenance",
  clearHint: "Remove the merge labels of this page's objects (one undo step)",
  noTable: "The data has no query {query} to show the record in.",
  noKey: "The query {query} does not name its records by key.",
  clearFailed: "The provenance was not cleared: {reason}",
  noDocument: "No document is open.",
});

/** The generated items of document `docId` and the page each is on,
 *  re-read as the document changes; null until read. */
function useGenerated(
  client: CanvasClient,
  docId: string | null,
): { item: GeneratedItem; pageId: string | null }[] | null {
  const [read, setRead] = useState<{
    docId: string;
    items: { item: GeneratedItem; pageId: string | null }[];
  } | null>(null);
  useEffect(() => {
    if (docId === null) return;
    let live = true;
    const load = async () => {
      const items = generatedItems(await client.sceneTree());
      const geometry =
        items.length > 0
          ? await client.elementGeometry(items.map((i) => i.id))
          : [];
      const pageOf = new Map(
        geometry.map((g) => [
          `${g.id.kind}:${String(g.id.id)}`,
          g.pageId == null ? null : String(g.pageId),
        ]),
      );
      return items.map((item) => ({
        item,
        pageId: pageOf.get(`${item.id.kind}:${String(item.id.id)}`) ?? null,
      }));
    };
    const refresh = () =>
      void load().then(
        (items) => live && setRead({ docId, items }),
        () => live && setRead({ docId, items: [] }),
      );
    refresh();
    const off = onDocumentChange(client, refresh);
    return () => {
      live = false;
      off();
    };
  }, [client, docId]);
  return read && read.docId === docId ? read.items : null;
}

const line = {
  fontSize: 12,
  lineHeight: 1.45,
  fontFamily: "var(--font-sans)",
} as const;

export function GeneratedPagesPanel(_props: PanelProps) {
  const { t } = useStrings();
  const client = useCanvasClient();
  const scope = useEditorScope();
  const cockpit = useCockpitActions();
  const service = useDataService();
  const { handle } = useDocument();
  const current = useCurrentPage();
  const pages = useCollection<PageSummary>("pages") ?? [];
  const placed = useGenerated(client, handle?.docId ?? null);
  // The page chosen here; else the current page.
  const [chosen, setChosen] = useState<string | null>(null);
  const [pick, setPick] = useState(0);
  const [refusal, setRefusal] = useState<string | null>(null);
  const sourceRef = useRef<HTMLDivElement | null>(null);

  if (!handle) {
    return (
      <p data-generated-pages="" style={{ ...line, padding: 12 }}>
        {t(M.noDocument)}
      </p>
    );
  }
  const pageIds = handle.pageIds.map(String);
  const pageId =
    chosen !== null && pageIds.includes(chosen)
      ? chosen
      : current.pageId !== null
        ? String(current.pageId)
        : (pageIds[0] ?? null);
  const index = pageId === null ? -1 : pageIds.indexOf(pageId);
  const nameOf = (i: number) =>
    pages.find((p) => p.selfId === pageIds[i])?.name ?? String(i + 1);
  const prov = pageProvenance(
    (placed ?? []).map((p) => ({
      item: p.item,
      page: p.pageId === null ? -1 : pageIds.indexOf(p.pageId),
    })),
    index,
  );
  const record = prov.records[Math.min(pick, prov.records.length - 1)] ?? null;
  const query = record?.query ?? prov.query;

  const goTo = (i: number) => {
    const id = pageIds[i];
    if (id === undefined) return;
    setChosen(id);
    setPick(0);
    setRefusal(null);
  };

  const reveal = async () => {
    if (!record) return;
    setRefusal(null);
    const tables = service ? await Promise.resolve(service.tables()) : [];
    const table = tables.find((x) => x.name === record.query);
    const key = table ? recordKeyOf(record.key, table) : null;
    if (!table || !key) {
      setRefusal(t(table ? M.noKey : M.noTable, { query: record.query ?? "" }));
      return;
    }
    recordRevealOf(scope).ask(table.name, key);
    cockpit.openPanel?.(DATA_PANEL_ID);
  };

  const clear = () => {
    if (prov.items.length === 0) return;
    setRefusal(null);
    void client.mutate(clearProvenanceMutation(prov.items)).then((reply) => {
      if (reply.kind === "mutationFailed") {
        setRefusal(
          t(M.clearFailed, { reason: refusalText(reply.payload.error) }),
        );
        return;
      }
      // The step is named for what it did (Edit ▸ Undo, History).
      const seq =
        reply.kind === "mutationApplied" ? reply.payload.appliedSeq : null;
      if (typeof seq === "number") void client.labelStep(seq, t(M.clear));
      // The button turns off with nothing left to clear: the page's
      // provenance, now Unknown source, takes the focus.
      sourceRef.current?.focus();
    });
  };

  const pagesText = (list: readonly number[]) =>
    t(list.length === 1 ? M.onePage : M.somePages, {
      pages: pageRun(list, nameOf),
    });

  return (
    <div
      data-generated-pages=""
      style={{
        display: "flex",
        flexDirection: "column",
        height: "100%",
        overflowY: "auto",
      }}
    >
      <CockpitSection title={t(M.preview)}>
        <CockpitRow label={t(M.page)}>
          <span style={{ display: "flex", gap: 6, alignItems: "center" }}>
            <select
              data-generated-page=""
              value={pageId ?? ""}
              onChange={(e) => goTo(pageIds.indexOf(e.target.value))}
              style={{ ...line, flex: 1, minWidth: 0 }}
            >
              {pageIds.map((id, i) => (
                <option key={id} value={id}>
                  {t(M.pageName, { name: nameOf(i) })}
                </option>
              ))}
            </select>
            <CockpitBtn
              sm
              testId="generated-previous"
              disabled={index <= 0}
              onClick={() => goTo(index - 1)}
            >
              {t(M.previousPage)}
            </CockpitBtn>
          </span>
        </CockpitRow>
        <CockpitRow label={t(M.generated)}>
          <span data-generated-count={prov.items.length} style={line}>
            {t(M.frames, { count: prov.items.length })}
          </span>
        </CockpitRow>
      </CockpitSection>
      <CockpitSection title={t(M.provenance)}>
        <div
          ref={sourceRef}
          tabIndex={-1}
          role="status"
          data-generated-source={record ? record.key : "unknown"}
          style={{ ...line, fontWeight: 600, marginBottom: 8, outline: "none" }}
        >
          {record
            ? t(M.recordPages, {
                key: record.key,
                pages: pagesText(record.pages),
              })
            : t(M.unknown)}
        </div>
        {!record && (
          <p
            data-generated-why=""
            style={{ ...line, color: "var(--pg-muted-fg)", margin: "0 0 8px" }}
          >
            {t(prov.items.length > 0 ? M.byPosition : M.noProvenance)}
          </p>
        )}
        {prov.records.length > 1 && (
          <CockpitRow label={t(M.recordChoice)}>
            <select
              data-generated-record=""
              value={String(Math.min(pick, prov.records.length - 1))}
              onChange={(e) => setPick(Number(e.target.value))}
              style={{ ...line, width: "100%" }}
            >
              {prov.records.map((r, i) => (
                <option key={`${r.query ?? ""}:${r.key}`} value={String(i)}>
                  {r.key}
                </option>
              ))}
            </select>
          </CockpitRow>
        )}
        {query !== null && (
          <CockpitRow label={t(M.source)}>
            <span data-generated-query="" style={line}>
              {query}
            </span>
          </CockpitRow>
        )}
        {record?.revision != null && (
          <CockpitRow label={t(M.revision)}>
            <span data-generated-revision="" style={line}>
              {record.revision}
            </span>
          </CockpitRow>
        )}
        <span title={t(M.clearHint)}>
          <CockpitBtn
            sm
            testId="generated-clear"
            disabled={prov.items.length === 0}
            onClick={clear}
          >
            {t(M.clear)}
          </CockpitBtn>
        </span>
      </CockpitSection>
      {refusal && (
        <p
          role="alert"
          data-generated-refusal=""
          style={{ ...line, color: status.error, padding: "0 12px" }}
        >
          {refusal}
        </p>
      )}
      <div
        style={{
          display: "flex",
          gap: 8,
          padding: "10px var(--density-pad)",
          borderTop: "1px solid var(--pg-border)",
          marginTop: "auto",
        }}
      >
        <span title={t(M.revealHint)}>
          <CockpitBtn
            primary
            testId="generated-reveal"
            disabled={record === null}
            onClick={() => void reveal()}
          >
            {t(M.reveal)}
          </CockpitBtn>
        </span>
        <CockpitBtn
          testId="generated-next"
          disabled={index < 0 || index >= pageIds.length - 1}
          onClick={() => goTo(index + 1)}
        >
          {t(M.nextPage)}
        </CockpitBtn>
      </div>
    </div>
  );
}

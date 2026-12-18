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

// The report of the document's own import (the brief's 22.04, "Check →
// Import"): dated, in the editor's words, with what the file pointed at and
// did not have grouped by file (a placement row goes to that placement),
// the fonts drawn in a substitute and the losses of the format. The
// Placements tab is what those links are NOW, kept apart from the dated
// record. Clearing writes the date onto the document, so a reopened
// publication says the report was cleared, never that the import was clean.

import { useState, type CSSProperties } from "react";

import type { LinkSummary } from "@paged-media/client";
import {
  itemKey,
  operationFeedbackOf,
  useCockpitActions,
  useCollectionRead,
  useEditorScope,
  usePaged,
  useRegistries,
} from "@paged-media/shell";
import { LoadFailed, space, Tab, TabList } from "@paged-media/panel-kit";
import { defineMessages, useStrings, type Strings } from "@paged-media/strings";

import {
  roundTripRisk,
  sortLosses,
  summarizeLosses,
  type CompatReport,
} from "../compatibility-report";
import {
  importRecordMutation,
  type ImportRecord,
  type MissingLinkGroup,
} from "../import-record";
import { useObjectNames } from "../../output/object-names";
import { revealItems, revealPage } from "../../../issues/reveal-targets";
import { card, kicker, linkButton, LossRow, mutedStyle } from "./loss-row";

const M = defineMessages("app.importReport", {
  tabs: "Import report",
  importTab: "Import",
  placementsTab: "Placements",
  checkedOn: "Checked on import · {when}",
  headline: "{parts}.",
  listAnd: "{rest} and {last}",
  nothingCarriedLeftOut: "Nothing was left out of this import.",
  linksUnread:
    "The links and fonts could not be read when the file opened: Links shows what they are now.",
  nothingLeftOut:
    "Nothing was left out of this import, and every link and font was found.",
  missingLinks: "{count, plural, one {# missing link} other {# missing links}}",
  fontSubstitutions:
    "{count, plural, one {# font substitution} other {# font substitutions}}",
  losses:
    "{count, plural, one {# item not carried} other {# items not carried}}",
  missingLinksHeading: "Missing links",
  fileLine:
    "{file} · {count, plural, one {# placement} other {# placements}}{pages}",
  onPages: " on {pages}",
  pageWord: "page {n}",
  pagesWord: "pages {list}",
  placementOnPage: "{name} · p. {n}",
  placementOffPage: "{name} · not on a page",
  placement: "Placement {n}",
  fontsHeading:
    "Font substitutions · {count, plural, one {# font} other {# fonts}}",
  otherFiles:
    "Other missing links · {count, plural, one {# file} other {# files}}",
  lossesHeading: "Not carried",
  roundTrip: "Round trip",
  relink: "Relink file…",
  clear: "Clear report",
  clearAction: "clear the import report",
  refused: "the engine refused the change",
  notFound: "No longer in the document.",
  nowMissing: "Still missing",
  nowLinked: "Linked",
  nowGone: "No longer in the document",
  readFailed: "The links could not be read.",
  noPlacements: "The import found no missing link.",
  cleared: "Report cleared · {when}",
  clearedOn:
    "The report of {name}, checked on import on {checked}, was cleared on {when}. Paged has not checked the import again.",
  recorded: "It listed: {parts}.",
});

/** "7, 18 and 42" in the editor's language. */
function joinList(strings: Strings, items: readonly string[]): string {
  if (items.length < 2) return items[0] ?? "";
  return strings.t(M.listAnd, {
    rest: items.slice(0, -1).join(", "),
    last: items[items.length - 1]!,
  });
}

/** "pages 7, 18 and 42". */
function pagesList(strings: Strings, pages: readonly number[]): string {
  const folios = [...new Set(pages)].map((p) => String(p + 1));
  if (folios.length === 0) return "";
  if (folios.length === 1) return strings.t(M.pageWord, { n: folios[0]! });
  return strings.t(M.pagesWord, { list: joinList(strings, folios) });
}

function when(strings: Strings, at: number): string {
  return new Date(at).toLocaleString(strings.locale, {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** The counts as one sentence: "8 missing links and 3 font
 *  substitutions." */
export function importHeadline(
  strings: Strings,
  counts: { missingLinks: number; missingFonts: number; losses: number },
): string | null {
  const parts: string[] = [];
  if (counts.missingLinks)
    parts.push(strings.t(M.missingLinks, { count: counts.missingLinks }));
  if (counts.missingFonts)
    parts.push(strings.t(M.fontSubstitutions, { count: counts.missingFonts }));
  if (counts.losses) parts.push(strings.t(M.losses, { count: counts.losses }));
  if (parts.length === 0) return null;
  return strings.t(M.headline, { parts: joinList(strings, parts) });
}

/** What a document import report counts, as its record keeps it. */
export function importCounts(report: CompatReport): {
  missingLinks: number;
  missingFonts: number;
  losses: number;
} {
  const s = summarizeLosses(report.losses);
  return {
    missingLinks: report.missingLinks?.length ?? 0,
    missingFonts: report.missingFonts?.length ?? 0,
    losses: s.total,
  };
}

export function DocumentImportCard({ report }: { report: CompatReport }) {
  const strings = useStrings();
  const scope = useEditorScope();
  const paged = usePaged();
  const [tab, setTab] = useState<"import" | "placements">("import");
  const counts = importCounts(report);
  const headline = importHeadline(strings, counts);
  const clear = () => {
    const record: ImportRecord = {
      name: report.name ?? report.format,
      format: report.format,
      importedAt: report.at,
      ...counts,
      clearedAt: Date.now(),
    };
    void paged.client.mutate(importRecordMutation(record)).then((reply) => {
      if (reply.kind !== "mutationApplied")
        operationFeedbackOf(scope).report({
          action: strings.t(M.clearAction),
          outcome: "blocked",
          reason: strings.t(M.refused),
          document: "unchanged",
          source: "paged.import-report",
        });
    });
  };
  return (
    <section
      data-import-report
      data-import-report-id={report.id}
      data-direction="import"
      data-format={report.format}
      style={card}
    >
      <TabList label={strings.t(M.tabs)} style={tabRow}>
        <Tab
          selected={tab === "import"}
          data-import-report-tab="import"
          onClick={() => setTab("import")}
          style={tabStyle(tab === "import")}
        >
          {strings.t(M.importTab)}
        </Tab>
        <Tab
          selected={tab === "placements"}
          data-import-report-tab="placements"
          onClick={() => setTab("placements")}
          style={tabStyle(tab === "placements")}
        >
          {strings.t(M.placementsTab)}
        </Tab>
      </TabList>
      <div data-import-report-checked style={mutedStyle} className="pg-value">
        {strings.t(M.checkedOn, { when: when(strings, report.at) })}
      </div>
      {tab === "import" ? (
        <ImportTab report={report} headline={headline} />
      ) : (
        <PlacementsTab
          groups={report.missingLinks ?? []}
          unread={report.linksUnread === true}
        />
      )}
      <div style={{ display: "flex", gap: space[2], flexWrap: "wrap" }}>
        {(report.missingLinks?.length ?? 0) > 0 && <RelinkButton />}
        <button
          type="button"
          data-import-report-clear
          onClick={clear}
          style={linkButton}
        >
          {strings.t(M.clear)}
        </button>
      </div>
    </section>
  );
}

function RelinkButton() {
  const strings = useStrings();
  const actions = useCockpitActions();
  return (
    <button
      type="button"
      data-import-report-relink
      onClick={() => actions.openPanel?.("paged.links")}
      style={linkButton}
    >
      {strings.t(M.relink)}
    </button>
  );
}

function ImportTab({
  report,
  headline,
}: {
  report: CompatReport;
  headline: string | null;
}) {
  const strings = useStrings();
  const paged = usePaged();
  const registries = useRegistries();
  const [missing, setMissing] = useState(false);
  const [others, setOthers] = useState(false);
  const reveal = (ids: readonly string[]) => {
    void revealItems(
      paged,
      { invoke: (id, p) => registries.commands.invoke(id, p) },
      ids,
    ).then((n) => setMissing(n === 0));
  };
  const groups = report.missingLinks ?? [];
  const fonts = report.missingFonts ?? [];
  return (
    <>
      <div data-import-report-summary style={{ fontWeight: 600 }}>
        {headline ??
          strings.t(
            report.linksUnread ? M.nothingCarriedLeftOut : M.nothingLeftOut,
          )}
      </div>
      {report.linksUnread && (
        <p data-import-report-unread style={{ ...mutedStyle, margin: 0 }}>
          {strings.t(M.linksUnread)}
        </p>
      )}
      {missing && (
        <p data-import-report-missing style={{ ...mutedStyle, margin: 0 }}>
          {strings.t(M.notFound)}
        </p>
      )}
      {groups.length > 0 && (
        <div style={sectionStyle}>
          <h4 style={kicker}>{strings.t(M.missingLinksHeading)}</h4>
          <MissingFile group={groups[0]!} onReveal={reveal} />
          {groups.length > 1 && (
            <button
              type="button"
              aria-expanded={others}
              data-import-report-other-files={groups.length - 1}
              onClick={() => setOthers((o) => !o)}
              style={linkButton}
            >
              {strings.t(M.otherFiles, { count: groups.length - 1 })}
            </button>
          )}
          {others &&
            groups
              .slice(1)
              .map((g) => (
                <MissingFile key={g.uri} group={g} onReveal={reveal} />
              ))}
        </div>
      )}
      {fonts.length > 0 && (
        <div style={sectionStyle} data-import-report-fonts>
          <h4 style={kicker}>
            {strings.t(M.fontsHeading, { count: fonts.length })}
          </h4>
          {fonts.map((f) => (
            <div key={f} data-import-report-font={f}>
              {f}
            </div>
          ))}
        </div>
      )}
      {report.losses.length > 0 && (
        <div style={sectionStyle}>
          <h4 style={kicker}>{strings.t(M.lossesHeading)}</h4>
          <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
            {sortLosses(report.losses).map((entry, i) => (
              <LossRow
                key={`${entry.code}:${i}`}
                entry={entry}
                format={report.format}
                onPage={(n) => void revealPage(paged, n)}
                onItems={reveal}
              />
            ))}
          </ul>
          <p data-import-report-risk style={{ ...mutedStyle, margin: 0 }}>
            <strong style={{ color: "var(--pg-fg)" }}>
              {strings.t(M.roundTrip)}:
            </strong>{" "}
            {roundTripRisk(report.format, (k, p) => strings.t(k, p))}
          </p>
        </div>
      )}
    </>
  );
}

/** A missing file and each of its placements: a row goes there. */
function MissingFile({
  group,
  onReveal,
}: {
  group: MissingLinkGroup;
  onReveal: (ids: readonly string[]) => void;
}) {
  const strings = useStrings();
  const names = useObjectNames(group.placements.map((p) => p.element ?? null));
  const pages = group.placements
    .map((p) => p.page)
    .filter((p): p is number => p !== null);
  const list = pagesList(strings, pages);
  return (
    <div
      data-import-report-file={group.file}
      style={{ display: "grid", gap: 2 }}
    >
      <div style={{ fontWeight: 600 }}>
        {strings.t(M.fileLine, {
          file: group.file,
          count: group.placements.length,
          pages: list ? strings.t(M.onPages, { pages: list }) : "",
        })}
      </div>
      {group.placements.map((p, i) => {
        const name =
          (p.element ? names.get(itemKey(p.element)) : undefined) ??
          strings.t(M.placement, { n: i + 1 });
        return (
          <button
            key={p.item}
            type="button"
            data-import-report-placement={p.item}
            onClick={() => onReveal([p.item])}
            style={{ ...linkButton, fontWeight: 500, paddingLeft: 12 }}
          >
            {p.page !== null
              ? strings.t(M.placementOnPage, { name, n: p.page + 1 })
              : strings.t(M.placementOffPage, { name })}
          </button>
        );
      })}
    </div>
  );
}

/** What the placements the import found missing are now. */
function PlacementsTab({
  groups,
  unread,
}: {
  groups: readonly MissingLinkGroup[];
  /** The import's links could not be read. */
  unread: boolean;
}) {
  const strings = useStrings();
  const links = useCollectionRead<LinkSummary>("links");
  if (unread)
    return (
      <p style={{ ...mutedStyle, margin: 0 }}>{strings.t(M.linksUnread)}</p>
    );
  if (groups.length === 0)
    return (
      <p style={{ ...mutedStyle, margin: 0 }}>{strings.t(M.noPlacements)}</p>
    );
  if (links.error !== null && links.items === null)
    return (
      <LoadFailed
        message={strings.t(M.readFailed)}
        detail={links.error}
        onRetry={links.retry}
      />
    );
  const now = new Map((links.items ?? []).map((l) => [l.hostSelfId, l]));
  return (
    <ul
      data-import-report-placements
      style={{
        listStyle: "none",
        margin: 0,
        padding: 0,
        display: "grid",
        gap: 2,
      }}
    >
      {groups.flatMap((g) =>
        g.placements.map((p) => {
          const link = now.get(p.item);
          const state = !link
            ? "gone"
            : link.status === "missing"
              ? "missing"
              : "linked";
          return (
            <li
              key={`${g.uri}|${p.item}`}
              data-import-report-now={state}
              data-import-report-now-item={p.item}
            >
              {g.file}
              {p.page !== null ? ` · p. ${p.page + 1}` : ""} ·{" "}
              {strings.t(
                state === "gone"
                  ? M.nowGone
                  : state === "missing"
                    ? M.nowMissing
                    : M.nowLinked,
              )}
            </li>
          );
        }),
      )}
    </ul>
  );
}

/** A report the person cleared, as the document keeps it. */
export function ClearedImportCard({ record }: { record: ImportRecord }) {
  const strings = useStrings();
  const parts = importHeadline(strings, record);
  return (
    <section
      data-import-report-cleared
      data-import-report-id="paged.document|import"
      style={card}
    >
      <div style={{ fontWeight: 600 }}>
        {strings.t(M.cleared, { when: when(strings, record.clearedAt ?? 0) })}
      </div>
      <p style={{ margin: 0 }}>
        {strings.t(M.clearedOn, {
          name: record.name,
          checked: when(strings, record.importedAt),
          when: when(strings, record.clearedAt ?? 0),
        })}
      </p>
      {parts && (
        <p style={{ ...mutedStyle, margin: 0 }}>
          {strings.t(M.recorded, { parts: parts.replace(/\.$/, "") })}
        </p>
      )}
    </section>
  );
}

const sectionStyle: CSSProperties = {
  display: "grid",
  gap: space[1],
  borderTop: "1px solid var(--chrome-border)",
  paddingTop: space[2],
};

const tabRow: CSSProperties = { display: "flex", gap: 4 };

const tabStyle = (selected: boolean): CSSProperties => ({
  height: 24,
  padding: "0 8px",
  borderRadius: "var(--radius-md)",
  border: "none",
  background: selected ? "var(--pg-selected-ref)" : "transparent",
  color: selected ? "var(--pg-selected-ref-fg)" : "var(--pg-fg)",
  fontSize: 12,
  fontWeight: selected ? 600 : 500,
  cursor: selected ? "default" : "pointer",
});

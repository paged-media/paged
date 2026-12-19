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

// The Links browser (Direct Layout 15.05): the document's placed pictures,
// viewed three ways — Placements (each frame that shows a picture: its
// file or, for a picture with no file, its frame's name; its page; its
// link state; its effective resolution against the output job's print
// target), Files (each file with the placements that share it) and Issues
// (the placements that are missing, cannot be drawn or fall below the
// target). One search covers file names, addresses, frame names and
// pages.
//
// A placement's file identity is not its placement's: Relink… replaces
// the picture of the selected placement only, unless "Relink both
// placements" is ticked, and it first draws the page with the new picture
// at the frame's existing crop on a copy of the document; Replace link
// writes one undo step (engine ADR 1308), a refused write leaves the link
// as it was and says why. Locate selects the frame and fits the view to
// it, the path every issue reveal takes.
//
// Image ADR 482 — a bundle whose content links files (paged.image's smart
// objects) serves its own `links` rows while its edit context is active
// (`useProvidedCollection`, ADR 023): they are listed after the document's
// placements, and a selected one gets a second toolbar whose Relink /
// Update / Embed run the commands the ROW names (`ProvidedLinkRow.actions`)
// with `{ link }` — the panel branches on what the row offers, never on
// who served it.

import {
  Suspense,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
} from "react";

import {
  collectionListProps,
  lazyPart,
  type ListRowBadge,
  ListRows,
  type ListRowSpec,
  operationFeedbackOf,
  outputJobName,
  useCollection,
  useCollectionRead,
  useEditorScope,
  useOptionalPaged,
  useOutputJob,
  useProvidedCollection,
  useRegistries,
  useRegistryView,
  useSelection,
  useSessionRole,
} from "@paged-media/shell";
import type { LinkSummary, PageSummary } from "@paged-media/client";
import type { ProvidedLinkRow } from "@paged-media/plugin-api";
import {
  Checkbox,
  EmptyCollection,
  isBrowseOnly,
  LoadFailed,
  NoResults,
  offersSearch,
  Tab,
  TabList,
} from "@paged-media/panel-kit";
import { useStrings, type Strings } from "@paged-media/strings";

import { pickFiles, type PickedFile } from "../../document/shell-file-picker";
import { RELINK_ACCEPT } from "../../document/relink";
import { revealItems } from "../../issues/reveal-targets";
import { useObjectNames } from "../output/object-names";
import {
  filesOf,
  issuesOf,
  matchesSearch,
  placementsOf,
  ppiNumber,
  type LinkState,
  type Placement,
  type PlacementIssue,
} from "./links/links-model";
import { LINKS as M } from "./links/messages";
import { previewRelink, relinkPlacements } from "./links/relink-placements";
import { buttonStyle, primaryStyle } from "./links/button-styles";
import type { RelinkReviewState } from "./links/relink-review";
import { placementElement, usePlacementPages } from "./links/use-link-places";
import { pickLink, pickedLink, subscribePickedLink } from "./link-focus";

/** The route an empty Links panel offers: placing a picture. */
const PLACE_PICTURE = "paged.insert.placeImage";

// The relink review shows only after a relink is previewed: it loads then.
const RelinkReview = lazyPart(() =>
  import("./links/relink-review").then((m) => ({ default: m.RelinkReview })),
);

/** The export check's resolution floor (the readiness check's
 *  `LOW_RES_PPI`): the target when the output job names none. */
const EXPORT_CHECK_PPI = 150;

/** The preview's width, CSS px: the dock's column. */
const PREVIEW_WIDTH_PX = 280;

type View = "placements" | "files" | "issues";

const VIEW_WORDS: Record<View, string> = {
  placements: M.placements,
  files: M.files,
  issues: M.issues,
};

/** The row's glyph: the picture's format (the wire has no thumbnail of a
 *  placed picture that is cheap to ask for per row), crossed out when its
 *  file is missing. */
const GLYPH: Record<LinkState, string> = {
  linked: "ui-image",
  embedded: "ui-image",
  missing: "ui-link-missing",
  undecoded: "ui-image",
};

const STATE_WORDS: Record<LinkState, string> = {
  linked: M.stateLinked,
  embedded: M.stateEmbedded,
  missing: M.stateMissing,
  undecoded: M.stateUndecoded,
};

/** The print target a placement's resolution is held to: the output job's
 *  image resolution when it sets one, else the export check's floor. */
function usePrintTarget(strings: Strings): { ppi: number; label: string } {
  const job = useOutputJob();
  const own = job.form.downsample;
  if (own !== "off") {
    const ppi = Number(own);
    return {
      ppi,
      label: strings.t(M.targetJob, { ppi, job: outputJobName(job) }),
    };
  }
  return {
    ppi: EXPORT_CHECK_PPI,
    label: strings.t(M.targetCheck, { ppi: EXPORT_CHECK_PPI }),
  };
}

/** Chooses the file a relink places; null when none was chosen. */
export type LinkFilePicker = (
  accept: readonly string[],
) => Promise<PickedFile | null>;

/** The shell's file chooser, one file. */
async function chooseOne(
  accept: readonly string[],
): Promise<PickedFile | null> {
  const [file] = await pickFiles({ accept });
  return file ?? null;
}

export function LinksPanel() {
  return <LinksBrowser pickFile={chooseOne} />;
}

/** The browser, with the file picker a relink uses (a test injects one). */
export function LinksBrowser({ pickFile }: { pickFile: LinkFilePicker }) {
  const strings = useStrings();
  const scope = useEditorScope();
  const read = useCollectionRead<LinkSummary>("links");
  const pages = useCollection<PageSummary>("pages");
  const provided = useProvidedCollection<ProvidedLinkRow>("links");
  const registries = useRegistries();
  const paged = useOptionalPaged();
  const target = usePrintTarget(strings);
  const [view, setView] = useState<View>("placements");
  const [query, setQuery] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  const commands = useRegistryView(registries.commands);
  const browseOnly = isBrowseOnly(useSessionRole());
  // The canvas selection: its pictures' rows are marked (a linked
  // highlight), apart from the row picked here.
  const onCanvas = new Set(useSelection().elementSelection.map((e) => e.id));
  // The picked link lives in the editor's scope: "Show in Links" on a
  // picture picks its frame's link (Direct Layout MN-3).
  const selected = useSyncExternalStore(
    (l) => subscribePickedLink(scope, l),
    () => pickedLink(scope),
    () => null,
  );
  const setSelected = (hostSelfId: string | null) =>
    pickLink(scope, hostSelfId);
  const [all, setAll] = useState(false);
  const [review, setReview] = useState<RelinkReviewState | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const placements = read.items ? placementsOf(read.items) : null;
  const placePages = usePlacementPages(placements);
  const frameNames = useObjectNames(
    (placements ?? []).map((p) => placementElement(p)),
  );

  // A provider's rows (a smart object's file), after the document's own.
  const extra: ProvidedLinkRow[] =
    provided.provider !== null ? (provided.rows ?? []) : [];
  const picked = extra.find((r) => r.hostSelfId === selected) ?? null;
  const own = placements?.find((p) => p.id === selected) ?? null;
  const siblings = own
    ? (placements ?? []).filter((p) => p.fileKey === own.fileKey)
    : [];

  const folioOf = (p: Placement): string | null => {
    const pageId = placePages.get(p.id);
    const page = pageId ? pages?.find((s) => s.selfId === pageId) : undefined;
    return page ? (page.name ?? String(page.index)) : null;
  };
  const frameName = (p: Placement): string | null =>
    frameNames.get(`${p.kind}:${p.id}`) ?? null;
  const nameOf = (p: Placement): string =>
    p.fileName ?? frameName(p) ?? strings.t(M.embeddedPicture);
  const pageWords = (p: Placement): string | null => {
    const folio = folioOf(p);
    if (folio !== null) return strings.t(M.page, { folio });
    return placePages.size > 0 ? strings.t(M.pasteboard) : null;
  };
  const ppiWords = (p: Placement): string | null =>
    p.ppi ? strings.t(M.ppi, { ppi: ppiNumber(p.ppi.value) }) : null;

  const run = (command: string | undefined) => {
    if (!command || !picked) return;
    void Promise.resolve(
      registries.commands.invoke(command, { link: picked.hostSelfId }),
    ).catch((err: unknown) =>
      console.warn(`paged.links: ${command} refused`, err),
    );
  };

  const select = (id: string) => {
    setSelected(id);
    setReview(null);
    setAll(false);
    setNotice(null);
  };

  const locate = async () => {
    if (!own || !paged) return;
    const found = await revealItems(
      paged,
      { invoke: (id, payload) => registries.commands.invoke(id, payload) },
      [placementElement(own) ?? own.id],
    );
    setNotice(found === 0 ? strings.t(M.notFound) : null);
  };

  // Relink…: pick a file, then draw the page with it before writing.
  const startRelink = async () => {
    if (!own || !paged) return;
    const file = await pickFile(RELINK_ACCEPT);
    if (!file) return;
    const ids = all ? siblings.map((p) => p.id) : [own.id];
    const folio = folioOf(own);
    const pageId = placePages.get(own.id);
    const element = placementElement(own);
    if (!pageId || !element) {
      setReview({ file, ids, folio, preview: { kind: "none" } });
      return;
    }
    setReview({ file, ids, folio, preview: null });
    const preview = await previewRelink(
      paged.client,
      element,
      pageId,
      file,
      PREVIEW_WIDTH_PX,
    ).catch(() => ({ kind: "none" }) as const);
    setReview((r) => (r && r.file === file ? { ...r, preview } : r));
  };

  const applyRelink = async () => {
    if (!review || !paged) return;
    setBusy(true);
    const refused = await relinkPlacements(
      paged.client,
      review.ids,
      review.file,
    ).catch((err: unknown) =>
      err instanceof Error ? err.message : String(err),
    );
    setBusy(false);
    setReview(null);
    if (refused !== null)
      operationFeedbackOf(scope).report({
        action: strings.t(M.relinkAction, { file: review.file.name }),
        outcome: "blocked",
        reason: refused,
        document: "unchanged",
        source: "paged.links",
      });
  };

  if (read.items === null && read.error === null) {
    return (
      <div
        className="p-3 text-xs text-muted-foreground"
        data-links-panel="loading"
      >
        {strings.t(M.loading)}
      </div>
    );
  }
  // A failed read is never "no links": it says so and offers Retry.
  if (read.error !== null) {
    return (
      <div data-links-panel="failed">
        <LoadFailed
          message={strings.t(M.loadFailed)}
          detail={read.error}
          onRetry={read.retry}
          busy={read.loading}
        />
      </div>
    );
  }
  const list = placements ?? [];
  const visible = list.filter((p) =>
    matchesSearch(query, p, frameName(p), folioOf(p)),
  );
  const flagged = list.filter((p) => issuesOf(p, target.ppi).length > 0);

  /** A placement's row; nested under its file, it is named by where it
   *  stands, the file's name being the row above. */
  const rowOf = (p: Placement, nested = false): ListRowSpec => {
    const issues = issuesOf(p, target.ppi);
    const where = [pageWords(p), p.fileName !== null ? frameName(p) : null];
    const facts = [strings.t(STATE_WORDS[p.state]), ppiWords(p)];
    const primary = nested
      ? where.filter((s): s is string => s !== null).join(" · ") || nameOf(p)
      : nameOf(p);
    const secondary = (nested ? facts : [...where, ...facts]).filter(
      (s): s is string => s !== null && s !== "",
    );
    return {
      key: p.id,
      dot:
        p.state === "missing"
          ? "error"
          : p.state === "undecoded" || issues.includes("lowRes")
            ? "warn"
            : "ok",
      icon: GLYPH[p.state],
      primary,
      secondary: secondary.join(" · "),
      badge: badgeOf(strings, p, issues),
      indent: nested ? 1 : 0,
      selected: p.id === selected,
      linked: onCanvas.has(p.id),
      onClick: () => select(p.id),
    };
  };

  const providedRows: ListRowSpec[] = extra.map((row) => {
    const name = row.uri.split("/").pop() ?? row.uri;
    const missing = row.status === "missing";
    return {
      key: row.hostSelfId,
      dot: missing ? "error" : "ok",
      icon: "panel-links",
      primary: name,
      secondary: row.hostKind,
      badge: missing
        ? { label: strings.t(M.missing), tone: "error" }
        : row.status === "embedded"
          ? { label: strings.t(M.embedded), tone: "info" }
          : undefined,
      selected: row.hostSelfId === selected,
      onClick: () => select(row.hostSelfId),
    };
  });

  const fileRows: ListRowSpec[] = filesOf(visible).flatMap((f) => [
    {
      key: `file:${f.key}`,
      dot:
        f.state === "missing"
          ? ("error" as const)
          : f.state === "undecoded"
            ? ("warn" as const)
            : ("ok" as const),
      icon: GLYPH[f.state],
      primary: f.name ?? strings.t(M.embeddedPicture),
      secondary: strings.t(M.placementCount, { count: f.placements.length }),
    },
    ...f.placements.map((p) => rowOf(p, true)),
  ]);

  const issueRows: ListRowSpec[] = flagged
    .filter((p) => visible.includes(p))
    .map((p) => ({
      ...rowOf(p),
      secondary: [
        pageWords(p),
        ...issuesOf(p, target.ppi).map((i) =>
          issueWords(strings, i, p, target.ppi),
        ),
      ]
        .filter((s): s is string => s !== null)
        .join(" · "),
    }));

  const rows =
    view === "files"
      ? fileRows
      : view === "issues"
        ? issueRows
        : visible.map((p) => rowOf(p)).concat(providedRows);
  const nothing = list.length === 0 && extra.length === 0;

  return (
    <div
      data-links-panel="ready"
      data-links-view={view}
      style={{ display: "flex", flexDirection: "column", minHeight: 0 }}
    >
      <TabList
        label={strings.t(M.views)}
        className="flex gap-1 px-3 pt-2"
        style={{ flex: "none" }}
      >
        {(["placements", "files", "issues"] as const).map((v) => (
          <Tab
            key={v}
            selected={view === v}
            data-links-tab={v}
            onClick={() => setView(v)}
            style={tabStyle(view === v)}
          >
            {strings.t(VIEW_WORDS[v])}
            {v === "issues" && flagged.length > 0 ? ` · ${flagged.length}` : ""}
          </Tab>
        ))}
      </TabList>
      {offersSearch(nothing ? 0 : list.length + extra.length, query) && (
        <div className="px-3 pt-2">
          <input
            ref={searchRef}
            type="search"
            data-links-search=""
            value={query}
            placeholder={strings.t(M.search)}
            aria-label={strings.t(M.search)}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              if (e.key === "Escape" && query !== "") {
                e.stopPropagation();
                setQuery("");
              }
            }}
            className="h-[28px] w-full rounded-[6px] border border-input bg-background px-2 text-[12px]"
          />
        </div>
      )}
      <p data-links-target={target.ppi} style={noteStyle}>
        {target.label}
      </p>

      {nothing ? (
        <EmptyCollection
          attr="data-empty-links"
          message={strings.t(M.empty)}
          browseOnly={browseOnly}
          route={
            commands.offered?.(PLACE_PICTURE) !== false &&
            commands.get(PLACE_PICTURE)
              ? {
                  label: strings.t(M.placePicture),
                  run: () => {
                    void Promise.resolve(
                      registries.commands.invoke(PLACE_PICTURE),
                    ).catch(() => {});
                  },
                }
              : null
          }
        />
      ) : rows.length === 0 && query.trim() !== "" ? (
        <NoResults
          attr="data-links-none"
          message={strings.t(M.noMatch, { query: query.trim() })}
          filters={view === "placements" ? [] : [strings.t(VIEW_WORDS[view])]}
          search={searchRef}
          onClear={() => {
            setQuery("");
            setView("placements");
          }}
        />
      ) : rows.length === 0 ? (
        <div className="p-3 text-xs text-muted-foreground" data-links-none="">
          {strings.t(M.noIssues)}
        </div>
      ) : (
        <div data-link-list {...collectionListProps(read)}>
          <ListRows rows={rows} label={strings.t(VIEW_WORDS[view])} />
        </div>
      )}

      {own && (
        <PlacementDetail
          strings={strings}
          placement={own}
          folio={folioOf(own)}
          target={target}
        />
      )}
      {own && siblings.length > 1 && (
        <div className="px-3 pb-1" data-link-relink-all="">
          <Checkbox
            checked={all}
            onChange={(next) => setAll(next)}
            label={strings.t(M.relinkAll, { count: siblings.length })}
            disabled={review !== null}
          />
        </div>
      )}
      {own && review === null && (
        <p data-link-preview-note="" style={noteStyle}>
          {folioOf(own) !== null
            ? strings.t(M.previewNote, { folio: folioOf(own)! })
            : strings.t(M.previewNoteNoPage)}
        </p>
      )}
      <Suspense fallback={null}>
        {review && (
          <RelinkReview
            review={review}
            busy={busy}
            onApply={() => void applyRelink()}
            onCancel={() => setReview(null)}
          />
        )}
      </Suspense>
      {notice !== null && (
        <p data-link-notice="" role="status" style={noteStyle}>
          {notice}
        </p>
      )}
      <div style={actionsStyle}>
        <button
          type="button"
          data-link-action="locate"
          disabled={!own || !paged}
          onClick={() => void locate()}
          style={buttonStyle}
        >
          {strings.t(M.locate)}
        </button>
        <button
          type="button"
          data-link-action="relink-document"
          disabled={!own || !paged || review !== null}
          onClick={() => void startRelink()}
          style={primaryStyle}
        >
          {strings.t(M.relink)}
        </button>
      </div>
      {picked && (
        <div data-provided-link-actions className="flex gap-2 px-3 py-1">
          <button
            type="button"
            data-link-action="relink"
            disabled={!picked.actions?.relink}
            onClick={() => run(picked.actions?.relink)}
          >
            {strings.t(M.relinkProvided)}
          </button>
          <button
            type="button"
            data-link-action="update"
            disabled={!picked.actions?.update}
            onClick={() => run(picked.actions?.update)}
          >
            {strings.t(M.updateProvided)}
          </button>
          <button
            type="button"
            data-link-action="embed"
            disabled={!picked.actions?.embed}
            onClick={() => run(picked.actions?.embed)}
          >
            {strings.t(M.embedProvided)}
          </button>
        </div>
      )}
    </div>
  );
}

/** The selected placement's resolution against the target, and its
 *  colour space. */
function PlacementDetail({
  strings,
  placement,
  folio,
  target,
}: {
  strings: Strings;
  placement: Placement;
  folio: string | null;
  target: { ppi: number; label: string };
}) {
  const ppi = placement.ppi;
  const low = ppi !== null && ppi.value < target.ppi;
  return (
    <dl
      data-link-detail={placement.id}
      data-link-page={folio ?? undefined}
      style={detailStyle}
    >
      <dt style={termStyle}>{strings.t(M.effectivePpi)}</dt>
      <dd
        style={{ margin: 0, fontWeight: 600 }}
        className="pg-value"
        data-link-ppi={ppi ? ppiNumber(ppi.value) : "unknown"}
        data-link-ppi-low={low ? "" : undefined}
      >
        {ppi
          ? strings.t(M.ppi, { ppi: ppiNumber(ppi.value) })
          : strings.t(M.ppiUnknown)}
      </dd>
      <dt style={termStyle} aria-hidden />
      <dd
        style={{ margin: 0, color: "var(--pg-muted-fg)" }}
        data-link-target={target.ppi}
      >
        {target.label}
      </dd>
      {placement.colorspace && (
        <>
          <dt style={termStyle}>{strings.t(M.colorspace)}</dt>
          <dd style={{ margin: 0 }}>{placement.colorspace}</dd>
        </>
      )}
    </dl>
  );
}

/** The row's one badge: missing wins over not drawn, then lo-res, then
 *  embedded. */
function badgeOf(
  strings: Strings,
  p: Placement,
  issues: readonly PlacementIssue[],
): ListRowBadge | undefined {
  if (p.state === "missing")
    return { label: strings.t(M.missing), tone: "error" };
  if (p.state === "undecoded")
    return { label: strings.t(M.notDrawn), tone: "warn" };
  if (issues.includes("lowRes"))
    return { label: strings.t(M.lowRes), tone: "warn" };
  if (p.state === "embedded")
    return { label: strings.t(M.embedded), tone: "info" };
  return undefined;
}

function issueWords(
  strings: Strings,
  issue: PlacementIssue,
  p: Placement,
  target: number,
): string {
  switch (issue) {
    case "missing":
      return strings.t(M.issueMissing);
    case "undecoded":
      return strings.t(M.issueUndecoded);
    case "lowRes":
      return strings.t(M.issueLowRes, {
        ppi: ppiNumber(p.ppi?.value ?? 0),
        target,
      });
  }
}

const tabStyle = (selected: boolean): CSSProperties => ({
  height: 26,
  padding: "0 9px",
  borderRadius: "var(--radius-md)",
  border: "none",
  background: selected ? "var(--pg-selected-ref)" : "transparent",
  color: selected ? "var(--pg-selected-ref-fg)" : "var(--pg-fg)",
  fontSize: 12,
  fontWeight: selected ? 600 : 500,
  whiteSpace: "nowrap",
  cursor: selected ? "default" : "pointer",
});

const actionsStyle: CSSProperties = {
  display: "flex",
  gap: 6,
  justifyContent: "flex-end",
  padding: "4px 12px 10px",
};

const noteStyle: CSSProperties = {
  margin: "0 12px 6px",
  fontSize: 11,
  color: "var(--pg-muted-fg)",
};

const detailStyle: CSSProperties = {
  display: "grid",
  gridTemplateColumns: "auto 1fr",
  gap: "2px 8px",
  margin: "0 12px 6px",
  fontSize: 12,
};

const termStyle: CSSProperties = { color: "var(--pg-muted-fg)" };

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

// Editions (the brief's 17.04, "Conditions → Editions"): the document's
// condition sets, which the editor calls editions. The current edition is
// the engine's answer (`doc.activeConditionSet`), else Custom. Choosing an
// edition previews it on a copy (`client.preview` of
// `activateConditionSet`): the page count before and after and the pages
// that lay out differently, so an extra page shows before anything
// changes. Apply edition is one write; a refused one leaves the current
// edition in force and the preview in view.
//
// What the engine does not report is not shown: which conditions an
// edition shows or hides (a set's recorded visibility is not on the wire;
// the preview compares pages instead) and how many passages it affects.
// Editions come with an imported file; none is created or saved here.

import { useEffect, useState } from "react";

import {
  CockpitBtn,
  CockpitSection,
  ListRows,
  useCanvasClient,
  useCollectionRead,
  useDocument,
  useEditorScope,
} from "@paged-media/shell";
import { LoadFailed, StatusLine, refusalText } from "@paged-media/panel-kit";
import type {
  ConditionSetSummary,
  ConditionSummary,
} from "@paged-media/client";
import { defineMessages, useStrings } from "@paged-media/strings";

import { pageDoorsOf } from "../../plugins/plugin-pages";
import { editionLabel } from "./condition-details";
import { useActiveEdition } from "./condition-state";

const M = defineMessages("app.conditionSetsPanel", {
  apply: "Apply edition",
  loading: "Loading editions…",
  loadFailed: "The document's editions could not be read.",
  empty:
    "No editions in this document. Editions (condition sets) arrive with an imported InDesign file; this editor cannot save them.",
  conditions: "{count, plural, one {# condition} other {# conditions}}",
  current: "Current edition",
  currentBadge: "Current",
  custom: "Custom combination",
  customNote:
    "The conditions shown now match no edition. Saving them as an edition is not available in this editor.",
  editions: "Editions",
  previewEdition: "Preview edition · {name}",
  source: "Source",
  imported: "Imported set",
  members: "Conditions in this edition",
  checking: "Previewing the edition…",
  pageCount: "Page count · {before} → {after}",
  samePageCount: "Page count · {count} (unchanged)",
  grows:
    "{count, plural, one {The document grows by # page.} other {The document grows by # pages.}} Check the last spread.",
  shrinks:
    "{count, plural, one {The document loses # page.} other {The document loses # pages.}}",
  overset:
    "{count, plural, one {Text runs past its frame in # story.} other {Text runs past its frame in # stories.}}",
  changedPages:
    "{count, plural, =0 {No page changes} one {Changed line breaks · # page} other {Changed line breaks · # pages}}",
  reviewPages: "Review pages",
  reviewPage: "p. {page}",
  previewFailed: "The edition could not be previewed: {reason}",
  stillCurrent: "{name} stays the current edition.",
  isCurrent: "This edition is in force.",
});

type Check =
  | { status: "checking" }
  | {
      status: "ready";
      before: number;
      after: number;
      changed: readonly number[];
      overset: number;
    }
  | { status: "failed"; reason: string };

/** The dry run of activating `set` (null: none chosen). */
function useEditionPreview(set: string | null, tick: number): Check | null {
  const client = useCanvasClient();
  const [check, setCheck] = useState<{ key: string; check: Check } | null>(
    null,
  );
  const key = set === null ? null : `${set}|${tick}`;
  useEffect(() => {
    if (set === null || key === null) return;
    let cancelled = false;
    void client
      .preview({ mutation: { op: "activateConditionSet", args: { set } } })
      .then(
        (r) => {
          if (cancelled) return;
          const after = r.pages ?? 0;
          setCheck({
            key,
            check: r.applied
              ? {
                  status: "ready",
                  before: after - (r.pageCountDelta ?? 0),
                  after,
                  changed: r.changedPages ?? [],
                  overset: r.overset?.length ?? 0,
                }
              : { status: "failed", reason: r.refused ?? "" },
          });
        },
        (err: unknown) => {
          if (!cancelled)
            setCheck({
              key,
              check: {
                status: "failed",
                reason: err instanceof Error ? err.message : String(err),
              },
            });
        },
      );
    return () => {
      cancelled = true;
    };
  }, [client, set, key]);
  if (key === null) return null;
  return check && check.key === key ? check.check : { status: "checking" };
}

export function EditionsView() {
  const strings = useStrings();
  const client = useCanvasClient();
  const scope = useEditorScope();
  const { handle } = useDocument();
  const read = useCollectionRead<ConditionSetSummary>("conditionSets");
  const conditions = useCollectionRead<ConditionSummary>("conditions");
  const edition = useActiveEdition();
  const [chosen, setChosen] = useState<string | null>(null);
  const [refused, setRefused] = useState<string | null>(null);
  // A new dry run after each write the panel makes (a refused one
  // included: the document may have moved under it).
  const [tick, setTick] = useState(0);
  const sets = read.items;
  const current =
    edition.status === "known" && edition.id !== null ? edition.id : null;
  const preview = chosen;
  const check = useEditionPreview(
    preview !== null && preview !== current ? preview : null,
    tick,
  );

  if (read.error !== null)
    return (
      <div data-condition-sets-panel="failed">
        <LoadFailed
          message={strings.t(M.loadFailed)}
          detail={read.error}
          onRetry={read.retry}
        />
      </div>
    );
  if (sets === null)
    return (
      <div
        className="p-3 text-xs text-muted-foreground"
        data-condition-sets-panel="loading"
      >
        {strings.t(M.loading)}
      </div>
    );
  if (sets.length === 0)
    return (
      <div data-condition-sets-panel="ready">
        <div
          className="p-3 text-xs text-muted-foreground"
          data-empty-condition-sets=""
        >
          {strings.t(M.empty)}
        </div>
      </div>
    );

  const currentLabel = editionLabel(edition, sets, strings.t(M.custom));
  const shown = sets.find((s) => s.selfId === preview) ?? null;
  const nameOf = (id: string) =>
    conditions.items?.find((c) => c.selfId === id)?.name ?? id;
  const pageIds = handle?.pageIds ?? [];

  const apply = async (set: string) => {
    const reply = (await client
      .mutate({ op: "activateConditionSet", args: { set } })
      .catch((err: unknown) => ({
        kind: "failed",
        payload: { error: err },
      }))) as { kind: string; payload?: { error?: unknown } };
    setTick((n) => n + 1);
    if (reply.kind === "mutationApplied") {
      setRefused(null);
      setChosen(null);
      return;
    }
    setRefused(
      refusalText(reply.payload?.error ?? reply.kind, strings.t(M.apply)),
    );
  };

  return (
    <div data-condition-sets-panel="ready">
      <div
        className="flex items-baseline justify-between gap-2 px-3.5 pt-2 text-xs"
        data-current-edition={current ?? ""}
      >
        <span className="text-muted-foreground">{strings.t(M.current)}</span>
        <span className="font-semibold" data-current-edition-label="">
          {currentLabel ?? ""}
        </span>
      </div>
      {edition.status === "known" && current === null && (
        <div className="px-3.5 pt-1 text-xs text-muted-foreground">
          {strings.t(M.customNote)}
        </div>
      )}
      <CockpitSection title={strings.t(M.editions)}>
        <div data-condition-set-list="">
          <ListRows
            label={strings.t(M.editions)}
            rows={sets.map((set) => ({
              key: set.selfId,
              icon: "panel-condition-sets",
              primary: set.name,
              secondary: strings.t(M.conditions, {
                count: set.conditions.length,
              }),
              badge:
                set.selfId === current
                  ? { label: strings.t(M.currentBadge), tone: "ok" as const }
                  : undefined,
              selected: set.selfId === preview,
              onClick: () => {
                setRefused(null);
                setChosen((c) => (c === set.selfId ? null : set.selfId));
              },
            }))}
          />
        </div>
      </CockpitSection>
      {shown && (
        <CockpitSection
          title={strings.t(M.previewEdition, { name: shown.name })}
        >
          <div
            className="flex flex-col gap-1.5 pb-2 text-xs"
            data-edition-preview={shown.selfId}
          >
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-muted-foreground">
                {strings.t(M.source)}
              </span>
              <span>{strings.t(M.imported)}</span>
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-muted-foreground">
                {strings.t(M.members)}
              </span>
              <span className="text-right" data-edition-members="">
                {shown.conditions.map(nameOf).join(", ")}
              </span>
            </div>
            {shown.selfId === current ? (
              <div className="text-muted-foreground">
                {strings.t(M.isCurrent)}
              </div>
            ) : (
              <>
                {check?.status === "checking" && (
                  <div className="text-muted-foreground">
                    {strings.t(M.checking)}
                  </div>
                )}
                {check?.status === "failed" && (
                  <StatusLine tone="error" attr="data-edition-preview-failed">
                    {strings.t(M.previewFailed, { reason: check.reason })}
                  </StatusLine>
                )}
                {check?.status === "ready" && (
                  <div
                    className="flex flex-col gap-1"
                    data-edition-check=""
                    data-edition-pages={`${check.before}->${check.after}`}
                  >
                    <div data-edition-page-count="">
                      {check.after === check.before
                        ? strings.t(M.samePageCount, { count: check.after })
                        : strings.t(M.pageCount, {
                            before: check.before,
                            after: check.after,
                          })}
                    </div>
                    {check.after > check.before && (
                      <StatusLine tone="warn" attr="data-edition-grows">
                        {strings.t(M.grows, {
                          count: check.after - check.before,
                        })}
                      </StatusLine>
                    )}
                    {check.after < check.before && (
                      <StatusLine tone="warn" attr="data-edition-shrinks">
                        {strings.t(M.shrinks, {
                          count: check.before - check.after,
                        })}
                      </StatusLine>
                    )}
                    {check.overset > 0 && (
                      <StatusLine tone="warn" attr="data-edition-overset">
                        {strings.t(M.overset, { count: check.overset })}
                      </StatusLine>
                    )}
                    <div>
                      {strings.t(M.changedPages, {
                        count: check.changed.length,
                      })}
                    </div>
                    {check.changed.some((p) => pageIds[p]) && (
                      <div className="flex flex-wrap items-center gap-1">
                        <span className="text-muted-foreground">
                          {strings.t(M.reviewPages)}
                        </span>
                        {check.changed
                          .filter((p) => pageIds[p])
                          .map((p) => (
                            <CockpitBtn
                              key={p}
                              sm
                              tone="soft"
                              onClick={() =>
                                void pageDoorsOf(scope).pages.goToPage(
                                  pageIds[p]!,
                                  "page",
                                )
                              }
                              testId={`edition-review-page-${p + 1}`}
                            >
                              {strings.t(M.reviewPage, { page: p + 1 })}
                            </CockpitBtn>
                          ))}
                      </div>
                    )}
                  </div>
                )}
                {refused && (
                  <div data-condition-set-refused="">
                    <StatusLine tone="error">{refused}</StatusLine>
                    {currentLabel && (
                      <div className="text-muted-foreground">
                        {strings.t(M.stillCurrent, { name: currentLabel })}
                      </div>
                    )}
                  </div>
                )}
                <div className="flex justify-end pt-1">
                  <CockpitBtn
                    sm
                    primary
                    onClick={() => void apply(shown.selfId)}
                    testId="apply-edition"
                  >
                    {strings.t(M.apply)}
                  </CockpitBtn>
                </div>
              </>
            )}
          </div>
        </CockpitSection>
      )}
    </div>
  );
}

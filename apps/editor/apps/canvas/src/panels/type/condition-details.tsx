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

// A condition's details (the brief's 17.03, "Conditions → Row details"):
// opened beside its row in Conditions, and as the registered
// `paged.condition-options` panel over a chosen condition. Its one setting,
// visibility in the current edition, is STAGED: switching it drafts the
// change and a dry run of the copy (`client.preview`) says which pages lay
// out differently; nothing is written until Hide passages / Show passages,
// which is one write and one undo step. The tags stay on the text either
// way. The data-binding route of the setting stays a field-level action
// (its PropertyField, "Bind to data…").
//
// How many passages of each story the condition hides is not read: the
// engine counts no condition uses in this version, so the details name the
// pages the change moves, not the passages.

import { useEffect, useState } from "react";

import {
  CockpitBtn,
  CockpitPanelHeader,
  PropertyField,
  useCanvasClient,
  useCollectionRead,
  useEditorScope,
  useDocument,
} from "@paged-media/shell";
import { Disclosure, LoadFailed, StatusLine } from "@paged-media/panel-kit";
import { KitSelect } from "@paged-media/ui";
import type {
  ConditionSetSummary,
  ConditionSummary,
} from "@paged-media/client";
import { defineMessages, useStrings } from "@paged-media/strings";

import { useEditorObjects } from "../../document/object-model";
import { pageDoorsOf } from "../../plugins/plugin-pages";
import {
  conditionAddress,
  setConditionVisible,
  useActiveEdition,
  type EditionRead,
} from "./condition-state";

const M = defineMessages("app.conditionDetails", {
  edition: "Edition",
  customEdition: "Custom combination",
  conditionName: "Condition name",
  visibleInEdition: "Visible in this edition",
  previewHiding: "Preview after hiding",
  previewShowing: "Preview after showing",
  checking: "Checking affected pages…",
  changedPages:
    "{count, plural, =0 {No page changes} one {Changed line breaks · # page} other {Changed line breaks · # pages}}",
  pageCount: "Page count · {before} → {after}",
  reviewPage: "p. {page}",
  keepTags: "The passages keep their tags.",
  visibilityBinding: "Visibility binding",
  visible: "Visible",
  cancel: "Cancel",
  hidePassages: "Hide passages",
  showPassages: "Show passages",
  refused: "The change could not be previewed: {reason}",
  applyFailed: "The condition's visibility could not be changed.",
  pickCondition: "Condition",
  title: "Condition options",
  noConditions:
    "This document has no conditions. They arrive with an imported InDesign or Word file.",
  loadFailed: "The document's conditions could not be read.",
});

/** The edition's name, or Custom combination; null while unknown. */
export function editionLabel(
  edition: EditionRead,
  sets: readonly ConditionSetSummary[] | null,
  custom: string,
): string | null {
  if (edition.status !== "known") return null;
  if (edition.id === null) return custom;
  return sets?.find((s) => s.selfId === edition.id)?.name ?? edition.id;
}

type Check =
  | { status: "checking" }
  | {
      status: "ready";
      changed: readonly number[];
      before: number;
      after: number;
    }
  | { status: "refused"; reason: string };

/** The dry run of showing or hiding `selfId`. */
function usePreview(selfId: string, visible: boolean | null): Check | null {
  const client = useCanvasClient();
  const [check, setCheck] = useState<{ key: string; check: Check } | null>(
    null,
  );
  const key = visible === null ? null : `${selfId}|${visible}`;
  useEffect(() => {
    if (key === null || visible === null) return;
    let cancelled = false;
    void client
      .preview({
        mutation: {
          op: "setConditionVisible",
          args: { condition: selfId, visible },
        },
      })
      .then(
        (report) => {
          if (cancelled) return;
          const after = report.pages ?? 0;
          const delta = report.pageCountDelta ?? 0;
          setCheck({
            key,
            check: report.applied
              ? {
                  status: "ready",
                  changed: report.changedPages ?? [],
                  before: after - delta,
                  after,
                }
              : { status: "refused", reason: report.refused ?? "" },
          });
        },
        (err: unknown) => {
          if (!cancelled)
            setCheck({
              key,
              check: {
                status: "refused",
                reason: err instanceof Error ? err.message : String(err),
              },
            });
        },
      );
    return () => {
      cancelled = true;
    };
  }, [client, key, selfId, visible]);
  if (key === null) return null;
  return check && check.key === key ? check.check : { status: "checking" };
}

/** A switch: `role="switch"`, its state in `aria-checked`. */
export function Switch(props: {
  checked: boolean;
  label: string;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  [data: `data-${string}`]: string | undefined;
}) {
  const { checked, label, onChange, disabled, ...data } = props;
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      {...data}
      className="relative inline-flex h-[16px] w-[28px] shrink-0 cursor-pointer items-center rounded-full border-0 p-0 disabled:cursor-default disabled:opacity-45"
      style={{
        background: checked ? "var(--pg-primary)" : "var(--pg-border)",
      }}
    >
      <span
        aria-hidden
        className="absolute h-[12px] w-[12px] rounded-full"
        style={{
          left: checked ? 14 : 2,
          background: "var(--pg-bg)",
        }}
      />
    </button>
  );
}

/** The details of `condition`: its edition, its staged visibility and
 *  what the change moves. `onDone` closes them (after Cancel or a write). */
export function ConditionDetails(props: {
  condition: ConditionSummary;
  edition: string | null;
  onDone?: () => void;
}) {
  const { condition, onDone } = props;
  const strings = useStrings();
  const objects = useEditorObjects();
  const scope = useEditorScope();
  const { handle } = useDocument();
  const [draft, setDraft] = useState<boolean>(condition.visible);
  const [failed, setFailed] = useState(false);
  const changing = draft !== condition.visible;
  const check = usePreview(condition.selfId, changing ? draft : null);
  const pageIds = handle?.pageIds ?? [];

  const apply = async () => {
    setFailed(false);
    const ok = await setConditionVisible(objects, condition.selfId, draft);
    if (!ok) {
      setFailed(true);
      return;
    }
    onDone?.();
  };
  const cancel = () => {
    setDraft(condition.visible);
    onDone?.();
  };

  return (
    <div
      className="flex flex-col gap-1.5 px-3.5 py-2"
      data-condition-details={condition.selfId}
      style={{ background: "var(--pg-muted)" }}
    >
      <div className="flex items-baseline justify-between gap-2 text-xs">
        <span className="text-muted-foreground">{strings.t(M.edition)}</span>
        <span data-condition-details-edition="">{props.edition ?? ""}</span>
      </div>
      <div className="flex items-baseline justify-between gap-2 text-xs">
        <span className="text-muted-foreground">
          {strings.t(M.conditionName)}
        </span>
        <span data-condition-details-name="">{condition.name}</span>
      </div>
      <div className="flex items-center justify-between gap-2 text-xs">
        <span>{strings.t(M.visibleInEdition)}</span>
        <Switch
          checked={draft}
          label={strings.t(M.visibleInEdition)}
          onChange={setDraft}
          data-condition-draft={draft ? "visible" : "hidden"}
        />
      </div>
      {changing && (
        <div data-condition-preview={check?.status ?? ""}>
          <div className="pg-label">
            {strings.t(draft ? M.previewShowing : M.previewHiding)}
          </div>
          {check?.status === "checking" && (
            <div className="text-xs text-muted-foreground">
              {strings.t(M.checking)}
            </div>
          )}
          {check?.status === "refused" && (
            <StatusLine tone="error" attr="data-condition-preview-refused">
              {strings.t(M.refused, { reason: check.reason })}
            </StatusLine>
          )}
          {check?.status === "ready" && (
            <>
              <div
                className="text-xs"
                data-condition-changed-pages={check.changed
                  .map((p) => p + 1)
                  .join(" ")}
              >
                {strings.t(M.changedPages, { count: check.changed.length })}
              </div>
              {check.changed.length > 0 && (
                <div className="flex flex-wrap gap-1 pt-1">
                  {check.changed.map((p) => (
                    <CockpitBtn
                      key={p}
                      sm
                      tone="soft"
                      disabled={!pageIds[p]}
                      onClick={() => {
                        const id = pageIds[p];
                        if (id)
                          void pageDoorsOf(scope).pages.goToPage(id, "page");
                      }}
                      testId={`condition-review-page-${p + 1}`}
                    >
                      {strings.t(M.reviewPage, { page: p + 1 })}
                    </CockpitBtn>
                  ))}
                </div>
              )}
              {check.after !== check.before && (
                <div className="text-xs" data-condition-page-count="">
                  {strings.t(M.pageCount, {
                    before: check.before,
                    after: check.after,
                  })}
                </div>
              )}
            </>
          )}
        </div>
      )}
      <div className="text-xs text-muted-foreground">
        {strings.t(M.keepTags)}
      </div>
      <Disclosure
        summary={strings.t(M.visibilityBinding)}
        data-condition-binding=""
      >
        <PropertyField
          path="visible"
          label={strings.t(M.visible)}
          targets={[conditionAddress(condition.selfId)]}
          schemaKind="condition"
        />
      </Disclosure>
      {failed && (
        <StatusLine tone="error" attr="data-condition-apply-failed">
          {strings.t(M.applyFailed)}
        </StatusLine>
      )}
      <div className="flex justify-end gap-1.5 pt-1">
        <CockpitBtn sm tone="soft" onClick={cancel} testId="condition-cancel">
          {strings.t(M.cancel)}
        </CockpitBtn>
        <CockpitBtn
          sm
          disabled={!changing}
          onClick={() => void apply()}
          testId="condition-apply"
        >
          {strings.t(draft ? M.showPassages : M.hidePassages)}
        </CockpitBtn>
      </div>
    </div>
  );
}

/** `paged.condition-options`: one chosen condition's details. */
export function ConditionOptionsPanel() {
  const strings = useStrings();
  const read = useCollectionRead<ConditionSummary>("conditions");
  const sets = useCollectionRead<ConditionSetSummary>("conditionSets");
  const edition = useActiveEdition();
  const [pick, setPick] = useState("");
  if (read.error !== null)
    return (
      <div data-condition-options-panel="failed">
        <LoadFailed
          message={strings.t(M.loadFailed)}
          detail={read.error}
          onRetry={read.retry}
        />
      </div>
    );
  const list = read.items;
  if (list === null) return <div data-condition-options-panel="loading" />;
  const condition = list.find((c) => c.selfId === pick) ?? list[0] ?? null;
  return (
    <div data-condition-options-panel="ready">
      <CockpitPanelHeader title={strings.t(M.title)} />
      {condition === null ? (
        <div
          className="p-3 text-xs text-muted-foreground"
          data-empty-condition-options=""
        >
          {strings.t(M.noConditions)}
        </div>
      ) : (
        <>
          <label className="flex items-center gap-2 px-3.5 pb-2 text-xs">
            <span>{strings.t(M.pickCondition)}</span>
            <KitSelect
              className="flex-1"
              aria-label={strings.t(M.pickCondition)}
              value={condition.selfId}
              onChange={(e) => setPick(e.target.value)}
              data-condition-options-pick=""
            >
              {list.map((c) => (
                <option key={c.selfId} value={c.selfId}>
                  {c.name}
                </option>
              ))}
            </KitSelect>
          </label>
          <ConditionDetails
            key={`${condition.selfId}|${condition.visible}`}
            condition={condition}
            edition={editionLabel(
              edition,
              sets.items,
              strings.t(M.customEdition),
            )}
          />
        </>
      )}
    </div>
  );
}

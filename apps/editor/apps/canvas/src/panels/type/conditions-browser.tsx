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

// Conditions (the brief's 17.05, "Type → Conditions"), with Editions
// beside it (17.04) and each condition's details on its row (17.03). Two
// questions the old list mixed are asked apart:
//
//   · TEXT TAGGED WITH: which conditions the selected text carries, counted
//     by passage ("EU pricing · 1 of 2"). Editing tags acts on the selected
//     text.
//   · VISIBLE IN THIS EDITION: which conditions show. A switch writes the
//     condition's visibility at once (one undo step); a hidden condition
//     keeps its text and its tags, and its row says Hidden. The details on
//     the row stage the same change with a dry run first.
//
// Conditions come with an imported file: the engine creates none, so the
// empty state says where they come from instead of offering a New button,
// and the filter shows only over a list.

import { useRef, useState } from "react";

import {
  CockpitBtn,
  CockpitSection,
  Icon,
  PropertyField,
  useCollectionRead,
} from "@paged-media/shell";
import {
  EmptyCollection,
  LoadFailed,
  NoResults,
  StatusLine,
  Tab,
  TabList,
} from "@paged-media/panel-kit";
import type {
  ConditionSetSummary,
  ConditionSummary,
} from "@paged-media/client";
import { defineMessages, useStrings } from "@paged-media/strings";

import { useEditorObjects } from "../../document/object-model";
import { ConditionDetails, Switch, editionLabel } from "./condition-details";
import {
  setConditionVisible,
  tagCount,
  useActiveEdition,
  useSelectionTags,
} from "./condition-state";
import { EditionsView } from "./editions-view";

const M = defineMessages("app.conditionsPanel", {
  loading: "Loading conditions…",
  views: "Conditions views",
  conditionsTab: "Conditions",
  editionsTab: "Editions",
  find: "Find a condition",
  empty:
    "No conditions in this document. Conditions arrive with an imported InDesign or Word file; this editor cannot create them.",
  loadFailed: "The document's conditions could not be read.",
  noMatch: "No condition matches “{query}”.",
  taggedWith: "Text tagged with",
  selectText: "Select text to see the conditions it carries.",
  readingTags: "Reading the selected text…",
  tagsFailed: "The selected text's conditions could not be read.",
  noTags: "The selected text carries no condition.",
  tagAll:
    "{count, plural, one {This passage} =2 {Both passages} other {All # passages}}",
  tagSome: "{count} of {total}",
  tagPart: "{count} of {total} · partly",
  visibleIn: "Visible in {edition}",
  visibleNow: "Visible in this combination",
  hidden: "Hidden",
  hide: "Hide condition",
  show: "Show condition",
  details: "Details of {name}",
  keepTags: "Hidden passages keep their text and tags.",
  editions: "Editions",
  editTags: "Edit tags",
  appliedToSelection: "Applied to selection",
  customEdition: "Custom combination",
});

/** `paged.conditions` and `paged.condition-sets`: one browser, opened on
 *  its Conditions or its Editions view. */
export function ConditionsBrowser(props: {
  initial: "conditions" | "editions";
}) {
  const strings = useStrings();
  const [view, setView] = useState(props.initial);
  return (
    <div data-conditions-browser={view}>
      <TabList
        label={strings.t(M.views)}
        className="flex gap-1 px-3 pt-2"
        data-conditions-views=""
      >
        <Tab
          selected={view === "conditions"}
          onClick={() => setView("conditions")}
          data-conditions-view="conditions"
          className="h-[26px] rounded-[6px] border-0 bg-transparent px-2 text-xs data-[active=true]:bg-[var(--pg-muted)]"
        >
          {strings.t(M.conditionsTab)}
        </Tab>
        <Tab
          selected={view === "editions"}
          onClick={() => setView("editions")}
          data-conditions-view="editions"
          className="h-[26px] rounded-[6px] border-0 bg-transparent px-2 text-xs data-[active=true]:bg-[var(--pg-muted)]"
        >
          {strings.t(M.editionsTab)}
        </Tab>
      </TabList>
      {view === "conditions" ? (
        <ConditionsView onEditions={() => setView("editions")} />
      ) : (
        <EditionsView />
      )}
    </div>
  );
}

function TaggedWith(props: { conditions: readonly ConditionSummary[] }) {
  const strings = useStrings();
  const read = useSelectionTags();
  const body = () => {
    if (read.status === "none")
      return (
        <div className="text-xs text-muted-foreground" data-tagged-hint="">
          {strings.t(M.selectText)}
        </div>
      );
    if (read.status === "loading")
      return (
        <div className="text-xs text-muted-foreground">
          {strings.t(M.readingTags)}
        </div>
      );
    if (read.status === "failed")
      return (
        <StatusLine tone="error" attr="data-tagged-failed">
          {strings.t(M.tagsFailed)}
        </StatusLine>
      );
    const total = read.tags.passages.length;
    const rows = props.conditions
      .map((c) => ({ c, n: tagCount(read.tags, c.selfId) }))
      .filter((r) => r.n.all + r.n.part > 0);
    if (rows.length === 0)
      return (
        <div className="text-xs text-muted-foreground" data-tagged-none="">
          {strings.t(M.noTags)}
        </div>
      );
    return rows.map(({ c, n }) => {
      const count = n.all + n.part;
      const words =
        n.part > 0
          ? strings.t(M.tagPart, { count, total })
          : count === total
            ? strings.t(M.tagAll, { count: total })
            : strings.t(M.tagSome, { count, total });
      return (
        <div
          key={c.selfId}
          className="flex items-center gap-2 py-0.5 text-xs"
          data-tagged-condition={c.selfId}
          data-tagged-count={`${count}/${total}`}
        >
          <Icon name="panel-conditions" size={13} />
          <span className="flex-1">{c.name}</span>
          <span className="pg-value text-muted-foreground">{words}</span>
        </div>
      );
    });
  };
  return (
    <CockpitSection title={strings.t(M.taggedWith)}>
      <div className="flex flex-col pb-2" data-tagged-with={read.status}>
        {body()}
      </div>
    </CockpitSection>
  );
}

function ConditionsView(props: { onEditions: () => void }) {
  const strings = useStrings();
  const objects = useEditorObjects();
  const read = useCollectionRead<ConditionSummary>("conditions");
  const sets = useCollectionRead<ConditionSetSummary>("conditionSets");
  const edition = useActiveEdition();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  if (read.error !== null)
    return (
      <div data-conditions-panel="failed">
        <LoadFailed
          message={strings.t(M.loadFailed)}
          detail={read.error}
          onRetry={read.retry}
          busy={read.loading}
        />
      </div>
    );
  const conditions = read.items;
  if (conditions === null)
    return (
      <div
        className="p-3 text-xs text-muted-foreground"
        data-conditions-panel="loading"
      >
        {strings.t(M.loading)}
      </div>
    );
  if (conditions.length === 0)
    return (
      <div data-conditions-panel="ready">
        <EmptyCollection
          attr="data-empty-conditions"
          message={strings.t(M.empty)}
        />
      </div>
    );
  const label = editionLabel(edition, sets.items, strings.t(M.customEdition));
  const needle = query.trim().toLowerCase();
  const shown = needle
    ? conditions.filter((c) => c.name.toLowerCase().includes(needle))
    : conditions;
  return (
    <div data-conditions-panel="ready">
      <div className="px-3 pt-2">
        <input
          ref={searchRef}
          type="search"
          className="h-[26px] w-full rounded-[6px] border border-input bg-transparent px-2 text-xs"
          placeholder={strings.t(M.find)}
          aria-label={strings.t(M.find)}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          data-condition-find=""
        />
      </div>
      <TaggedWith conditions={conditions} />
      <CockpitSection
        title={
          edition.status === "known" && edition.id !== null && label
            ? strings.t(M.visibleIn, { edition: label })
            : strings.t(M.visibleNow)
        }
      >
        <div className="flex flex-col" data-condition-list="">
          {shown.length === 0 && (
            <NoResults
              message={strings.t(M.noMatch, { query: query.trim() })}
              search={searchRef}
              onClear={() => setQuery("")}
            />
          )}
          {shown.map((c) => (
            <div key={c.selfId} data-condition-row={c.selfId}>
              <div className="flex items-center gap-2 py-1 text-xs">
                <button
                  type="button"
                  aria-expanded={open === c.selfId}
                  aria-label={strings.t(M.details, { name: c.name })}
                  title={strings.t(M.details, { name: c.name })}
                  data-condition-details-toggle={c.selfId}
                  onClick={() =>
                    setOpen((o) => (o === c.selfId ? null : c.selfId))
                  }
                  className="inline-flex cursor-pointer border-0 bg-transparent p-0"
                  style={{ color: "var(--pg-muted-fg)" }}
                >
                  <Icon
                    name={
                      open === c.selfId ? "ui-chevron-down" : "ui-chevron-right"
                    }
                    size={12}
                  />
                </button>
                <Icon
                  name={c.visible ? "ui-eye" : "ui-eye-off"}
                  size={13}
                  style={{
                    color: c.visible
                      ? "var(--pg-fg)"
                      : "var(--status-review, var(--pg-muted-fg))",
                  }}
                />
                <span
                  className="flex-1"
                  style={{
                    color: c.visible ? "var(--pg-fg)" : "var(--pg-muted-fg)",
                  }}
                >
                  {c.name}
                </span>
                {!c.visible && (
                  <span
                    className="text-[11px]"
                    data-condition-hidden=""
                    style={{
                      color: "var(--status-review, var(--pg-muted-fg))",
                    }}
                  >
                    {strings.t(M.hidden)}
                  </span>
                )}
                <Switch
                  checked={c.visible}
                  label={strings.t(c.visible ? M.hide : M.show)}
                  onChange={(next) =>
                    void setConditionVisible(objects, c.selfId, next)
                  }
                  data-condition-toggle={c.selfId}
                  data-condition-visible={c.visible ? "true" : "false"}
                />
              </div>
              {open === c.selfId && (
                <ConditionDetails
                  key={`${c.selfId}|${c.visible}`}
                  condition={c}
                  edition={label}
                  onDone={() => setOpen(null)}
                />
              )}
            </div>
          ))}
          <div className="py-1 text-xs text-muted-foreground">
            {strings.t(M.keepTags)}
          </div>
          <div className="pb-2">
            <CockpitBtn sm tone="soft" onClick={props.onEditions}>
              {strings.t(M.editions)}
            </CockpitBtn>
          </div>
        </div>
      </CockpitSection>
      <CockpitSection title={strings.t(M.editTags)}>
        <div className="flex flex-col gap-1.5 pb-2" data-conditional-text="">
          <PropertyField
            path="appliedConditions"
            label={strings.t(M.appliedToSelection)}
            scope="content"
            schemaKind="storyRange"
            style="collection"
            collection="conditions"
          />
        </div>
      </CockpitSection>
    </div>
  );
}

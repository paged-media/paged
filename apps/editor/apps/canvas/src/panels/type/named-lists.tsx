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

// Named lists (the brief's 17.10, Lists → Named lists): a numbering
// list's name and its two continuity flags, edited as a DRAFT under
// Bullets and numbering and saved as ONE `editNumberingList` (Cancel
// writes nothing). The Numbering List Options panel opens the same
// editor over a picked list.
//
// What the list does is read from the engine (protocol 92's `numbering`
// lookup, engine ADR 1390), the paragraphs that take the list from their
// paragraph style included: "Used by · N stories", the first and last
// number of each story at the story break and the pages they are on. A
// continuity draft is previewed from a copy of the document in a second
// engine (list-reads.ts), so the first number after a story break is the
// engine's own while the draft changes; the open document is not touched.
// Continuing across book documents needs a book; this editor has none, so
// the switch is unavailable and says why.

import { useState } from "react";

import {
  CockpitBtn,
  CockpitPanelHeader,
  CockpitRow,
  CockpitSection,
  Icon,
  displayName,
  mutateReported,
  useCanvasClient,
  useCollectionRead,
} from "@paged-media/shell";
import type { Mutation, NumberingListSummary } from "@paged-media/client";
import {
  Checkbox,
  FieldInput,
  FieldSelect,
  LoadFailed,
} from "@paged-media/panel-kit";
import { defineMessages, useStrings } from "@paged-media/strings";

import {
  listStoryRows,
  pageSpan,
  useDocumentLists,
  useNumberingPreview,
  type DocumentLists,
  type PreviewRead,
} from "./list-reads";

export const NL = defineMessages("app.namedLists", {
  namedLists: "Named lists",
  listName: "List name",
  usedBy: "Used by",
  stories: "{count, plural, one {# story} other {# stories}}",
  reading: "Reading…",
  continueNumbering: "Continue numbering",
  acrossStories: "Across stories",
  acrossDocuments: "Across book documents",
  bookOnly:
    "Book continuation applies only to documents in the same ordered book. This document is not in a book.",
  storyBreak: "At the story break",
  story: "Story",
  first: "First",
  last: "Last",
  noUse: "No paragraph counts in this list.",
  carried:
    "A story that carries the count on from an earlier one: the engine does not report its numbers yet (it counts each story alone).",
  affectedPages: "Affected pages · {pages}",
  storiesFailed: "Which stories use this list could not be read.",
  checking: "Numbering the draft…",
  previewUnavailable:
    "No preview of the draft's numbers: this editor cannot open a second copy of the document.",
  previewFailed: "The draft's numbers could not be read: {reason}",
  options: "Named list options",
  continues: "Continue",
  restarts: "Restart per story",
  cancel: "Cancel",
  save: "Save list",
  newList: "New list",
  deleteList: "Delete list",
  noLists: "No named lists in this document.",
  loading: "Loading lists…",
  loadFailed: "Named lists: the document's list could not be read.",
  pick: "Numbering list",
  title: "Numbering List Options",
});

// The switches' test hooks (a `name` keeps the object from being a weak
// type with nothing in common with the input's attributes).
const ACROSS_STORIES = {
  name: "acrossStories",
  "data-named-list-across-stories": "",
};
const ACROSS_DOCUMENTS = {
  name: "acrossDocuments",
  "data-named-list-across-documents": "",
};

const INPUT =
  "h-[28px] w-full rounded-[6px] border border-input bg-background px-2 text-[12px] text-foreground";

interface ListDraft {
  name: string;
  continueAcrossStories: boolean;
}

const NO_STORIES: readonly string[] = [];

const MUTED = { color: "var(--pg-muted-fg)", lineHeight: 1.45 };

/** Each story's first and last number, now or with the continuity draft,
 *  and the pages the list is on. */
function StoryBreak({
  doc,
  listId,
  continues,
  preview,
}: {
  doc: DocumentLists;
  listId: string;
  /** The draft continues the list across stories. */
  continues: boolean;
  preview: PreviewRead;
}) {
  const strings = useStrings();
  if (preview.state === "checking")
    return (
      <div className="pg-ui-xs" data-named-list-story-break="checking">
        {strings.t(NL.checking)}
      </div>
    );
  if (preview.state === "unavailable" || preview.state === "failed")
    return (
      <div
        className="pg-ui-xs"
        data-named-list-story-break={preview.state}
        style={MUTED}
      >
        {preview.state === "failed"
          ? strings.t(NL.previewFailed, { reason: preview.reason ?? "" })
          : strings.t(NL.previewUnavailable)}
      </div>
    );
  const rows = listStoryRows(
    doc,
    listId,
    continues,
    preview.numbering ?? undefined,
  );
  if (rows.length === 0)
    return (
      <div
        className="pg-ui-xs"
        data-named-list-story-break="none"
        style={MUTED}
      >
        {strings.t(NL.noUse)}
      </div>
    );
  const pages = pageSpan(doc, rows);
  return (
    <div
      data-named-list-story-break={preview.state === "ready" ? "draft" : "read"}
    >
      <table className="w-full text-[11.5px]">
        <thead>
          <tr style={{ color: "var(--pg-muted-fg)" }}>
            <th className="text-left font-normal">{strings.t(NL.story)}</th>
            <th className="w-[44px] text-right font-normal">
              {strings.t(NL.first)}
            </th>
            <th className="w-[44px] text-right font-normal">
              {strings.t(NL.last)}
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.storyId} data-named-list-story={r.storyId}>
              <td className="max-w-[140px] truncate" title={r.excerpt}>
                {r.excerpt}
              </td>
              <td
                className="pg-value text-right"
                data-story-first={r.carried ? "carried" : r.first}
                title={r.carried ? strings.t(NL.carried) : undefined}
              >
                {r.carried ? "–" : r.first}
              </td>
              <td
                className="pg-value text-right"
                data-story-last={r.carried ? "carried" : r.last}
                title={r.carried ? strings.t(NL.carried) : undefined}
              >
                {r.carried ? "–" : r.last}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {rows.some((r) => r.carried) ? (
        <div className="pg-ui-xs pt-1" data-named-list-carried="" style={MUTED}>
          {strings.t(NL.carried)}
        </div>
      ) : null}
      {pages ? (
        <div
          className="pg-ui-xs pt-1"
          data-named-list-pages={pages}
          style={MUTED}
        >
          {strings.t(NL.affectedPages, { pages })}
        </div>
      ) : null}
    </div>
  );
}

/** The staged editor of one named list: name and continuity, saved as
 *  one `editNumberingList`. */
export function NamedListEditor({
  list,
  onClose,
}: {
  list: NumberingListSummary;
  /** Closes the editor after Cancel or Save (inline under Bullets and
   *  numbering); absent in the options panel, which stays open. */
  onClose?: () => void;
}) {
  const strings = useStrings();
  const client = useCanvasClient();
  const seed: ListDraft = {
    name: list.name,
    continueAcrossStories: list.continueAcrossStories,
  };
  const key = JSON.stringify([list.selfId, seed]);
  const [draft, setDraft] = useState<{ key: string } & ListDraft>({
    key,
    ...seed,
  });
  // Another list, or this one changed under the editor: start from it
  // (set while rendering, not from an effect).
  if (draft.key !== key) setDraft({ key, ...seed });
  const shown = draft.key === key ? draft : { key, ...seed };
  const name = shown.name.trim();
  const dirty =
    name !== list.name ||
    shown.continueAcrossStories !== list.continueAcrossStories;
  const spec = {
    selfId: list.selfId,
    name: name === "" ? list.name : name,
    continueAcrossStories: shown.continueAcrossStories,
    continueAcrossDocuments: list.continueAcrossDocuments,
  };
  const edit = {
    op: "editNumberingList",
    args: { listId: list.selfId, spec },
  } as Mutation;
  // The stories using the list; a continuity draft's numbers come from a
  // copy of the document with the draft applied.
  const doc = useDocumentLists(true);
  const using = doc.value
    ? listStoryRows(doc.value, list.selfId, list.continueAcrossStories)
    : [];
  const continuityDraft =
    shown.continueAcrossStories !== list.continueAcrossStories;
  const preview = useNumberingPreview(
    continuityDraft ? using.map((r) => r.storyId) : NO_STORIES,
    continuityDraft ? edit : null,
  );

  const save = () => {
    if (!dirty || name === "") return;
    void mutateReported(client, edit, { action: strings.t(NL.save) }).then(() =>
      onClose?.(),
    );
  };
  const cancel = () => {
    setDraft({ key, ...seed });
    onClose?.();
  };

  return (
    <div data-named-list-editor={list.selfId} className="flex flex-col gap-1">
      <CockpitRow label={strings.t(NL.listName)}>
        <FieldInput
          data-named-list-name=""
          className={INPUT}
          value={shown.name}
          onChange={(e) =>
            setDraft({ ...shown, key, name: e.currentTarget.value })
          }
          onKeyDown={(e) => {
            if (e.key === "Enter") save();
            if (e.key === "Escape") cancel();
          }}
        />
      </CockpitRow>
      <CockpitRow label={strings.t(NL.usedBy)}>
        <span
          className="pg-value"
          data-named-list-used-by={doc.value ? using.length : "reading"}
        >
          {doc.value
            ? strings.t(NL.stories, { count: using.length })
            : strings.t(NL.reading)}
        </span>
      </CockpitRow>
      <div className="px-3.5 pt-1 text-[11.5px] font-semibold">
        {strings.t(NL.continueNumbering)}
      </div>
      <div className="flex flex-col gap-1 px-3.5">
        <Checkbox
          checked={shown.continueAcrossStories}
          label={strings.t(NL.acrossStories)}
          onChange={(v) =>
            setDraft({ ...shown, key, continueAcrossStories: v })
          }
          inputProps={ACROSS_STORIES}
        />
        <Checkbox
          checked={list.continueAcrossDocuments}
          disabled
          label={strings.t(NL.acrossDocuments)}
          description={strings.t(NL.bookOnly)}
          inputProps={ACROSS_DOCUMENTS}
        />
      </div>
      <div className="px-3.5 pt-1">
        <div className="text-[11.5px] font-semibold">
          {strings.t(NL.storyBreak)}
        </div>
        {doc.error !== null ? (
          <LoadFailed
            message={strings.t(NL.storiesFailed)}
            detail={doc.error}
            onRetry={doc.retry}
            attr="data-named-list-use-failed"
          />
        ) : doc.value ? (
          <StoryBreak
            doc={doc.value}
            listId={list.selfId}
            continues={shown.continueAcrossStories}
            preview={preview}
          />
        ) : null}
      </div>
      <div className="flex justify-end gap-[5px] px-3 pb-1 pt-1">
        <CockpitBtn sm testId="named-list-cancel" onClick={cancel}>
          {strings.t(NL.cancel)}
        </CockpitBtn>
        <CockpitBtn
          sm
          primary
          testId="named-list-save"
          disabled={!dirty || name === ""}
          onClick={save}
        >
          {strings.t(NL.save)}
        </CockpitBtn>
      </div>
    </div>
  );
}

/** One named list: its name and continuity (read back), a link to its
 *  options (the staged editor, inline) and Delete. */
function NamedListRow({
  list,
  open,
  onToggle,
}: {
  list: NumberingListSummary;
  open: boolean;
  onToggle: () => void;
}) {
  const strings = useStrings();
  const client = useCanvasClient();
  return (
    <div data-list-def={list.selfId} className="flex flex-col">
      <div className="flex items-center gap-[6px] px-3.5 py-[3px]">
        <Icon
          name="ui-rows"
          size={13}
          style={{ color: "var(--pg-muted-fg)", flexShrink: 0 }}
        />
        <span
          data-list-def-name=""
          className="min-w-0 flex-1 truncate text-[12.5px] font-semibold"
          style={{ color: "var(--pg-fg)" }}
        >
          {displayName(list.name)}
        </span>
        <span
          className="pg-ui-xs"
          data-list-def-continuity={
            list.continueAcrossStories ? "continue" : "restart"
          }
          style={{ color: "var(--pg-muted-fg)" }}
        >
          {strings.t(list.continueAcrossStories ? NL.continues : NL.restarts)}
        </span>
        <button
          type="button"
          data-list-def-options=""
          aria-expanded={open}
          onClick={onToggle}
          className="shrink-0 cursor-pointer border-0 bg-transparent px-1 text-[11px] underline"
          style={{ color: "var(--pg-link, var(--pg-primary))" }}
        >
          {strings.t(NL.options)}
        </button>
        <button
          type="button"
          data-list-def-delete=""
          aria-label={strings.t(NL.deleteList)}
          title={strings.t(NL.deleteList)}
          onClick={() =>
            void mutateReported(client, {
              op: "deleteNumberingList",
              args: { listId: list.selfId },
            })
          }
          className="flex h-[20px] w-[20px] shrink-0 cursor-pointer items-center justify-center rounded border-0 bg-transparent"
          style={{ color: "var(--pg-muted-fg)" }}
        >
          <Icon name="ui-x" size={11} />
        </button>
      </div>
      {open ? <NamedListEditor list={list} onClose={onToggle} /> : null}
    </div>
  );
}

/** Named lists under Bullets and numbering. */
export function NamedLists() {
  const strings = useStrings();
  const client = useCanvasClient();
  const read = useCollectionRead<NumberingListSummary>("numberingLists");
  const lists = read.error !== null ? null : read.items;
  const [open, setOpen] = useState<string | null>(null);
  const onNew = () => {
    void mutateReported(client, {
      op: "createNumberingList",
      args: {
        spec: {
          selfId: null,
          name: strings.t(NL.newList),
          continueAcrossStories: false,
          continueAcrossDocuments: false,
        },
      },
    });
  };
  return (
    <CockpitSection title={strings.t(NL.namedLists)}>
      <div
        data-list-definitions={
          read.error !== null ? "failed" : lists === null ? "loading" : "ready"
        }
      >
        {read.error !== null ? (
          <LoadFailed
            message={strings.t(NL.loadFailed)}
            detail={read.error}
            onRetry={read.retry}
          />
        ) : lists === null ? (
          <div className="px-3.5 py-2 text-xs text-muted-foreground">
            {strings.t(NL.loading)}
          </div>
        ) : lists.length === 0 ? (
          <div
            className="px-3.5 py-1 text-xs text-muted-foreground"
            data-empty-list-definitions=""
          >
            {strings.t(NL.noLists)}
          </div>
        ) : (
          <div data-list-def-list="">
            {lists.map((list) => (
              <NamedListRow
                key={list.selfId}
                list={list}
                open={open === list.selfId}
                onToggle={() =>
                  setOpen((o) => (o === list.selfId ? null : list.selfId))
                }
              />
            ))}
          </div>
        )}
        {read.error === null ? (
          <div className="px-3 pt-1">
            <CockpitBtn sm full testId="new-numbering-list" onClick={onNew}>
              {strings.t(NL.newList)}
            </CockpitBtn>
          </div>
        ) : null}
      </div>
    </CockpitSection>
  );
}

/** The Numbering List Options panel (`paged.numbering-list-options`): the
 *  same staged editor over a picked list. */
export function NumberingListOptionsPanel() {
  const strings = useStrings();
  const read = useCollectionRead<NumberingListSummary>("numberingLists");
  const lists = read.error !== null ? null : read.items;
  const [pick, setPick] = useState("");
  const list = lists?.find((l) => l.selfId === pick) ?? lists?.[0] ?? null;
  return (
    <div
      data-object-options-panel={
        read.error !== null ? "failed" : lists ? "numberingList" : "loading"
      }
      data-options-target={list ? `numberingList:${list.selfId}` : ""}
    >
      <CockpitPanelHeader title={strings.t(NL.title)} />
      {read.error !== null ? (
        <LoadFailed
          message={strings.t(NL.loadFailed)}
          detail={read.error}
          onRetry={read.retry}
        />
      ) : lists === null ? null : list === null ? (
        <div
          className="px-3.5 pb-3 text-xs"
          style={{ color: "var(--pg-muted-fg)" }}
          data-options-empty=""
        >
          {strings.t(NL.noLists)}
        </div>
      ) : (
        <>
          <div className="px-3.5 pb-2">
            <CockpitRow label={strings.t(NL.pick)}>
              <FieldSelect
                data-options-picker="numberingList"
                className={INPUT}
                value={list.selfId}
                onChange={(e) => setPick(e.target.value)}
              >
                {lists.map((l) => (
                  <option key={l.selfId} value={l.selfId}>
                    {displayName(l.name)}
                  </option>
                ))}
              </FieldSelect>
            </CockpitRow>
          </div>
          <NamedListEditor key={list.selfId} list={list} />
        </>
      )}
    </div>
  );
}

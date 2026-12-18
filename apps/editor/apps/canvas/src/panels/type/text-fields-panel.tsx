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

// Text fields (paged.text-fields; the brief's 17.15, Properties → Field):
// the placeholders, text variables and Word fields in the text, read from
// the engine (protocol 92's `textFields` lookup, engine ADR 1390).
//
//   · At a plain caret the panel offers Insert…; on a field it names the
//     field, its source and which occurrence it is ("Occurrence 2 of 6 in
//     this story").
//   · THIS OCCURRENCE edits the one field: a display value, previewed in
//     its paragraph, written by Apply here (`setFieldValue`); Use source
//     sets it back to the value the source's other occurrences share.
//   · SOURCE is the repeating rule: one value for every occurrence of the
//     source, with how many it would change.
//
// The panel holds the occurrence it was opened on by its place among its
// source's occurrences in the story (`OccurrenceKey`), not by its offset:
// text inserted before it moves the offset, and the edit still goes to the
// same occurrence.

import { useState } from "react";

import {
  CockpitBtn,
  CockpitPanelHeader,
  CockpitRow,
  CockpitSection,
  mutateReported,
  useCanvasClient,
  useCollection,
  useContentSelection,
} from "@paged-media/shell";
import type {
  CanvasClient,
  Mutation,
  PageSummary,
  TextFieldOccurrence,
  WorkerToMain,
} from "@paged-media/client";
import {
  FieldInput,
  LoadFailed,
  StatusLine,
  Tab,
  TabList,
} from "@paged-media/panel-kit";
import { contentToChar, paragraphTexts } from "@paged-media/plugin-sdk";
import { defineMessages, useStrings } from "@paged-media/strings";

import { CoreCommandButton } from "../../commands/core-command-dialog";
import { useEngineRead, useLookup } from "../../document/use-engine-read";

export const M = defineMessages("app.textFields", {
  title: "Text Fields",
  thisOccurrence: "This occurrence",
  source: "Source",
  occurrenceOf: "Occurrence {index} of {count} in this story",
  kindPlaceholder: "Placeholder",
  kindVariable: "Text variable",
  kindField: "Field",
  dataset: "Dataset",
  others: "Others read",
  othersMixed: "Mixed",
  othersNone: "No other occurrence",
  override: "Override this occurrence",
  displayValue: "Display value",
  keepOthers:
    "{count, plural, one {The other occurrence keeps its value.} other {The other # occurrences keep their values.}}",
  applyHere: "Apply here",
  takeSource: "Use source",
  sourceRule: "Every occurrence of {name}",
  inDocument:
    "{count, plural, one {# occurrence in the document} other {# occurrences in the document}}",
  valueForAll: "Value for all",
  setAll: "Set all",
  wouldChange:
    "{count, plural, =0 {No occurrence would change.} one {# occurrence would change.} other {# occurrences would change.}}",
  insert: "Insert…",
  plainCaret:
    "The caret is not on a field. Insert places a placeholder here; pick a field below to edit it.",
  noCaret: "Place a text caret to insert a field, or pick one below.",
  inThisDocument: "In this document",
  none: "No text fields in this document.",
  loadFailed: "The text fields could not be read.",
  reading: "Reading the text fields…",
  page: "p. {label}",
  noPage: "Not placed",
  gone: "The field this panel was editing is gone (deleted or undone).",
});

/** An occurrence by its place among its source's occurrences in a story:
 *  stable while text before it changes. */
export interface OccurrenceKey {
  storyId: string;
  source: string;
  ordinal: number;
}

/** The occurrences of `o`'s source in its story, in text order. */
function siblings(
  all: readonly TextFieldOccurrence[],
  o: Pick<TextFieldOccurrence, "storyId" | "source">,
): TextFieldOccurrence[] {
  return all
    .filter((x) => x.storyId === o.storyId && x.source === o.source)
    .sort((a, b) => a.offset - b.offset);
}

/** The key of an occurrence. PURE. */
export function keyOf(
  all: readonly TextFieldOccurrence[],
  o: TextFieldOccurrence,
): OccurrenceKey {
  return {
    storyId: o.storyId,
    source: o.source,
    ordinal: siblings(all, o).findIndex((x) => x.id === o.id),
  };
}

/** The occurrence a key names in a fresh read, or null. PURE. */
export function occurrenceOf(
  all: readonly TextFieldOccurrence[],
  key: OccurrenceKey | null,
): TextFieldOccurrence | null {
  if (!key) return null;
  return siblings(all, key)[key.ordinal] ?? null;
}

/** The occurrence at a story character, a caret at either end included. */
function atChar(
  all: readonly TextFieldOccurrence[],
  storyId: string,
  at: number,
): TextFieldOccurrence | null {
  return (
    all.find(
      (o) =>
        o.storyId === storyId && at >= o.offset && at <= o.offset + o.length,
    ) ?? null
  );
}

/** A source as a name: a placeholder's key ("media.paged.data/price" →
 *  "price"), a variable's name, a field's code. */
function nameOf(o: TextFieldOccurrence): string {
  if (o.name) return o.name;
  const slash = o.source.lastIndexOf("/");
  return slash >= 0 ? o.source.slice(slash + 1) : o.source;
}

async function readTexts(
  client: Pick<CanvasClient, "send">,
  storyId: string,
): Promise<string[]> {
  const reply: WorkerToMain = await client.send({
    kind: "requestStoryContent",
    payload: { storyId },
  });
  if (reply.kind !== "storyContentResult" || !reply.payload.content)
    throw new Error(`the story ${storyId} could not be read`);
  return paragraphTexts(reply.payload.content);
}

/** The paragraph holding `o`, with `value` in the field's place. */
function previewLine(
  texts: readonly string[],
  o: TextFieldOccurrence,
  value: string,
): string | null {
  let at = 0;
  for (const p of texts) {
    const chars = [...p];
    if (o.offset >= at && o.offset <= at + chars.length) {
      const from = o.offset - at;
      return (
        chars.slice(0, from).join("") +
        value +
        chars.slice(from + o.length).join("")
      );
    }
    at += chars.length;
  }
  return null;
}

const setValue = (o: TextFieldOccurrence, value: string): Mutation =>
  ({
    op: "setFieldValue",
    args: { storyId: o.storyId, offset: o.offset, value },
  }) as Mutation;

const INPUT =
  "h-[28px] w-full rounded-[6px] border border-input bg-background px-2 text-[12px] text-foreground";
const MUTED = { color: "var(--pg-muted-fg)", lineHeight: 1.45 };

/** The one occurrence: what it shows, and an override for it alone. */
function ThisOccurrence({
  all,
  current,
}: {
  all: readonly TextFieldOccurrence[];
  current: TextFieldOccurrence;
}) {
  const strings = useStrings();
  const client = useCanvasClient();
  const texts = useEngineRead(current.storyId, (c) =>
    readTexts(c, current.storyId),
  );
  // The draft starts from the field's value, and again when the field or
  // its value changes.
  const seedKey = `${current.id}|${current.value}`;
  const [draft, setDraft] = useState({ key: seedKey, value: current.value });
  const value = draft.key === seedKey ? draft.value : current.value;
  const others = all.filter(
    (o) => o.source === current.source && o.id !== current.id,
  );
  const shared = new Set(others.map((o) => o.value));
  const sourceValue = shared.size === 1 ? [...shared][0]! : null;
  const line = texts.value ? previewLine(texts.value, current, value) : null;
  const dataset = current.source.includes("/")
    ? current.source.slice(0, current.source.lastIndexOf("/"))
    : null;
  const apply = (v: string) =>
    void mutateReported(client, setValue(current, v), {
      action: strings.t(M.applyHere),
    });
  return (
    <div data-field-occurrence={current.id} className="flex flex-col gap-1">
      {dataset ? (
        <CockpitRow label={strings.t(M.dataset)}>
          <span className="pg-value" data-field-dataset="">
            {dataset}
          </span>
        </CockpitRow>
      ) : null}
      <CockpitRow label={strings.t(M.others)}>
        <span className="pg-value" data-field-others="">
          {others.length === 0
            ? strings.t(M.othersNone)
            : (sourceValue ?? strings.t(M.othersMixed))}
        </span>
      </CockpitRow>
      <div className="px-3.5 pt-1 text-[11.5px] font-semibold">
        {strings.t(M.override)}
      </div>
      <CockpitRow label={strings.t(M.displayValue)}>
        <FieldInput
          data-field-value=""
          className={INPUT}
          value={value}
          onChange={(e) =>
            setDraft({ key: seedKey, value: e.currentTarget.value })
          }
          onKeyDown={(e) => {
            if (e.key === "Enter" && value !== current.value) apply(value);
          }}
        />
      </CockpitRow>
      {line !== null ? (
        <div className="pg-ui-xs px-3.5" data-field-preview="">
          {line}
        </div>
      ) : null}
      {others.length > 0 ? (
        <div className="pg-ui-xs px-3.5" style={MUTED} data-field-keep="">
          {strings.t(M.keepOthers, { count: others.length })}
        </div>
      ) : null}
      <div className="flex justify-end gap-[5px] px-3 pb-1 pt-1">
        <CockpitBtn
          sm
          testId="field-use-source"
          disabled={sourceValue === null || sourceValue === current.value}
          onClick={() => sourceValue !== null && apply(sourceValue)}
        >
          {strings.t(M.takeSource)}
        </CockpitBtn>
        <CockpitBtn
          sm
          primary
          testId="field-apply-here"
          disabled={value === current.value}
          onClick={() => apply(value)}
        >
          {strings.t(M.applyHere)}
        </CockpitBtn>
      </div>
    </div>
  );
}

/** The repeating rule: one value for every occurrence of the source. */
function SourceRule({
  all,
  current,
}: {
  all: readonly TextFieldOccurrence[];
  current: TextFieldOccurrence;
}) {
  const strings = useStrings();
  const client = useCanvasClient();
  const every = all.filter((o) => o.source === current.source);
  const [draft, setDraft] = useState({ key: current.source, value: "" });
  const value = draft.key === current.source ? draft.value : "";
  const changing = value === "" ? [] : every.filter((o) => o.value !== value);
  const setAll = () => {
    if (changing.length === 0) return;
    // Last first, so a longer value does not move the offsets still to
    // be written.
    const ops = [...changing]
      .sort((a, b) =>
        a.storyId === b.storyId
          ? b.offset - a.offset
          : a.storyId.localeCompare(b.storyId),
      )
      .map((o) => setValue(o, value));
    void mutateReported(
      client,
      ops.length === 1 ? ops[0]! : ({ op: "batch", args: { ops } } as Mutation),
      { action: strings.t(M.setAll) },
    );
  };
  return (
    <div data-field-source={current.source} className="flex flex-col gap-1">
      <div className="px-3.5 text-[11.5px] font-semibold">
        {strings.t(M.sourceRule, { name: nameOf(current) })}
      </div>
      <div className="pg-ui-xs px-3.5" style={MUTED} data-field-source-count="">
        {strings.t(M.inDocument, { count: every.length })}
      </div>
      <CockpitRow label={strings.t(M.valueForAll)}>
        <FieldInput
          data-field-source-value=""
          className={INPUT}
          value={value}
          onChange={(e) =>
            setDraft({ key: current.source, value: e.currentTarget.value })
          }
        />
      </CockpitRow>
      <div
        className="pg-ui-xs px-3.5"
        style={MUTED}
        data-field-would-change={changing.length}
      >
        {strings.t(M.wouldChange, { count: changing.length })}
      </div>
      <div className="flex justify-end px-3 pb-1 pt-1">
        <CockpitBtn
          sm
          primary
          testId="field-set-all"
          disabled={changing.length === 0}
          onClick={setAll}
        >
          {strings.t(M.setAll)}
        </CockpitBtn>
      </div>
    </div>
  );
}

const KIND_LABEL = {
  placeholder: M.kindPlaceholder,
  variable: M.kindVariable,
  field: M.kindField,
} as const;

export function TextFieldsPanel() {
  const strings = useStrings();
  const { contentSelection: sel } = useContentSelection();
  const read = useLookup({ kind: "textFields" });
  const pages = useCollection<PageSummary>("pages") ?? [];
  const all = read.value ?? [];
  const caret = sel && sel.start === sel.end && !sel.cell ? sel : null;
  // The caret's story, to place the caret among the fields.
  // The story id read once: a closure reading `caret!.storyId` would make
  // the compiled component read it while there is no caret.
  const caretStory = caret ? caret.storyId : null;
  const texts = useEngineRead(caretStory, (c) => readTexts(c, caretStory!));
  const selKey = sel ? `${sel.storyId}@${sel.start}-${sel.end}` : "";
  // The occurrence the panel edits: the field the caret was put on, or
  // one picked from the list; held by its key, so text that moves it
  // keeps the edit on it. Latched when the selection moves and the reads
  // for it are in (set while rendering, not from an effect).
  const [latch, setLatch] = useState<{
    selKey: string;
    key: OccurrenceKey | null;
  }>({ selKey: "", key: null });
  const ready =
    read.value !== null &&
    (caret === null || (texts.value !== null && texts.error === null));
  if (latch.selKey !== selKey && ready) {
    const at =
      caret && texts.value
        ? atChar(all, caret.storyId, contentToChar(texts.value, caret.start))
        : null;
    setLatch({
      selKey,
      key: at ? keyOf(all, at) : selKey === "" ? latch.key : null,
    });
  }
  const key = latch.selKey === selKey ? latch.key : null;
  const current = occurrenceOf(all, key);
  const [tab, setTab] = useState<"occurrence" | "source">("occurrence");
  const pageLabel = (o: TextFieldOccurrence) => {
    const p = pages.find((x) => x.selfId === o.pageId);
    return p
      ? strings.t(M.page, { label: p.name ?? String(p.index + 1) })
      : strings.t(M.noPage);
  };

  return (
    <div
      data-text-fields-panel={
        read.error !== null ? "failed" : read.value ? "ready" : "loading"
      }
      className="flex h-full min-h-0 flex-col overflow-y-auto pb-3"
    >
      <CockpitPanelHeader title={strings.t(M.title)} />
      {read.error !== null ? (
        <LoadFailed
          message={strings.t(M.loadFailed)}
          detail={read.error}
          onRetry={read.retry}
        />
      ) : read.value === null ? (
        <div className="px-3.5 py-2 text-xs" style={MUTED}>
          {strings.t(M.reading)}
        </div>
      ) : current ? (
        <>
          <div className="px-3.5 pb-1" data-field-current={current.id}>
            <div className="text-[12.5px] font-semibold" data-field-name="">
              {nameOf(current)} · {strings.t(KIND_LABEL[current.kind])}
            </div>
            <div className="pg-ui-xs" style={MUTED} data-field-ordinal="">
              {strings.t(M.occurrenceOf, {
                index: key!.ordinal + 1,
                count: siblings(all, current).length,
              })}
            </div>
          </div>
          <TabList
            label={strings.t(M.title)}
            className="flex gap-[4px] px-3 pb-2"
          >
            {(["occurrence", "source"] as const).map((id) => (
              <Tab
                key={id}
                selected={tab === id}
                data-field-tab={id}
                onClick={() => setTab(id)}
                className="rounded-[5px] border-0 px-2 py-1 text-[12px]"
              >
                {strings.t(id === "occurrence" ? M.thisOccurrence : M.source)}
              </Tab>
            ))}
          </TabList>
          {tab === "occurrence" ? (
            <ThisOccurrence all={all} current={current} />
          ) : (
            <SourceRule all={all} current={current} />
          )}
        </>
      ) : (
        <div className="px-3.5 pb-2">
          {key ? (
            <StatusLine tone="warn">{strings.t(M.gone)}</StatusLine>
          ) : null}
          <div className="pg-ui-xs pb-2" style={MUTED} data-field-at-caret="">
            {strings.t(caret ? M.plainCaret : M.noCaret)}
          </div>
          <CoreCommandButton
            op="insertField"
            label={strings.t(M.insert)}
            testId="field-insert"
            disabled={!caret}
            prefill={{
              ...(caret
                ? {
                    storyId: `story:${caret.storyId}`,
                    // The op takes story characters; the caret counts
                    // UTF-8 bytes and paragraph breaks.
                    offset: texts.value
                      ? contentToChar(texts.value, caret.start)
                      : caret.start,
                  }
                : {}),
              field: {
                placeholder: {
                  plugin: "media.paged.data",
                  key: "field",
                  value: "",
                },
              },
            }}
          />
        </div>
      )}
      {read.value !== null ? (
        <CockpitSection title={strings.t(M.inThisDocument)}>
          {all.length === 0 ? (
            <div
              className="px-3.5 py-1 text-xs"
              style={MUTED}
              data-options-empty=""
            >
              {strings.t(M.none)}
            </div>
          ) : (
            <div data-field-list="">
              {all.map((o) => (
                <button
                  type="button"
                  key={o.id}
                  data-field-row={o.id}
                  aria-current={current?.id === o.id}
                  onClick={() => setLatch({ selKey, key: keyOf(all, o) })}
                  className="flex w-full cursor-pointer items-center gap-2 border-0 bg-transparent px-3.5 py-[3px] text-left text-[12px]"
                >
                  <span className="min-w-0 flex-1 truncate">
                    {nameOf(o)} · {o.value}
                  </span>
                  <span className="pg-ui-xs shrink-0" style={MUTED}>
                    {pageLabel(o)}
                  </span>
                </button>
              ))}
            </div>
          )}
        </CockpitSection>
      ) : null}
    </div>
  );
}

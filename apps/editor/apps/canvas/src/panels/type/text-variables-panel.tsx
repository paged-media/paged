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

// Text variables (paged.text-variables; the brief's 17.17, Type →
// Variables). Placing a variable and changing its shared definition are
// two tabs:
//
//   · INSERT finds a variable, shows the value each use holds on its page
//     (protocol 92's `textFields` lookup, engine ADR 1390) and places it
//     at the caret (`insertField` with a text variable).
//   · DEFINITIONS edits the shared definition as a draft. Before anything
//     is written, every use is listed by page with the text a custom
//     variable will print (its text before, text and text after); Apply
//     writes the changed fields as ONE batch (one undo step), Cancel drops
//     the draft.
//
// An empty document offers New variable, a failed read offers Retry. The
// lookup reports the text a use holds in the file (its last baked result),
// not the value the renderer resolves when it prints: a custom variable's
// is its definition, which the panel shows; a variable set per page (a
// running header, a page number) is not reported per page yet (engine ADR
// 1390), and the panel says so for those.

import { useState } from "react";

import {
  CockpitBtn,
  CockpitPanelHeader,
  CockpitRow,
  CockpitSection,
  displayName,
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
  Value,
  WorkerToMain,
} from "@paged-media/client";
import {
  FieldInput,
  FieldSelect,
  LoadFailed,
  Tab,
  TabList,
} from "@paged-media/panel-kit";
import { contentToChar, paragraphTexts } from "@paged-media/plugin-sdk";
import { defineMessages, useStrings } from "@paged-media/strings";

import { CoreCommandButton } from "../../commands/core-command-dialog";
import { useEngineRead, useLookup } from "../../document/use-engine-read";

export const M = defineMessages("app.textVariables", {
  title: "Text Variables",
  insertTab: "Insert",
  definitions: "Definitions",
  find: "Find variable",
  noMatch: "No variable matches.",
  empty: "This document has no text variables.",
  newVariable: "New variable",
  newShort: "New…",
  delete: "Delete",
  loadFailed: "The text variables could not be read.",
  reading: "Reading the text variables…",
  resolved: "Resolved on its pages",
  noUses: "Not used in the text yet.",
  uses: "{count, plural, one {Used on # page} other {Used on # pages}}",
  pageValue: "Page {label} · {value}",
  noPage: "Not placed · {value}",
  perPage:
    "This variable is set on each page when printed. The values here are the text the file holds; the engine does not report the value on each page yet.",
  insert: "Insert",
  insertHere: "Insert places the variable at the text caret.",
  noCaret: "Place a text caret to insert a variable.",
  editDefinition: "Edit definition…",
  variable: "Variable",
  name: "Name",
  type: "Type",
  contents: "Text",
  textBefore: "Text before",
  textAfter: "Text after",
  shared: "Changing the shared definition updates every use.",
  preview:
    "{count, plural, one {Preview of the use} other {Preview of all # uses}}",
  apply: "Apply to all uses",
  cancel: "Cancel",
});

/** One variable's shared definition, as the object model reads it. */
export interface VariableDefinition {
  /** The object-model address, `textVariable:<id>`. */
  address: string;
  id: string;
  name: string;
  type: string;
  contents: string;
  textBefore: string;
  textAfter: string;
}

type DraftFields = Pick<
  VariableDefinition,
  "name" | "contents" | "textBefore" | "textAfter"
>;

const PATHS: Record<keyof DraftFields, string> = {
  name: "textVariableName",
  contents: "textVariableContents",
  textBefore: "textVariableTextBefore",
  textAfter: "textVariableTextAfter",
};

async function getText(
  client: Pick<CanvasClient, "send">,
  address: string,
  path: string,
): Promise<string> {
  const reply = (await client.send({
    kind: "requestGet",
    payload: { address, path },
  })) as WorkerToMain;
  if (reply.kind !== "propertyValue") return "";
  const v = reply.payload.value as { value?: unknown } | null;
  return typeof v?.value === "string" ? v.value : "";
}

/** Every text variable of the document, with its definition. */
export async function readVariables(
  client: Pick<CanvasClient, "send">,
): Promise<VariableDefinition[]> {
  const reply = (await client.send({
    kind: "requestQuery",
    payload: { selector: "textVariable" },
  })) as WorkerToMain;
  if (reply.kind !== "queryResult")
    throw new Error(`unexpected reply ${reply.kind}`);
  if (reply.payload.error) throw new Error(JSON.stringify(reply.payload.error));
  const out: VariableDefinition[] = [];
  for (const address of reply.payload.addresses) {
    const [name, type, contents, textBefore, textAfter] = await Promise.all(
      [
        PATHS.name,
        "textVariableType",
        PATHS.contents,
        PATHS.textBefore,
        PATHS.textAfter,
      ].map((p) => getText(client, address, p)),
    );
    out.push({
      address,
      id: address.slice(address.indexOf(":") + 1),
      name: name!,
      type: type!,
      contents: contents!,
      textBefore: textBefore!,
      textAfter: textAfter!,
    });
  }
  return out;
}

/** The draft's changed fields as one mutation (a batch when several). */
export function definitionMutation(
  v: VariableDefinition,
  draft: DraftFields,
): Mutation | null {
  const ops: Mutation[] = [];
  for (const k of Object.keys(PATHS) as Array<keyof DraftFields>)
    if (draft[k] !== v[k])
      ops.push({
        op: "set",
        args: {
          address: v.address,
          path: PATHS[k],
          value: { type: "text", value: draft[k] } as Value,
        },
      } as Mutation);
  if (ops.length === 0) return null;
  return ops.length === 1
    ? ops[0]!
    : ({ op: "batch", args: { ops } } as Mutation);
}

/** A variable's uses: the occurrences whose source is its id. */
const usesOf = (all: readonly TextFieldOccurrence[], v: VariableDefinition) =>
  all.filter((o) => o.kind === "variable" && o.source === v.id);

/** A variable the renderer sets per page: anything but custom text. */
const perPage = (v: Pick<VariableDefinition, "type">) =>
  v.type !== "" && v.type !== "CustomTextType";

/** What a custom variable prints: its text between its text before and
 *  after; null for one the renderer sets per page. */
export function printed(
  v: Pick<VariableDefinition, "type" | "contents" | "textBefore" | "textAfter">,
): string | null {
  return perPage(v) ? null : `${v.textBefore}${v.contents}${v.textAfter}`;
}

const MUTED = { color: "var(--pg-muted-fg)", lineHeight: 1.45 };
const INPUT =
  "h-[28px] w-full rounded-[6px] border border-input bg-background px-2 text-[12px] text-foreground";

function usePageLabel() {
  const strings = useStrings();
  const pages = useCollection<PageSummary>("pages") ?? [];
  return (o: TextFieldOccurrence, shown?: string) => {
    const value = shown ?? o.value;
    const p = pages.find((x) => x.selfId === o.pageId);
    return p
      ? strings.t(M.pageValue, {
          label: p.name ?? String(p.index + 1),
          value,
        })
      : strings.t(M.noPage, { value });
  };
}

/** Insert: find a variable, see its uses, place it at the caret. */
function InsertTab({
  vars,
  uses,
  picked,
  onPick,
  onEdit,
}: {
  vars: readonly VariableDefinition[];
  uses: readonly TextFieldOccurrence[];
  picked: VariableDefinition | null;
  onPick: (id: string) => void;
  onEdit: () => void;
}) {
  const strings = useStrings();
  const client = useCanvasClient();
  const label = usePageLabel();
  const { contentSelection: sel } = useContentSelection();
  const caret = sel && sel.start === sel.end && !sel.cell ? sel : null;
  // The story id read once: a closure reading `caret!.storyId` would make
  // the compiled component read it while there is no caret.
  const caretStory = caret ? caret.storyId : null;
  const texts = useEngineRead(caretStory, async (c) => {
    const reply = (await c.send({
      kind: "requestStoryContent",
      payload: { storyId: caretStory! },
    })) as WorkerToMain;
    if (reply.kind !== "storyContentResult" || !reply.payload.content)
      throw new Error("the story could not be read");
    return paragraphTexts(reply.payload.content);
  });
  const [search, setSearch] = useState("");
  const shown = vars.filter((v) =>
    v.name.toLowerCase().includes(search.trim().toLowerCase()),
  );
  const mine = picked ? usesOf(uses, picked) : [];
  const pages = new Set(mine.map((o) => o.pageId).filter(Boolean));
  const insert = () => {
    if (!picked || !caret || !texts.value) return;
    void mutateReported(
      client,
      {
        op: "insertField",
        args: {
          storyId: caret.storyId,
          offset: contentToChar(texts.value, caret.start),
          field: { textVariable: { variableId: picked.id } },
        },
      } as Mutation,
      { action: strings.t(M.insert) },
    );
  };
  return (
    <div data-variables-insert="" className="flex flex-col gap-1">
      <div className="px-3.5">
        <FieldInput
          data-variables-search=""
          className={INPUT}
          placeholder={strings.t(M.find)}
          aria-label={strings.t(M.find)}
          value={search}
          onChange={(e) => setSearch(e.currentTarget.value)}
        />
      </div>
      {shown.length === 0 ? (
        <div className="pg-ui-xs px-3.5" style={MUTED} data-variables-none="">
          {strings.t(M.noMatch)}
        </div>
      ) : (
        <div data-variables-list="">
          {shown.map((v) => {
            const first = usesOf(uses, v)[0];
            return (
              <button
                type="button"
                key={v.id}
                data-variable-row={v.id}
                aria-current={picked?.id === v.id}
                onClick={() => onPick(v.id)}
                className="flex w-full cursor-pointer items-center gap-2 border-0 bg-transparent px-3.5 py-[3px] text-left text-[12px]"
              >
                <span className="min-w-0 flex-1 truncate font-semibold">
                  {displayName(v.name)}
                </span>
                <span className="pg-value shrink-0 truncate">
                  {printed(v) ?? first?.value ?? ""}
                </span>
              </button>
            );
          })}
        </div>
      )}
      {picked ? (
        <CockpitSection title={strings.t(M.resolved)}>
          <div data-variable-uses={picked.id} className="px-3.5">
            {mine.length === 0 ? (
              <div className="pg-ui-xs" style={MUTED}>
                {strings.t(M.noUses)}
              </div>
            ) : (
              <>
                {mine.slice(0, 6).map((o) => (
                  <div key={o.id} className="pg-ui-xs" data-variable-use={o.id}>
                    {label(o, printed(picked) ?? o.value)}
                  </div>
                ))}
                <div className="pg-ui-xs pt-1" style={MUTED}>
                  {strings.t(M.uses, { count: pages.size })}
                </div>
              </>
            )}
            {perPage(picked) ? (
              <div
                className="pg-ui-xs pt-1"
                style={MUTED}
                data-variable-per-page=""
              >
                {strings.t(M.perPage)}
              </div>
            ) : null}
          </div>
        </CockpitSection>
      ) : null}
      <div className="pg-ui-xs px-3.5" style={MUTED} data-variables-caret="">
        {strings.t(caret ? M.insertHere : M.noCaret)}
      </div>
      <div className="flex justify-end gap-[5px] px-3 pb-1 pt-1">
        <CockpitBtn
          sm
          testId="variable-edit-definition"
          disabled={!picked}
          onClick={onEdit}
        >
          {strings.t(M.editDefinition)}
        </CockpitBtn>
        <CockpitBtn
          sm
          primary
          testId="variable-insert"
          disabled={!picked || !caret || !texts.value}
          onClick={insert}
        >
          {strings.t(M.insert)}
        </CockpitBtn>
      </div>
    </div>
  );
}

/** Definitions: the shared definition as a draft, every use previewed. */
function DefinitionsTab({
  vars,
  uses,
  picked,
  onPick,
}: {
  vars: readonly VariableDefinition[];
  uses: readonly TextFieldOccurrence[];
  picked: VariableDefinition;
  onPick: (id: string) => void;
}) {
  const strings = useStrings();
  const client = useCanvasClient();
  const label = usePageLabel();
  const seed: DraftFields = {
    name: picked.name,
    contents: picked.contents,
    textBefore: picked.textBefore,
    textAfter: picked.textAfter,
  };
  const seedKey = JSON.stringify([picked.address, seed]);
  const [state, setState] = useState({ key: seedKey, draft: seed });
  const draft = state.key === seedKey ? state.draft : seed;
  const patch = (p: Partial<DraftFields>) =>
    setState({ key: seedKey, draft: { ...draft, ...p } });
  const mutation = definitionMutation(picked, draft);
  const mine = usesOf(uses, picked);
  const willPrint = printed({ ...picked, ...draft });
  const field = (k: keyof DraftFields, title: string) => (
    <CockpitRow label={strings.t(title)}>
      <FieldInput
        data-variable-field={k}
        className={INPUT}
        value={draft[k]}
        onChange={(e) => patch({ [k]: e.currentTarget.value })}
      />
    </CockpitRow>
  );
  return (
    <div data-variables-definitions={picked.id} className="flex flex-col gap-1">
      <CockpitRow label={strings.t(M.variable)}>
        <FieldSelect
          data-variables-picker=""
          className={INPUT}
          value={picked.id}
          onChange={(e) => onPick(e.target.value)}
        >
          {vars.map((v) => (
            <option key={v.id} value={v.id}>
              {displayName(v.name)}
            </option>
          ))}
        </FieldSelect>
      </CockpitRow>
      <CockpitRow label={strings.t(M.type)}>
        <span className="pg-value" data-variable-type="">
          {picked.type}
        </span>
      </CockpitRow>
      {field("name", M.name)}
      {field("contents", M.contents)}
      {field("textBefore", M.textBefore)}
      {field("textAfter", M.textAfter)}
      <div className="pg-ui-xs px-3.5" style={MUTED}>
        {strings.t(M.shared)}
      </div>
      {mutation ? (
        <div
          className="px-3.5 pt-1"
          data-variable-preview={willPrint === null ? "per-page" : "ready"}
        >
          <div className="text-[11.5px] font-semibold">
            {strings.t(M.preview, { count: mine.length })}
          </div>
          {mine.map((o) => (
            <div
              key={o.id}
              className="pg-ui-xs"
              data-variable-preview-use={o.id}
            >
              {label(o, willPrint ?? o.value)}
            </div>
          ))}
          {willPrint === null ? (
            <div className="pg-ui-xs pt-1" style={MUTED}>
              {strings.t(M.perPage)}
            </div>
          ) : null}
        </div>
      ) : null}
      <div className="flex justify-end gap-[5px] px-3 pb-1 pt-1">
        <CockpitBtn
          sm
          testId="variable-cancel"
          disabled={!mutation}
          onClick={() => setState({ key: seedKey, draft: seed })}
        >
          {strings.t(M.cancel)}
        </CockpitBtn>
        <CockpitBtn
          sm
          primary
          testId="variable-apply"
          disabled={!mutation || draft.name.trim() === ""}
          onClick={() =>
            mutation &&
            void mutateReported(client, mutation, {
              action: strings.t(M.apply),
            })
          }
        >
          {strings.t(M.apply)}
        </CockpitBtn>
      </div>
    </div>
  );
}

export function TextVariablesPanel() {
  const strings = useStrings();
  const read = useEngineRead("textVariables", readVariables);
  const fields = useLookup({ kind: "textFields" });
  const vars = read.value ?? [];
  const uses = fields.value ?? [];
  const [tab, setTab] = useState<"insert" | "definitions">("insert");
  const [pick, setPick] = useState("");
  const picked = vars.find((v) => v.id === pick) ?? vars[0] ?? null;
  return (
    <div
      data-text-variables-panel={
        read.error !== null ? "failed" : read.value ? "ready" : "loading"
      }
      className="flex h-full min-h-0 flex-col overflow-y-auto pb-3"
    >
      <CockpitPanelHeader title={strings.t(M.title)} />
      <div
        className="flex flex-wrap gap-[5px] px-3.5 pb-2"
        data-options-actions="textVariable"
      >
        <CoreCommandButton
          op="createTextVariable"
          label={strings.t(M.newShort)}
          testId="text-variable-new"
          prefill={{ name: strings.t(M.newVariable), contents: "" }}
        />
        <CoreCommandButton
          op="deleteTextVariable"
          label={strings.t(M.delete)}
          testId="text-variable-delete"
          disabled={!picked}
          args={picked ? { variableId: picked.address } : undefined}
        />
      </div>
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
      ) : picked === null ? (
        <div
          className="px-3.5 pb-3 text-xs"
          style={MUTED}
          data-options-empty=""
        >
          {strings.t(M.empty)}
        </div>
      ) : (
        <>
          <TabList
            label={strings.t(M.title)}
            className="flex gap-[4px] px-3 pb-2"
          >
            {(["insert", "definitions"] as const).map((id) => (
              <Tab
                key={id}
                selected={tab === id}
                data-variables-tab={id}
                onClick={() => setTab(id)}
                className="rounded-[5px] border-0 px-2 py-1 text-[12px]"
              >
                {strings.t(id === "insert" ? M.insertTab : M.definitions)}
              </Tab>
            ))}
          </TabList>
          {fields.error !== null ? (
            <LoadFailed
              message={strings.t(M.loadFailed)}
              detail={fields.error}
              onRetry={fields.retry}
            />
          ) : null}
          {tab === "insert" ? (
            <InsertTab
              vars={vars}
              uses={uses}
              picked={picked}
              onPick={setPick}
              onEdit={() => setTab("definitions")}
            />
          ) : (
            <DefinitionsTab
              vars={vars}
              uses={uses}
              picked={picked}
              onPick={setPick}
            />
          )}
        </>
      )}
    </div>
  );
}

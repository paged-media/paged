/*
 * This file is part of paged (https://paged.media).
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

// ADR 323 (object-model design §4 "Panels") — the Word document's object
// properties as a SCHEMA panel of property rows. The host renders each row
// with its schema-driven `PropertyField` over `host.objects` (widget from
// the docxDocument / block / run / mergeField schema row, one undo step per
// commit, "Bind to data…" on every field). The bundle declares fields, never
// widgets; the outline panel stays as it is.

import type {
  BundleHost,
  Disposable,
  PanelSchema,
} from "@paged-media/plugin-api";
import { listingHost } from "@paged-media/helpers";
import {
  propertyRows,
  publishObjectList,
  textRow,
} from "@paged-media/plugin-sdk";
import { t } from "@paged-media/strings";

import { DOC } from "../messages.js";
import { PLUGIN_ID } from "../model.js";
import { PANEL_FIELDS } from "../object-model.js";
import { holdsMark, visibleText } from "../visible-text.js";
import { styleDisplayName } from "./outline-model.js";

export const PROPERTIES_PANEL_ID = "media.paged.doc.panel.properties";

const DOCUMENT = `plugin:${PLUGIN_ID}/docxDocument`;
const BLOCK = `plugin:${PLUGIN_ID}/block`;
const RUN = `plugin:${PLUGIN_ID}/run`;
const MERGE_FIELD = `plugin:${PLUGIN_ID}/mergeField`;

/** Published bindings the lists and their property rows share. */
export const BIND = {
  mergeFields: "doc.properties.mergeFields",
  mergeField: "doc.properties.mergeField",
  blocks: "doc.properties.blocks",
  block: "doc.properties.block",
  runs: "doc.properties.runs",
  run: "doc.properties.run",
  /** The picked block's paragraph style, by its name. */
  blockStyle: "doc.properties.blockStyle",
  /** The picked run's words when it holds a note's mark: typing over the
   *  mark would delete the note, so that run is shown, not edited. */
  runShown: "doc.properties.runShown",
} as const;

const paths = (kind: string, group: string) =>
  PANEL_FIELDS.filter(
    (f) => `plugin:${PLUGIN_ID}/${f.kind}` === kind && f.group === group,
  ).map((f) => f.path);

const list = (rows: string, select: string) => ({
  widget: "paged.list",
  list: {
    items: { kind: "binding" as const, bind: rows },
    labelField: "name",
    secondaryField: "secondary",
    selectionBinding: select,
  },
});

/** The panel, from `PANEL_FIELDS` (every entry is a row of its kind), in
 *  the editor's language when it is registered. */
export const docPropertiesPanel = (): PanelSchema => ({
  id: PROPERTIES_PANEL_ID,
  title: t(DOC.propertiesTitle),
  icon: "panel-properties",
  defaultDock: "right",
  sections: [
    {
      title: t(DOC.sectionDocument),
      // The selected frame's Word document (`<selected> > docxDocument`).
      rows: propertyRows(DOCUMENT, paths(DOCUMENT, "Document"), "selection", {
        labels: { fileName: t(DOC.fileName), blockCount: t(DOC.blockCount) },
      }),
    },
    {
      title: t(DOC.sectionMailMerge),
      rows: [
        ...propertyRows(DOCUMENT, paths(DOCUMENT, "Mail merge"), "selection", {
          labels: { mergeFieldNames: t(DOC.mergeFields) },
          // The names in a line, nothing when there are none.
          row: () => ({ readOnly: true }),
        }),
        list(BIND.mergeFields, BIND.mergeField),
        ...propertyRows(
          MERGE_FIELD,
          paths(MERGE_FIELD, "Mail merge"),
          { bind: BIND.mergeField },
          { labels: { value: t(DOC.mergeValue) } },
        ),
      ],
    },
    {
      title: t(DOC.sectionBlock),
      collapsible: true,
      rows: [
        list(BIND.blocks, BIND.block),
        textRow(
          { bind: BIND.blockStyle },
          { label: t(DOC.paragraphStyle), visible: { bind: BIND.blockStyle } },
        ),
      ],
    },
    {
      title: t(DOC.sectionRun),
      collapsible: true,
      rows: [
        list(BIND.runs, BIND.run),
        textRow(
          { bind: BIND.runShown },
          { label: t(DOC.text), visible: { bind: BIND.runShown } },
        ),
        ...propertyRows(
          RUN,
          paths(RUN, "Run"),
          { bind: BIND.run },
          {
            labels: { text: t(DOC.text) },
            row: () => ({ visible: { bind: BIND.runShown, negate: true } }),
          },
        ),
      ],
    },
  ],
});

/** Keep the lists live: the merge fields and blocks of the selected Word
 *  frame, and the runs of the picked block. A list holds on to the selection
 *  it last heard of, and going to another open document is no selection:
 *  the lists start over there. */
export function publishPropertyLists(host: BundleHost): Disposable {
  let lists = listsOf(host);
  const opened = host.document.onDidOpen(() => {
    lists.dispose();
    lists = listsOf(host);
  });
  return {
    dispose: () => {
      opened.dispose();
      lists.dispose();
    },
  };
}

/** A list's words: a block's kind by its name, and text without the marks
 *  no font draws. */
function wordOf(path: string, value: unknown): unknown {
  if (typeof value !== "string") return value;
  if (path === "kind")
    return value === "paragraph"
      ? t(DOC.paragraph)
      : value === "table"
        ? t(DOC.table)
        : value === "image"
          ? t(DOC.image)
          : value;
  if (path !== "text") return value;
  return visibleText(value).trim() === "" && holdsMark(value)
    ? t(DOC.noteReference)
    : visibleText(value);
}

/** Publish what the panel says of the picked block and run in words. */
function publishPicked(host: BundleHost): Disposable {
  let generation = 0;
  const read = async (address: unknown, path: string) => {
    if (typeof address !== "string" || !address) return null;
    const v = await host.objects.get(address, path).catch(() => null);
    return v?.kind === "value" && typeof v.value === "string" ? v.value : null;
  };
  const say = (name: string, text: string) => {
    if (host.bindings.get(name) !== text) host.bindings.publish(name, text);
  };
  const refresh = async () => {
    const mine = ++generation;
    const [style, text] = await Promise.all([
      read(host.bindings.get(BIND.block), "paragraphStyle"),
      read(host.bindings.get(BIND.run), "text"),
    ]);
    const styles = style
      ? ((await host.document
          .collection("paragraphStyles")
          .catch(() => [])) as Array<{
          selfId: string;
          name: string;
          basedOn: string | null;
        }>)
      : [];
    if (mine !== generation) return;
    say(
      BIND.blockStyle,
      style
        ? styleDisplayName(
            style,
            styles.map((s) => ({
              id: s.selfId,
              name: s.name,
              basedOn: s.basedOn,
            })),
          )
        : "",
    );
    say(
      BIND.runShown,
      text !== null && holdsMark(text) ? String(wordOf("text", text)) : "",
    );
  };
  const subs = [
    host.bindings.onDidChange((name) => {
      if (name === BIND.block || name === BIND.run) void refresh();
    }),
    host.objects.onDidChange(() => void refresh()),
  ];
  return {
    dispose: () => {
      generation += 1;
      for (const s of subs) s.dispose();
    },
  };
}

function listsOf(own: BundleHost): Disposable {
  const host = listingHost(own, wordOf);
  const one = (sel: readonly string[]) => (sel.length === 1 ? sel[0]! : null);
  const lists = [
    publishPicked(own),
    publishObjectList(host, {
      rows: BIND.mergeFields,
      select: BIND.mergeField,
      selector: (sel) => (one(sel) ? `${one(sel)} > ${MERGE_FIELD}` : null),
      secondaryPath: "value",
    }),
    publishObjectList(host, {
      rows: BIND.blocks,
      select: BIND.block,
      selector: (sel) => (one(sel) ? `${one(sel)} > ${BLOCK}` : null),
      labelPath: "text",
      secondaryPath: "kind",
    }),
  ];
  // Runs follow the picked block (a published binding, not the selection).
  const runs = publishObjectList(host, {
    rows: BIND.runs,
    select: BIND.run,
    selector: () => {
      const block = host.bindings.get(BIND.block);
      return typeof block === "string" && block ? `${block} > ${RUN}` : null;
    },
    labelPath: "text",
    secondaryPath: "mergeField",
  });
  // Direct Layout 26.02 — the run editor never outlives its paragraph:
  // a run of another block is cleared the moment the block changes, not
  // when the new block's runs have been read (a write in between would
  // land in the paragraph the person left).
  const sub = host.bindings.onDidChange((name) => {
    if (name !== BIND.block) return;
    const run = host.bindings.get(BIND.run);
    if (
      typeof run === "string" &&
      !runOfBlock(run, host.bindings.get(BIND.block))
    ) {
      host.bindings.delete(BIND.run);
      host.bindings.publish(BIND.runs, []);
    }
    void runs.refresh();
  });
  return {
    dispose: () => {
      sub.dispose();
      runs.dispose();
      for (const l of lists) l.dispose();
    },
  };
}

/** Whether `run` (`…/run/<frame>/b<i>/r<j>`) sits in `block`
 *  (`…/block/<frame>/b<i>`): its id is the block's id and more. */
export function runOfBlock(run: string, block: unknown): boolean {
  if (typeof block !== "string") return false;
  const runId = run.slice(run.indexOf("/run/") + 5);
  const blockId = block.slice(block.indexOf("/block/") + 7);
  return block.includes("/block/") && runId.startsWith(`${blockId}/`);
}

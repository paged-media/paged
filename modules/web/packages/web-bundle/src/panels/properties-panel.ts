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

// ADR 323 (object-model design §4 "Panels") — the web frame's object
// properties as a SCHEMA panel of property rows: the host renders each row
// with its one schema-driven `PropertyField` over `host.objects` (the
// widget comes from the webFrame / templateVar / cssVar schema row, a
// commit is one undo step, and every field offers "Bind to data…"). The
// bundle declares fields, never widgets. The HTML, CSS and template
// variables are edited in the Web source panel only (its unsaved draft
// would otherwise conflict with a second editor of the same source); this
// panel holds the render options, the document values and the CSS
// variables.
//
// Direct Layout 27.02: each section names how far its edits reach. The
// render options and the CSS variables are this frame's; a document value
// is the same in every frame that names it. The media option is a class on
// the frame's body, and the panel says that browser media queries do not
// follow it. While the selected frame has an unsaved draft in Web source
// whose overflow differs from the frame's, a warning offers to review the
// draft; saving it reconciles the two (draft-reconcile.ts).

import type {
  BundleHost,
  Disposable,
  ElementId,
  PanelSchema,
} from "@paged-media/plugin-api";
import { propertyRows, publishObjectList } from "@paged-media/plugin-sdk";
import { defineMessages, t } from "@paged-media/strings";

import { asFrameTarget } from "../../../web-model/src";
import { PANEL_FIELDS, PLUGIN_ID } from "../object-model";
import { loadWebSource } from "../source-part";
import { draftKeyFor, type DraftStore } from "./draft-store";

export const PROPERTIES_PANEL_ID = "media.paged.web.panel.properties";

const WEB_FRAME = `plugin:${PLUGIN_ID}/webFrame`;
const TEMPLATE_VAR = `plugin:${PLUGIN_ID}/templateVar`;
const CSS_VAR = `plugin:${PLUGIN_ID}/cssVar`;

/** Published bindings the lists and their property rows share. */
export const BIND = {
  templateVars: "web.properties.templateVars",
  templateVar: "web.properties.templateVar",
  cssVars: "web.properties.cssVars",
  cssVar: "web.properties.cssVar",
  /** True while the selected frame's unsaved source draft has an overflow
   *  setting other than the frame's. */
  draftConflict: "web.properties.draftConflict",
} as const;

/** Opens Web source (payload `{ tab, review }`). */
const OPEN_SOURCE = "media.paged.web.command.openWebSource";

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

const M = defineMessages("web.properties", {
  title: "Web frame properties",
  render: "Rendering",
  thisFrame: "This frame",
  entireDocument: "Entire document",
  mediaNote:
    "This class styles the frame. Browser media queries still use screen.",
  draftConflict:
    "The source draft uses a different overflow setting. Review it before saving.",
  reviewDraft: "Review draft",
  documentValues: "Document values",
  value: "Value",
  documentValuesNote:
    "The values behind {{doc.…}} and {{data.…}}; edit a frame's variables in Web source.",
  cssVariables: "CSS variables",
  localInputs: "Local inputs in Web source",
});

/** The panel, from `PANEL_FIELDS` (every entry is a row of its kind), in
 *  the editor's language when it is asked for. */
export const webPropertiesPanel = (): PanelSchema => ({
  id: PROPERTIES_PANEL_ID,
  title: t(M.title),
  icon: "panel-properties",
  defaultDock: "right",
  sections: [
    {
      title: t(M.render),
      detail: t(M.thisFrame),
      rows: [
        // The selected frame's web frame (`<selected> > webFrame`).
        ...propertyRows(WEB_FRAME, paths(WEB_FRAME, "Render"), "selection"),
        { widget: "paged.label", props: { text: t(M.mediaNote) } },
        // Its unsaved draft in Web source disagrees on overflow: say so
        // before either version is saved over the other.
        {
          widget: "paged.label",
          props: { text: t(M.draftConflict) },
          visible: { bind: BIND.draftConflict },
        },
        {
          widget: "paged.command",
          command: {
            command: OPEN_SOURCE,
            label: t(M.reviewDraft),
            payload: { tab: "layout", review: true },
            primary: true,
          },
          visible: { bind: BIND.draftConflict },
        },
      ],
    },
    {
      // The values behind {{doc.…}} / {{data.…}}. The Web source panel's
      // Variables section is where a frame's variables are edited; this list
      // points there rather than being a third editor of its own.
      title: t(M.documentValues),
      detail: t(M.entireDocument),
      rows: [
        {
          widget: "paged.label",
          props: {
            text: t(M.documentValuesNote),
          },
        },
        list(BIND.templateVars, BIND.templateVar),
        ...propertyRows(
          TEMPLATE_VAR,
          paths(TEMPLATE_VAR, "Document values"),
          {
            bind: BIND.templateVar,
          },
          { labels: { value: t(M.value) } },
        ),
      ],
    },
    {
      title: t(M.cssVariables),
      detail: t(M.thisFrame),
      rows: [
        list(BIND.cssVars, BIND.cssVar),
        ...propertyRows(CSS_VAR, paths(CSS_VAR, "CSS variables"), {
          bind: BIND.cssVar,
        }),
        // The frame's template inputs (sample data, variables) are edited
        // in Web source.
        {
          widget: "paged.command",
          command: {
            command: OPEN_SOURCE,
            label: t(M.localInputs),
            payload: { tab: "inputs" },
          },
        },
      ],
    },
  ],
});

/** Keep the two lists live: the document's template values, and the CSS
 *  variables of the selected web frame; and, with the source panel's
 *  drafts, whether the selected frame's draft disagrees on overflow. */
export function publishPropertyLists(
  host: BundleHost,
  drafts?: DraftStore,
): Disposable {
  const a = publishObjectList(host, {
    rows: BIND.templateVars,
    select: BIND.templateVar,
    selector: () => TEMPLATE_VAR,
    secondaryPath: "value",
  });
  const b = publishObjectList(host, {
    rows: BIND.cssVars,
    select: BIND.cssVar,
    selector: (sel) => (sel.length === 1 ? `${sel[0]} > ${CSS_VAR}` : null),
    secondaryPath: "value",
  });
  const c = drafts ? publishDraftConflict(host, drafts) : null;
  return { dispose: () => (a.dispose(), b.dispose(), c?.dispose()) };
}

/** Publish `BIND.draftConflict` for the selected frame: re-read when the
 *  selection, a draft or the frame changes, and when another document comes
 *  on screen with a selection of its own. */
function publishDraftConflict(
  host: BundleHost,
  drafts: DraftStore,
): Disposable {
  let disposed = false;
  let generation = 0;
  let lastIds: readonly ElementId[] | null = null;
  const read = async (): Promise<boolean> => {
    const ids = lastIds ?? host.selection.get();
    const target = ids.length === 1 ? asFrameTarget(ids[0]!) : null;
    const draft = target ? drafts.get(draftKeyFor(host, target)) : undefined;
    if (!draft) return false;
    const saved = await loadWebSource(host, ids[0]!).catch(() => null);
    return !!saved && saved.options.overflow !== draft.options.overflow;
  };
  const refresh = (ids?: readonly ElementId[]) => {
    if (ids) lastIds = ids;
    const mine = ++generation;
    void read().then((on) => {
      if (disposed || mine !== generation) return;
      host.bindings.publish(BIND.draftConflict, on);
    });
  };
  const subs: Disposable[] = [
    host.selection.onDidChange((ids) => refresh(ids)),
    host.objects.onDidChange(() => refresh()),
    host.document.onDidChange(() => refresh()),
    host.document.onDidOpen(() => refresh(host.selection.get())),
  ];
  const unsubscribe = drafts.subscribe(() => refresh());
  return {
    dispose() {
      disposed = true;
      for (const s of subs) s.dispose();
      unsubscribe();
    },
  };
}

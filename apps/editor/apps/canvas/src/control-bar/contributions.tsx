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

// The host's controls of the Direct Layout control bar (editor ADR 1254):
// today's bar (`cockpit/control-bar.tsx`, `cockpit/toolbars.tsx`) re-
// expressed as `ControlContribution`s and groups, scoped to the host's
// layout contexts. A field the two bars both show is the same component
// (X / Y / W / H, the page navigator, the style and font pickers, the
// Free Transform controls); a plain property field is the shell's bar
// field over the same door and draft as the inspector's.
//
//   paged.layout.empty      Start: New, Open, Open recent, Shortcuts (09.01)
//   paged.layout.opening    the load's stage and pages (09.02)
//   paged.layout.document   Pages: ‹ n / N ›, Go to, Page setup; View:
//                           Bleed, Preview (09.03)
//   paged.layout.object …   page items: each context's controls in a
//                           module of its own (./contexts/, CB-2a)
//   paged.layout.text …     text: each context's controls in a module
//                           of its own (./text/, CB-2b); the open "Edit
//                           style…" review's shared style preview (09.20)
//                           joins the paragraph style group here
//   paged.layout.loaded     Placing: the hint and Cancel
//
// The cockpit keeps today's one-row bar; Direct Layout mounts the shell's
// `ControlBar`, which draws these.

import {
  cancelPendingPlacement,
  loadingWords,
  useDocument,
  useEditorScope,
  useRegistries,
  type ControlContribution,
  type ControlGroupContribution,
  type ControlGroupRegistry,
  type ControlRegistry,
} from "@paged-media/shell";
import {
  BAR_CONTEXT,
  SharedStylePreview,
} from "@paged-media/shell/control-bar-ui";
import { defineMessages, t, useStrings } from "@paged-media/strings";
import { useState } from "react";

import {
  BleedChip,
  PageNavigator,
  PageSizeReadout,
  PreviewChip,
} from "../cockpit/control-bar";
import { PAGED_VIEW_GO_TO_PAGE } from "../commands/app/ids";
import { objectContextContributions } from "./contexts";
import { textContextContributions } from "./text";
import { TEXT_CONTEXTS } from "./text/kit";

const M = defineMessages("app.hostControls", {
  start: "Start",
  newDocument: "New document",
  open: "Open",
  openRecent: "Open recent",
  help: "Shortcuts",
  opening: "Opening",
  openingStage: "{name} · {stage}",
  page: "Page",
  pages: "Pages",
  goTo: "Go to",
  goToTitle: "Go to page (a page name or number)",
  pageSetup: "Page setup",
  view: "View",
  bleed: "Bleed",
  preview: "Preview",
  placing: "Placing",
  placingHint: "Click or drag to place",
  cancel: "Cancel",
  sharedStyle: "Shared style",
});

// ── custom renders ────────────────────────────────────────────────────

function GoToPage() {
  const strings = useStrings();
  const registries = useRegistries();
  const [text, setText] = useState("");
  return (
    <input
      type="text"
      data-control-field="go-to-page"
      aria-label={strings.t(M.goToTitle)}
      title={strings.t(M.goToTitle)}
      value={text}
      size={4}
      onChange={(e) => setText(e.target.value)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key !== "Enter" || text.trim() === "") return;
        void registries.commands
          .invoke(PAGED_VIEW_GO_TO_PAGE, { page: text.trim() })
          .catch(() => {});
        setText("");
      }}
      style={inputStyle}
    />
  );
}

/** The page size opens page setup (09.03). */
function PageSetup() {
  const registries = useRegistries();
  return (
    <PageSizeReadout
      onOpen={() =>
        void registries.commands
          .invoke("paged.panel.show.paged.document-setup")
          .catch(() => {})
      }
    />
  );
}

/** The file and the stage the load has really reached; a page count only
 *  once it is known (09.02). */
function OpeningStage() {
  const strings = useStrings();
  const { loading } = useDocument();
  if (!loading) return null;
  return (
    <span data-control-field="opening" style={readout}>
      {strings.t(M.openingStage, {
        name: loading.name,
        stage: loadingWords(strings, loading, "short"),
      })}
    </span>
  );
}

function PlacingHint() {
  const strings = useStrings();
  return (
    <span data-control-field="placing" style={readout}>
      {strings.t(M.placingHint)}
    </span>
  );
}

function CancelPlacing() {
  const strings = useStrings();
  const scope = useEditorScope();
  return (
    <button
      type="button"
      data-control-field="cancel-placing"
      onClick={() => cancelPendingPlacement(scope)}
      style={buttonStyle}
    >
      {strings.t(M.cancel)}
    </button>
  );
}

function groups(): ControlGroupContribution[] {
  const g = (
    id: string,
    label: string,
    contexts: readonly string[],
    order: number,
    rest: Partial<ControlGroupContribution> = {},
  ): ControlGroupContribution => ({
    id: `paged.layout.${id}`,
    label,
    contexts,
    order,
    ...rest,
  });
  return [
    g("start", t(M.start), [BAR_CONTEXT.empty], 10, { collapse: "never" }),
    g("opening", t(M.opening), [BAR_CONTEXT.opening], 10, {
      collapse: "never",
    }),
    g("pages", t(M.pages), [BAR_CONTEXT.document], 10, {
      priority: 90,
      collapse: "label",
      detail: { panel: "paged.document-setup" },
    }),
    g("view", t(M.view), [BAR_CONTEXT.document], 90, { priority: 40 }),
    g("placing", t(M.placing), [BAR_CONTEXT.loaded], 5, { collapse: "never" }),
  ];
}

function controls(): ControlContribution[] {
  const c = (
    id: string,
    group: string,
    label: string,
    contexts: readonly string[],
    rest: Omit<Partial<ControlContribution>, "id" | "group" | "label">,
  ): ControlContribution => ({
    id: `paged.layout.${id}`,
    group: `paged.layout.${group}`,
    label,
    contexts,
    type: "custom",
    ...rest,
  });
  return [
    // 09.01 — no document.
    c("new", "start", t(M.newDocument), [BAR_CONTEXT.empty], {
      type: "action",
      command: "paged.file.newDialog",
    }),
    c("open", "start", t(M.open), [BAR_CONTEXT.empty], {
      type: "action",
      command: "paged.file.openIdml",
    }),
    c("openRecent", "start", t(M.openRecent), [BAR_CONTEXT.empty], {
      type: "action",
      command: "paged.file.openRecent",
    }),
    c("help", "start", t(M.help), [BAR_CONTEXT.empty], {
      type: "action",
      command: "paged.help.topic.shortcuts",
    }),
    // 09.02 — loading.
    c("openingStage", "opening", t(M.opening), [BAR_CONTEXT.opening], {
      type: "readout",
      minWidth: 220,
      render: OpeningStage,
    }),
    // 09.03 — the document.
    c("pageNavigator", "pages", t(M.page), [BAR_CONTEXT.document], {
      minWidth: 120,
      render: PageNavigator,
    }),
    c("goToPage", "pages", t(M.goTo), [BAR_CONTEXT.document], {
      command: PAGED_VIEW_GO_TO_PAGE,
      minWidth: 56,
      aliases: ["page", "jump"],
      render: GoToPage,
    }),
    c("pageSize", "pages", t(M.pageSetup), [BAR_CONTEXT.document], {
      type: "action",
      command: "paged.panel.show.paged.document-setup",
      minWidth: 110,
      render: PageSetup,
    }),
    c("bleed", "view", t(M.bleed), [BAR_CONTEXT.document], {
      type: "toggle",
      minWidth: 72,
      render: BleedChip,
    }),
    c("preview", "view", t(M.preview), [BAR_CONTEXT.document], {
      type: "toggle",
      minWidth: 84,
      render: PreviewChip,
    }),
    // 09.15 — something held for placing.
    c("placingHint", "placing", t(M.placing), [BAR_CONTEXT.loaded], {
      type: "readout",
      minWidth: 160,
      render: PlacingHint,
    }),
    c("cancelPlacing", "placing", t(M.cancel), [BAR_CONTEXT.loaded], {
      type: "action",
      minWidth: 64,
      render: CancelPlacing,
    }),
  ];
}

/** The open "Edit style…" review's compact face (09.20): in the text
 *  context's paragraph style group, registered only while a review is
 *  open, so the bar allocates it only then. */
/** Offer the shared style preview in the text bar while a review is
 *  open (09.20); returns the undo. */
export function registerSharedStylePreview(
  controls: ControlRegistry,
): () => void {
  const reg = controls.register({
    id: "paged.layout.sharedStylePreview",
    group: "paged.layout.paragraphStyle",
    label: t(M.sharedStyle),
    contexts: TEXT_CONTEXTS,
    type: "custom",
    minWidth: 360,
    aliases: ["style", "review"],
    render: SharedStylePreview,
  });
  return () => reg.dispose();
}

/** Register the host's controls; returns the undo. */
export function registerHostControls(registries: {
  controls: ControlRegistry;
  controlGroups: ControlGroupRegistry;
}): () => void {
  const objects = objectContextContributions();
  const text = textContextContributions();
  const disposables = [
    ...groups().map((g) => registries.controlGroups.register(g)),
    ...controls().map((c) => registries.controls.register(c)),
    ...[objects, text].flatMap((part) => [
      ...part.groups.map((g) => registries.controlGroups.register(g)),
      ...part.controls.map((c) => registries.controls.register(c)),
    ]),
  ];
  return () => {
    for (const d of disposables) d.dispose();
  };
}

const readout: React.CSSProperties = {
  fontSize: 12,
  color: "var(--pg-fg)",
  whiteSpace: "nowrap",
  fontVariantNumeric: "tabular-nums",
};

const inputStyle: React.CSSProperties = {
  height: 26,
  width: 56,
  padding: "0 6px",
  border: "1px solid var(--chrome-divider)",
  borderRadius: "var(--radius-sm)",
  background: "var(--pg-muted)",
  color: "var(--pg-fg)",
  fontSize: 12,
};

const buttonStyle: React.CSSProperties = {
  height: 26,
  padding: "0 8px",
  border: "1px solid var(--chrome-divider)",
  borderRadius: "var(--radius-sm)",
  background: "transparent",
  color: "var(--pg-fg)",
  fontSize: 12,
  cursor: "pointer",
};

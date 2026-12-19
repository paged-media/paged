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

// The web frame's control bar (Direct Layout 09.69; web ADR 417): while a
// web frame's edit context is active, the host's bar draws the draft's
// standing (an unsaved draft in the Web source panel, or the saved source),
// Save to document (the panel's own save, asked for), a warning when the
// previewed source uses a font the document does not have, and Back to
// frame, which leaves without saving: the publication keeps its saved
// rendering and the draft stays for the next time the frame is opened.

import type {
  BundleHost,
  ControlContribution,
  ControlGroupContribution,
  ControlProps,
  Disposable,
} from "@paged-media/plugin-api";
import { defineMessages, t, useStrings } from "@paged-media/strings";
import { useSyncExternalStore, type CSSProperties } from "react";

import { WEB_FRAME_TYPE } from "../edit-context";
import type { FrameBarModel } from "./frame-bar-model";

const NS = "media.paged.web.bar";

const M = defineMessages("web.frameBar", {
  draft: "Draft",
  saved: "Saved",
  unsaved: "Unsaved draft",
  unknown: "Reading the saved source",
  savedTitle: "The frame shows its saved source; the panel holds no other",
  unsavedTitle:
    "The Web source panel holds edits the document does not have yet; the publication shows the saved source",
  save: "Save to document",
  saveTitle:
    "Save the draft to the document, as the Web source panel's button does",
  nothingToSave: "Nothing to save: the document has these edits",
  fonts: "Fonts",
  fontsMissing: "{count, plural, one {# font missing} other {# fonts missing}}",
  fontsMissingTitle:
    "Not in the document, so the preview draws them in a substitute: {list}",
  fontsAll: "Fonts in document",
  frame: "Frame",
  back: "Back to frame",
  draftKept: "Draft kept",
  backTitle: "Back to the frame on the page",
  backTitleDraft:
    "Back to the frame without saving: the publication keeps its saved rendering, and the draft is there again when you open the frame",
});

/** The groups and controls of the web frame's bar, for `contribute`. */
export function frameBar(
  host: BundleHost,
  model: FrameBarModel,
): { groups: ControlGroupContribution[]; controls: ControlContribution[] } {
  const contexts = [WEB_FRAME_TYPE];
  const useFrame = () =>
    useSyncExternalStore(model.subscribe, model.get, model.get);

  function DraftState(_props: ControlProps) {
    const strings = useStrings();
    const { state } = useFrame();
    const text =
      state === "draft"
        ? strings.t(M.unsaved)
        : state === "saved"
          ? strings.t(M.saved)
          : strings.t(M.unknown);
    return (
      <span
        style={state === "draft" ? { ...readout, ...unsaved } : readout}
        data-web-bar-state={state}
        title={
          state === "draft"
            ? strings.t(M.unsavedTitle)
            : state === "saved"
              ? strings.t(M.savedTitle)
              : undefined
        }
      >
        {text}
      </span>
    );
  }

  function SaveDraft(_props: ControlProps) {
    const strings = useStrings();
    const { state } = useFrame();
    const can = state === "draft";
    return (
      <button
        type="button"
        data-web-bar-save
        disabled={!can}
        title={can ? strings.t(M.saveTitle) : strings.t(M.nothingToSave)}
        onClick={() => void model.save()}
        style={button}
      >
        {strings.t(M.save)}
      </button>
    );
  }

  function MissingFonts(_props: ControlProps) {
    const strings = useStrings();
    const { missingFonts, frame } = useFrame();
    if (frame === null || missingFonts.length === 0)
      return (
        <span style={quiet} data-web-bar-fonts="ok">
          {strings.t(M.fontsAll)}
        </span>
      );
    return (
      <span
        role="status"
        style={{ ...readout, ...warning }}
        data-web-bar-fonts="missing"
        data-web-bar-missing={missingFonts.join(", ")}
        title={strings.t(M.fontsMissingTitle, {
          list: missingFonts.join(", "),
        })}
      >
        ⚠ {strings.t(M.fontsMissing, { count: missingFonts.length })}
      </span>
    );
  }

  function BackToFrame(_props: ControlProps) {
    const strings = useStrings();
    const { state } = useFrame();
    const keeps = state === "draft";
    const canLeave = host.supports("shell.exitEditContext@1");
    return (
      <span style={row}>
        <button
          type="button"
          data-web-bar-back
          disabled={!canLeave}
          title={keeps ? strings.t(M.backTitleDraft) : strings.t(M.backTitle)}
          onClick={() => void host.shell.exitEditContext({ commit: true })}
          style={button}
        >
          {strings.t(M.back)}
        </button>
        {keeps ? (
          <span style={quiet} data-web-bar-draft-kept>
            {strings.t(M.draftKept)}
          </span>
        ) : null}
      </span>
    );
  }

  const custom = (
    group: string,
    id: string,
    label: string,
    render: ControlContribution["render"],
    rest: Partial<ControlContribution> = {},
  ): ControlContribution => ({
    id: `${NS}.${group}.${id}`,
    label,
    contexts,
    group: `${NS}.${group}`,
    type: "custom",
    render,
    ...rest,
  });

  return {
    groups: [
      {
        id: `${NS}.draft`,
        label: t(M.draft),
        contexts,
        order: 10,
        priority: 90,
        collapse: "never",
        detail: { panel: "media.paged.web.panel.source" },
      },
      {
        id: `${NS}.fonts`,
        label: t(M.fonts),
        contexts,
        order: 20,
        priority: 60,
      },
      {
        id: `${NS}.frame`,
        label: t(M.frame),
        contexts,
        order: 90,
        priority: 95,
        collapse: "never",
      },
    ],
    controls: [
      custom("draft", "state", t(M.draft), DraftState, {
        minWidth: 96,
        priority: 90,
      }),
      custom("draft", "save", t(M.save), SaveDraft, {
        minWidth: 120,
        priority: 85,
      }),
      custom("fonts", "missing", t(M.fonts), MissingFonts, { minWidth: 112 }),
      custom("frame", "back", t(M.back), BackToFrame, {
        minWidth: 112,
        priority: 95,
      }),
    ],
  };
}

/** Register the bar; nothing on a host that draws no controls. Call after
 *  the web frame's edit context is registered (the controls are its). */
export function contributeFrameBar(
  host: BundleHost,
  model: FrameBarModel,
): Disposable {
  if (!host.supports("contribute.control@1")) return model;
  const bar = frameBar(host, model);
  const handles: Disposable[] = [
    ...bar.groups.map((g) => host.contribute.controlGroup(g)),
    ...bar.controls.map((c) => host.contribute.control(c)),
  ];
  return {
    dispose() {
      for (const h of handles.splice(0).reverse()) h.dispose();
      model.dispose();
    },
  };
}

const row: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: 6,
};

const readout: CSSProperties = {
  fontSize: 14,
  whiteSpace: "nowrap",
  color: "var(--pg-text-primary)",
};

const unsaved: CSSProperties = { fontWeight: 600 };

const warning: CSSProperties = { color: "var(--pg-warning-fg)" };

const quiet: CSSProperties = {
  fontSize: 13,
  whiteSpace: "nowrap",
  color: "var(--pg-text-secondary)",
};

const button: CSSProperties = {
  height: "var(--bar-control-h, 32px)",
  padding: "0 10px",
  border: "1px solid var(--pg-field-outline)",
  borderRadius: "var(--density-field-radius, 4px)",
  background: "var(--pg-field)",
  color: "var(--pg-text-primary)",
  fontSize: 14,
  cursor: "pointer",
  whiteSpace: "nowrap",
};

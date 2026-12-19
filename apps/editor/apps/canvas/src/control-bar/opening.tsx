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

// A publication opening, on the bar (study 09.02): the file, the stage the
// load has really reached, its pages ready of all, that the first spread is
// on the canvas already (Preview) while the rest is composed, the faces the
// document lacks so far (Details: "2 font alerts", which opens Fonts), and Cancel
// while the composition runs. Cancel stops the engine's composition and
// closes the document (`cancelDocumentLoad`): the editor forgets it, its
// alerts with it, and a step of it that arrives late lands nowhere; the
// file can be opened again from the start.

import {
  cancelDocumentLoad,
  loadingWords,
  useDocument,
  useEditorScope,
  useRegistries,
} from "@paged-media/shell";
import { BAR_CONTEXT } from "@paged-media/shell/control-bar-ui";
import { defineMessages, t, useStrings } from "@paged-media/strings";
import { useState } from "react";

import { barContribution, type BarContribution } from "./contexts/types";

const M = defineMessages("app.openingBar", {
  opening: "Opening",
  file: "File",
  stage: "Stage",
  pages: "Pages",
  pagesOf: "{done} of {count}",
  preview: "Preview",
  firstSpread: "First spread",
  firstSpreadTitle: "The first spread is shown while the rest is composed",
  details: "Details",
  fontAlerts: "{count, plural, one {# font alert} other {# font alerts}}",
  fontAlertsTitle:
    "Faces the document asks for that it lacks; their text is set in a stand-in (Fonts)",
  cancel: "Cancel",
  cancelTitle: "Stop opening {name}: the document closes, nothing is kept",
  cancelLater: "Opening can be cancelled while the pages are composed",
});

const OPENING = [BAR_CONTEXT.opening] as const;

function FileName() {
  const { loading } = useDocument();
  if (!loading) return null;
  return (
    <span data-control-field="opening-file" title={loading.name} style={name}>
      {loading.name}
    </span>
  );
}

function Stage() {
  const strings = useStrings();
  const { loading } = useDocument();
  if (!loading) return null;
  return (
    <span
      data-control-field="opening"
      data-opening-stage={loading.stage ?? "recognized"}
      style={readout}
    >
      {loadingWords(strings, loading, "short")}
    </span>
  );
}

function Pages() {
  const strings = useStrings();
  const { loading } = useDocument();
  if (!loading || loading.pageCount === undefined) return null;
  return (
    <span data-control-field="opening-pages" style={readout}>
      {strings.t(M.pagesOf, {
        done: loading.pagesReady ?? 0,
        count: loading.pageCount,
      })}
    </span>
  );
}

/** The first page is composed first (engine ADR 1314), so it is there to
 *  look at long before the publication is whole. */
function Preview() {
  const strings = useStrings();
  const { loading, handle } = useDocument();
  const first = handle?.pageIds[0];
  if (
    !loading?.provisional ||
    first === undefined ||
    !loading.composedPageIds?.includes(first)
  )
    return null;
  return (
    <span
      data-control-field="opening-preview"
      title={strings.t(M.firstSpreadTitle)}
      style={readout}
    >
      {strings.t(M.firstSpread)}
    </span>
  );
}

function FontAlerts() {
  const strings = useStrings();
  const registries = useRegistries();
  const { loading } = useDocument();
  const count = loading?.fontAlerts ?? 0;
  if (count === 0) return null;
  return (
    <button
      type="button"
      data-control-field="opening-font-alerts"
      data-font-alerts={count}
      title={strings.t(M.fontAlertsTitle)}
      onClick={() =>
        void registries.commands
          .invoke("paged.panel.show.paged.fonts")
          .catch(() => {})
      }
      style={{ ...button, color: "var(--pg-warn, #b45309)" }}
    >
      {strings.t(M.fontAlerts, { count })}
    </button>
  );
}

function CancelOpen() {
  const strings = useStrings();
  const scope = useEditorScope();
  const { loading } = useDocument();
  const [busy, setBusy] = useState(false);
  const can = loading?.cancellable === true && !busy;
  return (
    <button
      type="button"
      data-control-field="cancel-open"
      disabled={!can}
      title={
        loading?.cancellable
          ? strings.t(M.cancelTitle, { name: loading.name })
          : strings.t(M.cancelLater)
      }
      onClick={() => {
        setBusy(true);
        void cancelDocumentLoad(scope).finally(() => setBusy(false));
      }}
      style={button}
    >
      {strings.t(M.cancel)}
    </button>
  );
}

export function openingContribution(): BarContribution {
  const { g, c } = barContribution();
  return {
    groups: [g("opening", t(M.opening), OPENING, 10, { collapse: "never" })],
    controls: [
      c("openingFile", "opening", t(M.file), OPENING, {
        type: "readout",
        minWidth: 120,
        render: FileName,
      }),
      c("openingStage", "opening", t(M.stage), OPENING, {
        type: "readout",
        minWidth: 120,
        render: Stage,
      }),
      c("openingPages", "opening", t(M.pages), OPENING, {
        type: "readout",
        minWidth: 64,
        render: Pages,
      }),
      c("openingPreview", "opening", t(M.preview), OPENING, {
        type: "readout",
        minWidth: 80,
        render: Preview,
      }),
      c("openingFontAlerts", "opening", t(M.details), OPENING, {
        type: "action",
        minWidth: 96,
        aliases: ["fonts", "missing"],
        render: FontAlerts,
      }),
      c("cancelOpen", "opening", t(M.cancel), OPENING, {
        type: "action",
        minWidth: 64,
        render: CancelOpen,
      }),
    ],
  };
}

const readout: React.CSSProperties = {
  fontSize: 12,
  color: "var(--pg-fg)",
  whiteSpace: "nowrap",
  fontVariantNumeric: "tabular-nums",
};

const name: React.CSSProperties = {
  ...readout,
  fontWeight: 600,
  maxWidth: 220,
  overflow: "hidden",
  textOverflow: "ellipsis",
};

const button: React.CSSProperties = {
  height: 26,
  padding: "0 8px",
  border: "1px solid var(--chrome-divider)",
  borderRadius: "var(--radius-sm)",
  background: "transparent",
  color: "var(--pg-fg)",
  fontSize: 12,
  whiteSpace: "nowrap",
  cursor: "pointer",
};

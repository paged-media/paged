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

// Cockpit — renders a registered panel contribution into a fixed
// slot: resolve the id at render time, pass `{ paged, api }`. Plugin
// and bundle panels registered later resolve the same way — the
// registry stays the single source of truth.

import { FieldScope } from "@paged-media/panel-kit";
import { useStrings } from "@paged-media/strings";
import { COCKPIT } from "./messages";
import { PanelErrorBoundary } from "../chrome/ContainedError";
import { PanelBindingScope } from "../catalog/panel-binding-surface";
import { PerDocument } from "../state/documents/per-document";
import { mayTakeFocus } from "../state/editor-root";
import { useEditorScope } from "../state/editor-scope";
import { usePaged } from "../state/paged-editor";
import { useRegistries } from "../state/registries-context";
import { useRegistryView } from "../state/live";

export function PanelHost({ id }: { id: string }) {
  const strings = useStrings();
  const paged = usePaged();
  const scope = useEditorScope();
  // A view (state/live.ts, ADR 229): the panel a mode slot names may
  // register after this host first rendered.
  const registries = useRegistries();
  const panels = useRegistryView(registries.panels);
  const features = useRegistryView(registries.features);
  // A panel the editor does not offer (a feature) renders nothing where a
  // slot or a tab names it.
  if (!features.allows("panel", id)) return null;
  const contribution = panels.get(id);
  if (!contribution) {
    return (
      <div className="pg-ui-xs" style={{ padding: 12 }}>
        {/* E7 — this reaches a USER, in the 262px left column, whenever
            a mode slot or a persisted tab names a panel that is not
            there — which happens when a plugin bundle fails to load.
            "Panel media.paged.data.panel.workspace not registered" is a
            developer's sentence in a designer's workspace. The id stays,
            in a title, because a bug report needs it. */}
        <span title={id}>{strings.t(COCKPIT.panelUnavailable)}</span>
      </div>
    );
  }
  const Component = contribution.component;
  // ADR 023 follow-up — name the panel a subtree belongs to, so the
  // binding-seam hooks can report WHAT this panel asks the seam about.
  // That report is what lets the shell decide whether entering an edit
  // context would displace a panel the context SERVES (see
  // catalog/panel-binding-surface.tsx). Scoping here rather than in the
  // dock covers every mount point at once — dock tab, the Properties
  // panel's embedded plugin surface, a test harness.
  //
  // The `data-panel-host` wrapper (`display: contents`, so layout is
  // untouched) scopes the theme's baseline for native controls
  // (globals.css): plugin panels draw raw inputs, selects and buttons, and
  // without it those rendered as light OS widgets on the dark theme, with
  // disabled buttons indistinguishable from live ones.
  // Host-stamped provenance (the SDK adapter sets it from the bundle's
  // manifest); the editor's own panels leave it unset.
  const source = contribution.source;
  return (
    <div
      data-panel-host={id}
      data-panel-source={source || "host"}
      style={{ display: "contents" }}
    >
      <PanelBindingScope panelId={id}>
        {/* A panel that throws is contained here: the slot says so and
            offers to render it again; the other panels, the canvas and
            Save keep working. Keyed by the panel, so the next panel in
            this slot does not inherit the failure. */}
        <PanelErrorBoundary key={id} id={id} name={contribution.title || id}>
          {/* DL-11.03: a field whose label another open panel repeats
              is named with this panel's title too. */}
          <FieldScope name={contribution.title || id}>
            {contribution.devOnly ? <DeveloperLabel /> : null}
            {/* A panel's own state is of the document it was drawn for. */}
            <PerDocument>
              <Component
                paged={paged}
                api={{ id, mayTakeFocus: () => mayTakeFocus(scope) }}
              />
            </PerDocument>
          </FieldScope>
        </PanelErrorBoundary>
      </PanelBindingScope>
    </div>
  );
}

/** The brief's §23: a developer surface says so wherever it is shown (a
 *  development build or `?debug=panels`; production never registers it). */
function DeveloperLabel() {
  const strings = useStrings();
  return (
    <div
      data-developer-surface
      role="note"
      title={strings.t(COCKPIT.developerSurfaceNote)}
      className="pg-ui-xs"
      style={{
        padding: "2px 8px",
        color: "var(--pg-warning-fg)",
        background: "var(--pg-warning-bed)",
        borderBottom: "1px solid var(--chrome-border)",
        fontWeight: 600,
      }}
    >
      {strings.t(COCKPIT.developerSurface)}
    </div>
  );
}

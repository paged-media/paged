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

import { useLayoutEffect, useRef, type RefObject } from "react";
import { useObjectModel } from "../../catalog/object-model";
import { useCockpitActions } from "../../cockpit/cockpit-state-context";
import { runDemoScriptWithHandle } from "../../demo/runner";
import { useCanvasClient } from "../../state/canvas-client-context";
import { useContentSelection } from "../../state/content-selection-context";
import {
  debugHandlesEnabled,
  debugHandlesOf,
  setDebugHandle,
} from "../../state/debug-handles";
import { useDocument } from "../../state/document-context";
import { useEditorScope } from "../../state/editor-scope";
import { useInstrumentation } from "../../state/instrumentation-context";
import { useRegistries } from "../../state/registries-context";
import { useSelection } from "../../state/selection-context";
import { useTheme } from "../../state/theme-context";
import { useWorkflowMode } from "../../state/workflow-mode-context";
import type { DebugContextSnapshot } from "../debug";

/** Dev hook. Playwright + ad-hoc browser scripts read `window.__canvas`,
 *  which the page entry publishes from this editor's debug handles
 *  (state/debug-handles.ts; never the shell itself, plan task E1).
 *  Refreshed after every commit so it always reflects current state.
 *  Dev and demo builds only: the `demo` playground build (vite build
 *  --mode demo) is a production bundle that DELIBERATELY retains the
 *  automation handle so a script can drive the editor live.
 *
 *  Journey-oracle introspection (dev only): the cockpit tab state + the
 *  edit-context stack live BELOW the shell chrome (CockpitStateProvider
 *  wraps the body), so they're unobservable from here. A child
 *  `<DebugContextProbe>` rendered inside that provider writes them into
 *  the returned ref; `__canvas.debugContext()` reads it. */
export function useCanvasDebugHandle(): RefObject<DebugContextSnapshot> {
  const scope = useEditorScope();
  const cockpitActions = useCockpitActions();
  const client = useCanvasClient();
  const objectModel = useObjectModel();
  const { handle, snapshotsReady } = useDocument();
  const {
    elementSelection,
    setElementSelection,
    elementGeometry,
    setElementGeometry,
    activeTool,
    setActiveTool,
    activeGroup,
    setActiveGroup,
  } = useSelection();
  const { theme, setTheme } = useTheme();
  const { mode: workflowMode, setMode: setWorkflowMode } = useWorkflowMode();
  const debugContextRef = useRef<DebugContextSnapshot>({
    panels: { open: [], active: null },
    editContext: null,
    inspectorContext: null,
    tools: { base: null, effective: null, registered: [] },
    commands: [],
    keybindings: [],
  });
  const { contentSelection, setContentSelection } = useContentSelection();
  const { gpuActive } = useInstrumentation();
  const registries = useRegistries();

  // After every commit (a layout effect, so before any input or script
  // can read it): assigning it during render, as before, keeps the React
  // Compiler from compiling this component (ADR 229).
  useLayoutEffect(() => {
    if (debugHandlesEnabled()) {
      setDebugHandle(scope, "canvas", {
        client,
        handle,
        // A provisional document (engine ADR 1314) is ready once its
        // composition is final: a script or a test reads every page.
        ready: handle != null && handle.provisional !== true,
        snapshotsReady,
        elementSelection,
        // SDK Phase 3 — tests need to drive the SelectionContext
        // explicitly so binding-hook-backed panels (Character, Stroke,
        // Object/Transform, …) render resolved values. The worker-
        // side `client.setElementSelection` updates the worker; this
        // setter updates the main-thread React mirror panels read
        // from. Production code uses `useSelection().setElementSelection`
        // (or the click → selection chain); this is purely a test
        // affordance.
        setElementSelection,
        elementGeometry,
        // Tests that drive selection programmatically (no viewport click)
        // must also populate the geometry mirror the canvas-panel click
        // path fetches — overlays keyed on it (threading ports, selection
        // chrome) read `useSelection().elementGeometry`, not the worker
        // directly. Exposed so the harness can mirror a real selection.
        setElementGeometry,
        // SDK Phase 3 — text-side selection mirror, also needed by
        // tests that drive content-scope binding hooks (Character
        // panel etc.).
        contentSelection,
        setContentSelection,
        activeTool,
        setActiveTool,
        // Track L — exposed for tests that drive the panel's double-
        // click descent / Escape exit state machine. The selection
        // context owns the source of truth; this just lets Playwright
        // observe and drive it.
        activeGroup,
        setActiveGroup,
        registries,
        // Design system — Playwright drives/asserts the theme.
        theme,
        setTheme,
        // Cockpit — Playwright drives/asserts the workflow mode.
        mode: workflowMode,
        setMode: setWorkflowMode,
        // Renderer backend — tests assert the WebGPU path actually engaged
        // (true), fell back to CPU (false), or hasn't attached yet (null).
        // Set from the worker's `attachReady.gpuActive` (a real `initGpu`).
        gpuActive,
        // Cockpit — open any REGISTERED panel as a right-dock tab
        // (the panel-rail / Window-menu path, exposed for tests).
        openPanel: (id: string) => cockpitActions.openPanel?.(id),
        // Journey-oracle introspection — the dimensions DOM/`__canvas`
        // can't otherwise give: which panels are open/active and the
        // edit-context stack. Populated by `<DebugContextProbe>` (mounted
        // inside CockpitStateProvider); reads the ref so it stays valid
        // across this object's per-render republish.
        debugContext: () => debugContextRef.current,
        // ADR 323 — the shared object registry: `editor.get/set/query/
        // batch/schema` (demo automation) and specs read it here.
        objects: objectModel?.objects ?? null,
      });
      // Demo/automation entry: run a demo script (paged.* + editor.* + demo.*)
      // against the live handle. Trusted first-party scripts only (see runner).
      // Exposed wherever the handle is — dev today; the `demo` playground build
      // (Phase 2) un-gates the same block in a production bundle.
      const live = () =>
        debugHandlesOf(scope).canvas as Parameters<
          typeof runDemoScriptWithHandle
        >[1];
      setDebugHandle(scope, "demo", {
        run: (source: string) => runDemoScriptWithHandle(source, live(), live),
      });
    }
  });

  return debugContextRef;
}

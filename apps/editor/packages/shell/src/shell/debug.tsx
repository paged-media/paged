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

// The shell's diagnostics: the error boundary around the whole shell, and
// the dev-only probe behind `__canvas.debugContext()`.

import React, { useLayoutEffect } from "react";
import { errorIdent, identOf, journal } from "@paged-media/client";
import { useOptionalCockpitState } from "../cockpit/cockpit-state-context";
import { setDebugHandle } from "../state/debug-handles";
import { useOptionalEditContextStack } from "../state/edit-context-stack";
import type { EditorScope } from "../state/editor-scope";
import { useRegistries } from "../state/registries-context";
import { useOptionalTool } from "../state/tool-context";

/** Snapshot of the context dimensions only observable from inside the
 *  cockpit + edit-context providers. See `__canvas.debugContext`. */
export interface DebugContextSnapshot {
  panels: { open: string[]; active: string | null };
  editContext: { type: string; scopeRoot: unknown; label: string } | null;
  inspectorContext: string | null;
  /** The tool the rail is acting as, plus every registered tool id.
   *  `effective` folds spring-loaded overrides over the deliberate base
   *  tool, which is the value the canvas actually dispatches on — a spec
   *  asserting `base` would miss exactly the class of defect that put
   *  AC-K1-2/3 red (a bare Meta keydown flipping the effective tool). */
  tools: {
    base: string | null;
    effective: string | null;
    registered: string[];
  };
  /** Registered command ids. The palette is the only place most of these
   *  are visible to a user, so this is the only way a spec can assert a
   *  command EXISTS separately from asserting the palette renders it. */
  commands: string[];
  /** Every `key -> command` the KeybindingRegistry holds.
   *  `KeybindingRegistry.list()` was written "for diagnostics + the future
   *  'Show keybindings' panel" and had ZERO call sites; this is the first.
   *  It is also what a Help > Keyboard shortcuts panel needs, so exposing
   *  it here means the panel and the tests read the same source rather
   *  than two hand-kept lists that drift. */
  keybindings: { key: string; command: string }[];
}

/** The snapshot, its registry lists read when asked, not copied: bundles
 *  and chrome register tools, commands and keys after the shell mounts,
 *  and nothing re-renders the probe when they do, so a copy went stale
 *  (537 of 1346 commands once the plug-ins had loaded). Built out here:
 *  the compiler does not lower an object's get functions. */
function liveSnapshot(
  state: Pick<
    DebugContextSnapshot,
    "panels" | "editContext" | "inspectorContext"
  >,
  tool: { base: string | null; effective: string | null },
  registries: ReturnType<typeof useRegistries>,
): DebugContextSnapshot {
  return {
    ...state,
    tools: {
      ...tool,
      get registered() {
        return registries.tools.list().map((t) => t.id);
      },
    },
    get commands() {
      return registries.commands.list().map((c) => c.id);
    },
    get keybindings() {
      return registries.keybindings
        .list()
        .map((k) => ({ key: k.key, command: k.command }));
    },
  };
}

/** Dev-only renderless probe: reads the cockpit tab state + edit-context
 *  stack (both providers are in scope here, unlike at the `__canvas`
 *  publish site) and mirrors them into `targetRef` for the journey-test
 *  oracle, after each commit (a ref written during render keeps the
 *  component uncompiled, ADR 229). */
export function DebugContextProbe({
  targetRef,
}: {
  targetRef: React.MutableRefObject<DebugContextSnapshot>;
}) {
  const cockpit = useOptionalCockpitState();
  const editStack = useOptionalEditContextStack();
  const registries = useRegistries();
  const tool = useOptionalTool();
  useLayoutEffect(() => {
    targetRef.current = liveSnapshot(
      {
        panels: {
          open: cockpit?.rightTabs ?? [],
          active: cockpit?.activeTab ?? null,
        },
        editContext: editStack?.active
          ? {
              type: editStack.active.type,
              scopeRoot: editStack.active.scopeRoot,
              label: editStack.active.label,
            }
          : null,
        inspectorContext: cockpit?.inspectorContext ?? null,
      },
      {
        base: tool?.toolState.base ?? null,
        effective: tool?.effectiveTool ?? null,
      },
      registries,
    );
  });
  return null;
}

/**
 * Minimal error boundary so a crash in the shell chrome leaves a
 * visible diagnostic instead of unmounting the whole shell.
 */
export class DebugErrorBoundary extends React.Component<
  React.PropsWithChildren<{ label: string; scope: EditorScope }>,
  { error: Error | null }
> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidCatch(error: Error) {
    // eslint-disable-next-line no-console
    console.error(`[${this.props.label}] caught:`, error);
    setDebugHandle(
      this.props.scope,
      "crash",
      `[${this.props.label}] ${error.message}\n${error.stack ?? ""}`,
    );
    // ADR 025 — record the crash. The console line and `__pagedCrash` are for
    // a developer watching live; this is for the person who hits it once and
    // exports a bundle. Neither the message nor the stack crosses: both
    // routinely carry disk paths and document content, so only the error KIND
    // and the boundary label do (stacks reach the export only through its
    // opt-in, default-OFF `crash` section).
    journal.record({
      code: "shell.panel.crash",
      severity: "error",
      data: {
        label: identOf(this.props.label) ?? "unknown",
        error: errorIdent(error),
      },
    });
  }
  render() {
    if (this.state.error) {
      return (
        <pre
          style={{
            padding: 16,
            color: "var(--status-error)",
            fontFamily: "var(--font-mono)",
          }}
        >
          [{this.props.label}] {this.state.error.message}
          {"\n"}
          {this.state.error.stack}
        </pre>
      );
    }
    return this.props.children;
  }
}

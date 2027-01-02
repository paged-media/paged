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

// THE COMMAND INVENTORY: what the editor registers, read at run time, must
// be what the surface gate reads statically.
//
// The host commands come from two sources, both read here:
//
//   · the command TABLES the app registers (`buildAppCommands`,
//     `buildObjectCommands`, …), built with no-op handlers — their ids are
//     exactly what the registry receives;
//   · the INLINE registrations (`registries.commands.register({ id: … })`
//     inside a component or provider). Every `.commands.register(` call
//     site in the editor's sources is counted per file against SITES, so a
//     new site fails until it is listed — and its ids with it.
//
// Their union must equal the host commands the surface gate enumerates
// from the source (apps/editor/scripts/surface/enumerate.mjs), so the
// static reader cannot silently read less than the registry receives, and
// a command added without a test fails the gate (whose acknowledged lists
// hold the gaps, with their reasons). The derived families count as one id
// each (`paged.panel.show.*`, …), as the gate counts them.

import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { extname, join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { describe, expect, test } from "bun:test";

import { buildAppCommands } from "../../../src/commands/app";
import { buildTransformCommands } from "../../../src/commands/transform-commands";
import { buildTransformEachDialogCommands } from "../../../src/panels/geometry/transform-each-dialog";
import { buildCreateGuidesCommands } from "../../../src/panels/pages/create-guides-dialog";
import { buildPackageCommands } from "../../../src/app/package/package-command";
import { buildPublicationSetupCommands } from "../../../src/app/publication-setup/publication-setup-command";
import { buildPrintCommands } from "../../../src/app/print-pdf";
import { saveCopyCommands } from "../../../src/app/save-doors";
import { buildCoreCommandEntries } from "../../../src/commands/core-command-entries";
import { buildInsertCommands } from "../../../src/commands/insert";
import { buildObjectCommands } from "../../../src/commands/object";
import { buildStrokeDashCommands } from "../../../src/commands/stroke-dash-commands";
import { buildAppearanceCommands } from "../../../src/commands/appearance-commands";
import { buildStarCommands } from "../../../src/commands/star-commands";
import { buildBarcodeCommands } from "../../../src/commands/barcode-commands";
import { buildReflectCommands } from "../../../src/commands/reflect-commands";
import { buildA11yCommands } from "../../../src/commands/a11y-commands";
import { buildCornerCommands } from "../../../src/commands/corner-commands";
import { buildTextFormatCommands } from "../../../src/commands/text-format-commands";
import { buildReferenceCommands } from "../../../src/commands/reference-commands";
import { buildPathfinderCommands } from "../../../src/commands/pathfinder-commands";
import { buildClipboardCommands } from "../../../src/commands/clipboard-commands";
import { buildSvgCommands } from "../../../src/commands/svg-commands";
import { buildAssetExportCommands } from "../../../src/asset-export/commands";
import { buildArtboardCommands } from "../../../src/commands/artboards";
import { buildVerbCommands } from "../../../src/commands/verb-commands";
import { buildTargetCommands } from "../../../src/commands/target-commands";
import {
  CANVAS_CONTEXT_MENU_COMMAND,
  SELECT_ABOVE_COMMAND,
  SELECT_BELOW_COMMAND,
} from "../../../src/commands/canvas-context-menu";
import { ADD_CONSTRAINT_COMMAND } from "../../../src/constraints/add-constraint";
import { GLOBAL_LIGHT_COMMANDS } from "../../../src/panels/appearance/global-light-dialog";
import { INSERT_TABLE_DIALOG_COMMANDS } from "../../../src/commands/insert/table-dialog";
import { buildEffectMenuCommands } from "../../../src/commands/effect-menu";
import { buildViewCommands } from "../../../src/commands/view-commands";
import { OPEN_AS_TEMPLATE_COMMANDS } from "../../../src/panels/data/template/open-as-template-dialog";
import { buildBatchCommands } from "../../../src/panels/automation/batch-dialog";
import { SELECT_ALL_COMMAND } from "../../../src/commands/select-all";
import { FIND_COMMANDS } from "../../../src/find/find-commands";
import { hostCommands } from "../../../src/app/instance";
import {
  AI_ASK_COMMAND,
  createEditorScope,
  setApplication,
} from "@paged-media/shell";

const EDITOR = fileURLToPath(new URL("../../../../../", import.meta.url));
const at = (...p: string[]) => join(EDITOR, ...p);

const walk = (
  dir: string,
  skip: (name: string) => boolean,
  out: string[] = [],
) => {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === "dist" || skip(name)) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, skip, out);
    else if ([".ts", ".tsx"].includes(extname(p))) out.push(p);
  }
  return out;
};

const SOURCES = [
  ...walk(at("packages"), (n) => n === "test"),
  ...walk(at("apps/canvas/src"), () => false),
];

/** An editor that is one program: Save as… is registered there. */
function anApplication() {
  const scope = createEditorScope();
  setApplication(scope, { id: "test" });
  return scope;
}

const noop = new Proxy({}, { get: () => () => {} }) as never;

/** Every `.commands.register(` call site, per file. A new site fails
 *  here: list it, and the ids it registers below. */
const SITES: Record<string, number> = {
  // PagedShell's registrations (shell/registration/).
  "packages/shell/src/shell/registration/useChromeToggles.ts": 5,
  "packages/shell/src/shell/registration/useDerivedContributions.ts": 1,
  "packages/shell/src/shell/registration/useFileCommands.ts": 7,
  "packages/shell/src/shell/registration/usePaletteCommand.ts": 2,
  "packages/shell/src/state/commands/registry-derived.ts": 3,
  "packages/shell/src/chrome/FillStrokeCluster.tsx": 3,
  // Record, stop, play, and editor ADR 1240's "Run action: <name>" (one per
  // saved action, ids the user's: not part of the static surface).
  "packages/shell/src/actions/actions-context.tsx": 4,
  // Editor ADR 1208 / 1209 — the workspace's own commands.
  "packages/shell/src/cockpit/focus-workspace.ts": 1,
  "packages/shell/src/cockpit/adaptive-workspace.ts": 1,
  "packages/shell/src/state/density.ts": 1,
  "packages/shell/src/state/contrast.ts": 1,
  // Editor ADR 1248 DL-D4 — the theme: System, Light, Dark.
  "packages/shell/src/state/theme-context.tsx": 1,
  // Editor ADR 1251 — the Direct Layout workspace's preview toggle and its
  // own undo stack.
  "packages/shell/src/layout/direct/direct-layout-state.tsx": 8,
  "packages/shell/src/layout/direct/document-commands.ts": 2,
  // The Direct Layout body's Focus workspace options (the brief's 07.12).
  "packages/shell/src/layout/direct/FocusOptionsDialog.tsx": 1,
  // Window ▸ Workspace's chooser: a command per workspace, made at run time
  // (the gate's DYNAMIC_SITES; not part of the static surface).
  "packages/shell/src/layout/direct/workspace-chooser-menu.ts": 1,
  // Editor ADR 1252 — the Settings window.
  "packages/shell/src/settings/settings-command.tsx": 2,
  // The app tables, and the host actions as commands (hostCommands).
  "apps/canvas/src/app/register-commands.ts": 1,
  "apps/canvas/src/app/integration/use-host-wiring.ts": 1,
  "apps/canvas/src/panels/dev/schema-list-demo-panel.tsx": 1,
  "apps/canvas/src/panels/dev/schema-tree-demo-panel.tsx": 2,
  "apps/canvas/src/panels/structure/layers-panel.tsx": 1,
  // Direct Layout 09.22 — the cell range's Shift+arrows, while the canvas
  // is mounted.
  "apps/canvas/src/panels/canvas/cell-range-keys.ts": 1,
};

/** What the sites register, beyond the tables. `loader.ts` registers a
 *  worker bundle's own ids (plugin surface); `registry-derived.ts` the
 *  families. */
const INLINE_IDS: Record<string, string[]> = {
  "packages/shell/src/shell/registration/useChromeToggles.ts": [
    "paged.view.toggleChrome",
    "paged.chrome.togglePanels",
    "paged.preferences.tabHidesPanels",
    "paged.preferences.modifierHints",
    "paged.preferences.chromeToggleChord",
  ],
  // The rest of PagedShell's sites register the shell builders:
  "packages/shell/src/shell/registration/useDerivedContributions.ts": [
    "paged.view.toggleScreenPreview",
  ],
  "packages/shell/src/shell/registration/useFileCommands.ts": [
    "paged.file.openIdml",
    "paged.file.new",
    "paged.file.newDialog",
    "paged.file.newFromBrief",
    "paged.library.importAse",
    "paged.library.exportAse",
    "paged.file.exportPdf",
  ],
  "packages/shell/src/shell/registration/usePaletteCommand.ts": [
    "paged.palette.toggle",
    "paged.palette.clearRecents",
  ],
  "packages/shell/src/state/commands/registry-derived.ts": [
    "paged.tool.activate.*",
    "paged.panel.show.*",
    "paged.panel.hide.*",
  ],
  "packages/shell/src/chrome/FillStrokeCluster.tsx": [
    "paged.fillStroke.swap",
    "paged.fillStroke.default",
    "paged.fillStroke.toggleAffects",
  ],
  "packages/shell/src/actions/actions-context.tsx": [
    "paged.actions.record",
    "paged.actions.stop",
    "paged.actions.play",
  ],
  "packages/shell/src/cockpit/focus-workspace.ts": [
    "paged.view.focusWorkspace",
  ],
  "packages/shell/src/layout/direct/workspace-chooser-menu.ts": [],
  // Each open document's own command is a family of its key.
  "packages/shell/src/layout/direct/document-commands.ts": [
    "paged.document.next",
    "paged.document.previous",
  ],
  "packages/shell/src/cockpit/adaptive-workspace.ts": [
    "paged.view.adaptiveWorkspace",
  ],
  "packages/shell/src/state/density.ts": [
    "paged.view.density.comfortable",
    "paged.view.density.professional",
    "paged.view.density.compact",
  ],
  "packages/shell/src/state/contrast.ts": [
    "paged.view.contrast.system",
    "paged.view.contrast.standard",
    "paged.view.contrast.high",
  ],
  "packages/shell/src/state/theme-context.tsx": [
    "paged.view.theme.system",
    "paged.view.theme.light",
    "paged.view.theme.dark",
  ],
  "packages/shell/src/layout/direct/direct-layout-state.tsx": [
    "paged.workspace.undo",
    "paged.workspace.redo",
    "paged.workspace.movePanel",
    "paged.workspace.allPanels",
    "paged.workspace.saveAs",
    "paged.workspace.rename",
    "paged.workspace.delete",
    "paged.workspace.reset",
  ],
  "packages/shell/src/layout/direct/FocusOptionsDialog.tsx": [
    "paged.view.focusWorkspaceOptions",
  ],
  "packages/shell/src/settings/settings-command.tsx": [
    "paged.settings.open",
    // Direct Layout MN-3 — a page of the window by command.
    "paged.settings.show.shortcuts",
    "paged.settings.show.models",
  ],
  "apps/canvas/src/app/register-commands.ts": [AI_ASK_COMMAND],
  "apps/canvas/src/panels/dev/schema-list-demo-panel.tsx": [
    "paged.demo.applySwatchStroke",
  ],
  "apps/canvas/src/panels/canvas/cell-range-keys.ts": [
    "paged.table.extendLeft",
    "paged.table.extendRight",
    "paged.table.extendUp",
    "paged.table.extendDown",
  ],
  "apps/canvas/src/panels/dev/schema-tree-demo-panel.tsx": [
    "paged.demo.renameLayer",
    "paged.demo.moveLayer",
  ],
  "apps/canvas/src/panels/structure/layers-panel.tsx": [
    "paged.layers.reorder",
    "paged.layers.assignSelection",
    "paged.layers.togglePrintable",
    "paged.layers.rename",
    "paged.layers.toggleVisible",
    "paged.layers.toggleLocked",
    "paged.layers.remove",
    "paged.layers.add",
  ],
};

const rel = (p: string) => relative(EDITOR, p).split("\\").join("/");

function tableIds(): string[] {
  return [
    ...buildAppCommands(noop),
    ...buildClipboardCommands(noop),
    ...buildSvgCommands(noop),
    ...buildAssetExportCommands(),
    ...buildArtboardCommands(),
    ...buildVerbCommands(),
    CANVAS_CONTEXT_MENU_COMMAND,
    SELECT_BELOW_COMMAND,
    SELECT_ABOVE_COMMAND,
    ADD_CONSTRAINT_COMMAND,
    ...buildObjectCommands(noop),
    ...buildPathfinderCommands(noop as never, noop, noop),
    ...buildCornerCommands(noop as never, noop, noop),
    ...buildTextFormatCommands(noop as never, noop, noop),
    ...buildReferenceCommands(noop as never, noop, noop, noop),
    ...buildAppearanceCommands(noop as never, noop, noop),
    ...buildStrokeDashCommands(noop as never, noop, noop),
    ...buildInsertCommands(noop),
    ...buildStarCommands(noop, noop),
    ...buildBarcodeCommands(noop, noop),
    ...buildCoreCommandEntries(),
    ...buildTargetCommands(noop),
    ...buildTransformCommands(noop),
    ...GLOBAL_LIGHT_COMMANDS,
    ...INSERT_TABLE_DIALOG_COMMANDS,
    ...buildEffectMenuCommands(),
    ...buildTransformEachDialogCommands(() => []),
    ...buildCreateGuidesCommands(),
    ...buildPrintCommands({ sourceName: () => null }),
    ...buildPackageCommands(),
    ...buildPublicationSetupCommands(),
    ...saveCopyCommands({
      instance: { actions: {}, scope: anApplication() },
    } as never),
    ...buildReflectCommands({
      objects: { batch: noop as never },
      selectionOf: () => [],
      elementIdOf: () => null,
      openOptions: noop,
    }),
    ...buildBatchCommands(),
    ...buildViewCommands(noop),
    ...OPEN_AS_TEMPLATE_COMMANDS,
    SELECT_ALL_COMMAND,
    ...buildA11yCommands({ showPanel: noop }),
    ...FIND_COMMANDS,
    // Registered only when an embedding host supplies the action.
    ...hostCommands({ submit: noop, close: noop, back: noop }),
  ].map((c) => c.id);
}

function hostIds(): Set<string> {
  return new Set([...tableIds(), ...Object.values(INLINE_IDS).flat()]);
}

describe("the host command inventory", () => {
  test("every .commands.register( site is listed (a new one must name its ids)", () => {
    const counts: Record<string, number> = {};
    for (const file of SOURCES) {
      const n = (
        readFileSync(file, "utf8").match(/\.commands\.register\(/g) ?? []
      ).length;
      if (n > 0) counts[rel(file)] = n;
    }
    // Floor: a scan that stops matching must not pass.
    expect(
      Object.values(counts).reduce((a, b) => a + b, 0),
    ).toBeGreaterThanOrEqual(25);
    expect(counts).toEqual(SITES);
  });

  test("the inline ids are the ones the sites literally name", () => {
    // Each listed literal (or the constant it resolves through) appears in
    // its file, so a renamed id fails here rather than going unseen.
    for (const [file, ids] of Object.entries(INLINE_IDS)) {
      const src = readFileSync(at(file), "utf8");
      // A constant may live in an ids module the site imports (`./layer-ids`).
      const near = [...src.matchAll(/from "(\.\.?\/[^"]+)"/g)]
        .map((m) => join(at(file), "..", `${m[1]}.ts`))
        .filter((f) => existsSync(f))
        .map((f) => readFileSync(f, "utf8"));
      for (const id of ids) {
        if (id.endsWith(".*")) continue;
        const literal = src.includes(`"${id}"`);
        const constant = [src, ...near]
          .flatMap((text) => [
            ...text.matchAll(
              /(?:export )?const ([A-Z_0-9]+)\s*=\s*\n?\s*"([^"]+)"/g,
            ),
          ])
          .some((m) => m[2] === id && src.includes(`id: ${m[1]}`));
        const viaImport =
          file === "apps/canvas/src/app/register-commands.ts" &&
          id === AI_ASK_COMMAND &&
          src.includes("id: AI_ASK_COMMAND");
        const viaBuilder =
          file.startsWith("packages/shell/src/shell/registration/") &&
          !id.startsWith("paged.chrome.");
        expect({
          file,
          id,
          found: literal || constant || viaImport || viaBuilder,
        }).toEqual({
          file,
          id,
          found: true,
        });
      }
    }
  });

  test("main.tsx registers exactly the tables this inventory builds", () => {
    const src = readFileSync(
      at("apps/canvas/src/app/register-commands.ts"),
      "utf8",
    );
    const start = src.indexOf("const cmdDisposables = [");
    const block = src.slice(
      start,
      src.indexOf("].map((c) => registries.commands.register(c))", start),
    );
    const entries = [
      ...block.matchAll(/^\s*(\.\.\.)?([A-Za-z_][A-Za-z0-9_]*(?:\(\))?),/gm),
    ].map((m) => m[2]);
    expect(entries).toEqual([
      "commands",
      "aiCommands",
      "clipboardCommands",
      "svgCommands",
      "buildAssetExportCommands()",
      "buildArtboardCommands()",
      "buildVerbCommands()",
      "CANVAS_CONTEXT_MENU_COMMAND",
      "SELECT_BELOW_COMMAND",
      "SELECT_ABOVE_COMMAND",
      "ADD_CONSTRAINT_COMMAND",
      "objectCommands",
      "pathfinderCommands",
      "cornerCommands",
      "textFormatCommands",
      "referenceCommands",
      "appearanceCommands",
      "strokeDashCommands",
      "insertCommands",
      "starCommands",
      "barcodeCommands",
      "alignCommands",
      "GLOBAL_LIGHT_COMMANDS",
      "INSERT_TABLE_DIALOG_COMMANDS",
      "buildEffectMenuCommands()",
      "transformEachDialogCommands",
      "createGuidesCommands",
      "printCommands",
      "packageCommands",
      "publicationSetupCommands",
      "reflectCommands",
      "buildBatchCommands()",
      "viewCommands",
      "OPEN_AS_TEMPLATE_COMMANDS",
      "SELECT_ALL_COMMAND",
      "FIND_COMMANDS",
      "buildCoreCommandEntries()",
      "targetCommands",
      "saveCopy",
    ]);
  });

  test("the gate's static enumeration reads exactly the commands the app registers", async () => {
    const { enumerateSurface } = (await import(
      pathToFileURL(at("scripts/surface/enumerate.mjs")).href
    )) as {
      enumerateSurface(root: string): {
        items: Array<{
          kind: string;
          id: string;
          origin: string;
          family?: boolean;
          members?: string[];
        }>;
      };
    };
    const surface = enumerateSurface(
      fileURLToPath(new URL("../../../../../../../", import.meta.url)),
    );
    // A family the app registers from data (the Effect menu's commands,
    // one per core effect kind) counts as its members.
    const gate = surface.items
      .filter((i) => i.kind === "command" && i.origin === "host")
      .flatMap((i) =>
        i.id === "paged.effect.add.*" && i.members ? i.members : [i.id],
      )
      .sort();
    const host = [...hostIds()].sort();
    expect(host.length).toBeGreaterThanOrEqual(100);
    expect(gate).toEqual(host);
  }, 180_000);
});

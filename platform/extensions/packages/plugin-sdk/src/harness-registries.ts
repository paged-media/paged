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

// The harness' contribution registries: each records what a bundle registers
// in one log, in order, and takes the entry out when it is disposed.

import type {
  CommandContribution,
  ControlBarGroupContribution,
  ControlContribution,
  ControlGroupContribution,
  EditContextContribution,
  DocumentKindContribution,
  ExporterContribution,
  ImporterContribution,
  KeybindingContribution,
  MarginBandContribution,
  ObjectTypeContribution,
  OverlayContribution,
  PanelContribution,
  PresentationContribution,
  SchemaPanelContribution,
  StatusItemContribution,
  ToolContribution,
  ViewContribution,
  Disposable,
  PagedEditor,
} from "@paged-media/plugin-api";

/** One captured contribution — the assertable conformance log entry.
 *  `kind` is the surface; `value` is the contribution object verbatim
 *  (so a test can assert ids, titles, shortcuts, dock edges, …). */
export interface RecordedContribution {
  kind:
    | "tool"
    | "panel"
    | "schemaPanel"
    | "command"
    | "keybinding"
    | "overlay"
    | "editContext"
    | "objectType"
    | "importer"
    | "exporter"
    | "documentKind"
    | "controlBarGroup"
    | "control"
    | "controlGroup"
    | "statusItem"
    | "marginBand"
    | "menu"
    | "presentation"
    | "view";
  id: string;
  value:
    | ToolContribution
    | PanelContribution
    | SchemaPanelContribution
    | CommandContribution
    | KeybindingContribution
    | OverlayContribution
    | EditContextContribution
    | ObjectTypeContribution
    | ImporterContribution
    | ExporterContribution
    | DocumentKindContribution
    | ControlBarGroupContribution
    | ControlContribution
    | ControlGroupContribution
    | StatusItemContribution
    | MarginBandContribution
    | RecordedMenuEntry
    | PresentationContribution
    | ViewContribution;
}

type MenuRegistry = NonNullable<PagedEditor["registries"]["menus"]>;

/** A menu entry as the host's registry receives it: the bundle's
 *  `MenuContribution` with its scope turned into the `when` predicate. */
export type RecordedMenuEntry = Parameters<MenuRegistry["register"]>[0];

/** The registries of one harness (see {@link recordingRegistries}). */
export interface RecordingRegistries {
  /** A registry of contributions that carry an id. */
  recordingRegistry<
    T extends Extract<RecordedContribution["value"], { id: string }>,
    K extends Exclude<RecordedContribution["kind"], "keybinding" | "menu">,
  >(
    kind: K,
  ): { register(contribution: T): Disposable };
  readonly keybindingRegistry: {
    register(contribution: KeybindingContribution): Disposable;
  };
  readonly menuRegistry: MenuRegistry;
}

/** The registries of one harness, all writing to `recorder`. */
export function recordingRegistries(
  recorder: RecordedContribution[],
): RecordingRegistries {
  const recordingRegistry = <
    T extends Extract<RecordedContribution["value"], { id: string }>,
    K extends Exclude<RecordedContribution["kind"], "keybinding" | "menu">,
  >(
    kind: K,
  ) => ({
    register(contribution: T): Disposable {
      const entry: RecordedContribution = {
        kind,
        id: contribution.id,
        value: contribution,
      };
      recorder.push(entry);
      return {
        dispose() {
          const i = recorder.indexOf(entry);
          if (i >= 0) recorder.splice(i, 1);
        },
      };
    },
  });

  // Keybindings register without a stable id in the real shell; synthesize
  // one for the log so teardown can target it.
  let keybindingSeq = 0;
  const keybindingRegistry = {
    register(contribution: KeybindingContribution): Disposable {
      const entry: RecordedContribution = {
        kind: "keybinding",
        id: `${contribution.command}#${keybindingSeq++}`,
        value: contribution,
      };
      recorder.push(entry);
      return {
        dispose() {
          const i = recorder.indexOf(entry);
          if (i >= 0) recorder.splice(i, 1);
        },
      };
    },
  };

  // Menu entries are known by their place: the editor refuses a second one
  // at a path that is taken (shell registries/menu.ts), so the log does.
  const menuRegistry: MenuRegistry = {
    register(item) {
      if (recorder.some((e) => e.kind === "menu" && e.id === item.path))
        throw new Error(`menus: path "${item.path}" already registered`);
      const entry: RecordedContribution = {
        kind: "menu",
        id: item.path,
        value: item,
      };
      recorder.push(entry);
      return {
        dispose() {
          const i = recorder.indexOf(entry);
          if (i >= 0) recorder.splice(i, 1);
        },
      };
    },
  };

  return { recordingRegistry, keybindingRegistry, menuRegistry };
}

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

// The Direct Layout flag (editor ADR 1247, plan W0.5; ADR 1251): which body
// the shell lays its chrome out with. Until the flip the cockpit is the
// default; the Direct Layout workspace mounts when
//
//   · the host's profile sets the feature `chrome:workspace.directLayout`
//     (the profile grammar's `<kind>:<id>` for `workspace.directLayout`):
//     honoured in every build, and its `false` wins over the rest;
//   · or, in a build that offers unfinished surfaces (development and test
//     builds: `DirectLayoutRequest.preview`), the page asks with
//     `?workspace=direct` or Edit ▸ Settings ▸ "Direct Layout workspace
//     (preview)" is on (stored per editor, `paged.workspace.directLayout`).
//
// A production build omits unfinished surfaces (ADR 207, amendment of
// 2026-12-17; ADR 1248 DL-D6): there the URL and the stored toggle are
// ignored and the toggle is not registered.
//
// The choice is made once, when the shell mounts. The canvas hands its
// OffscreenCanvas to the worker once (ViewportCanvas), so the body never
// changes under a mounted editor: the toggle applies at the next start.
//
// The feature is OPT-IN, unlike every other feature (which is on until a
// rule says otherwise): only the profile's own exact key counts, never a
// glob, so `"chrome:*": true` does not start an unfinished workspace.

import { useEffect } from "react";
import { defineMessages, t } from "@paged-media/strings";

import {
  createValueStore,
  scopeOf,
  scoped,
  type EditorScope,
  type ValueStore,
} from "../../state/editor-scope";
import type { FeatureId } from "../../state/features";
import { reportOperation } from "../../state/operation-feedback";
import { useRegistries } from "../../state/registries-context";
import { editorStorage } from "../../state/storage";

/** The profile feature, as a profile's `features` names it. */
export const DIRECT_LAYOUT_FEATURE: FeatureId = "chrome:workspace.directLayout";

/** The query parameter and value that ask for it in a preview build. */
export const DIRECT_LAYOUT_PARAM = "workspace";
export const DIRECT_LAYOUT_VALUE = "direct";

/** Where the Settings toggle is kept, in the editor's storage. */
const SETTING_KEY = "paged.workspace.directLayout";

/** The Settings toggle's command. */
export const DIRECT_LAYOUT_COMMAND = "paged.view.directLayoutWorkspace";

/** What the host passes the shell about the flag (besides the profile). */
export interface DirectLayoutRequest {
  /** This build offers unfinished surfaces (a development or test build):
   *  the page's request and the stored toggle are honoured. */
  readonly preview: boolean;
  /** The page asked for it (`?workspace=direct`). */
  readonly url?: boolean;
}

/** Everything the choice depends on. */
export interface DirectLayoutInputs {
  /** The profile's own switch for `chrome:workspace.directLayout`, when it
   *  sets one. */
  readonly profile: boolean | undefined;
  readonly preview: boolean;
  readonly url: boolean;
  /** The Settings toggle, as stored. */
  readonly stored: boolean;
}

/** Whether the Direct Layout workspace mounts. */
export function directLayoutChosen(inputs: DirectLayoutInputs): boolean {
  if (inputs.profile !== undefined) return inputs.profile;
  return inputs.preview && (inputs.url || inputs.stored);
}

/** Whether a query string asks for the Direct Layout workspace. */
export function urlAsksForDirectLayout(search: string): boolean {
  try {
    return (
      new URLSearchParams(search).get(DIRECT_LAYOUT_PARAM) ===
      DIRECT_LAYOUT_VALUE
    );
  } catch {
    return false;
  }
}

/** What a mount hands the shell: a page's URL counts only when no host
 *  profile was given (a host decides through its profile). */
export function directLayoutRequest(input: {
  readonly preview: boolean;
  readonly search?: string;
  readonly hostProfile: boolean;
}): DirectLayoutRequest {
  return {
    preview: input.preview,
    url: !input.hostProfile && urlAsksForDirectLayout(input.search ?? ""),
  };
}

/** The profile's own switch: its exact key only, never a glob. */
export function profileDirectLayout(
  features: Readonly<Record<string, boolean>> | undefined,
): boolean | undefined {
  const value = features?.[DIRECT_LAYOUT_FEATURE];
  return typeof value === "boolean" ? value : undefined;
}

function loadSetting(scope: EditorScope): boolean {
  try {
    return editorStorage(scope).getItem(SETTING_KEY) === "on";
  } catch {
    return false;
  }
}

/** The stored toggle, per editor (what the next start reads). */
const SETTING = scoped("directLayoutSetting", (scope): ValueStore<boolean> =>
  createValueStore(loadSetting(scope)),
);

export function directLayoutSetting(scope: EditorScope): boolean {
  return scope.get(SETTING).get();
}

/** Switch the stored toggle; it applies when the editor starts again. */
export function setDirectLayoutSetting(scope: EditorScope, on: boolean): void {
  scope.get(SETTING).set(on);
  try {
    editorStorage(scope).setItem(SETTING_KEY, on ? "on" : "off");
  } catch {
    /* persistence is a convenience only */
  }
}

/** Which body this editor mounted, per editor: set once by the shell. */
const ACTIVE = scoped("directLayoutActive", () => ({ direct: false }));

export function markDirectLayout(scope: EditorScope, direct: boolean): void {
  scope.get(ACTIVE).direct = direct;
}

/** Whether this editor runs the Direct Layout workspace. */
export function isDirectLayout(scope: EditorScope): boolean {
  return scope.get(ACTIVE).direct;
}

/** The body the shell mounts for `scope`, decided once. */
export function chooseDirectLayout(
  scope: EditorScope,
  features: Readonly<Record<string, boolean>> | undefined,
  request: DirectLayoutRequest | undefined,
): boolean {
  const direct = directLayoutChosen({
    profile: profileDirectLayout(features),
    preview: request?.preview === true,
    url: request?.url === true,
    stored: request?.preview === true && loadSetting(scope),
  });
  markDirectLayout(scope, direct);
  return direct;
}

const M = defineMessages("shell.directLayout.flag", {
  title: "Direct Layout workspace (preview)",
  action: "switch the workspace",
  nextStart: "The workspace changes when the editor starts again.",
});

defineMessages("menu", {
  "Direct Layout workspace (preview)": "Direct Layout workspace (preview)",
});

/** Register the Settings toggle for the lifetime of the calling component,
 *  in a build that offers unfinished surfaces only. */
export function useDirectLayoutSettingCommand(preview: boolean): void {
  const registries = useRegistries();
  useEffect(() => {
    if (!preview) return;
    const disposables = [
      registries.commands.register({
        id: DIRECT_LAYOUT_COMMAND,
        title: t(M.title),
        category: "View",
        handler: (paged) => {
          const scope = scopeOf(paged);
          setDirectLayoutSetting(scope, !directLayoutSetting(scope));
          reportOperation(paged, {
            action: t(M.action),
            outcome: "success",
            title: t(M.nextStart),
            document: "unchanged",
            prominent: true,
            source: "paged.workspace",
          });
        },
      }),
      registries.menus.register({
        path: "Edit/Settings/Direct Layout workspace (preview)",
        command: DIRECT_LAYOUT_COMMAND,
        checked: (paged) => directLayoutSetting(scopeOf(paged)),
        order: 85,
        group: "settings",
      }),
    ];
    return () => {
      for (const d of disposables) d.dispose();
    };
  }, [registries, preview]);
}

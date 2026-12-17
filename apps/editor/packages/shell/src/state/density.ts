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

// Interface density (editor ADR "Density presets"; strategy §2.5): three
// presets of the chrome's sizing — Comfortable, Standard (the default) and
// Compact. A preset is a `data-density` attribute on the editor's root
// element that re-points the density tokens of styles/theme.css: control
// and row heights, icon size, panel padding and gaps, radii, the dock
// gutter and the chrome bars' heights. It is the interface's size only:
// the canvas's zoom, the document's geometry and the overlays drawn over
// it never read these tokens. An editor preference, remembered under
// `paged.density` (in the editor's storage, state/storage.ts); never an
// undo step.
//
// Standard is the Direct Layout brief's reference density (editor ADR 1248
// DL-D3). It was "Professional": the stored value and the command and
// menu ids keep that name, so a saved choice, a host's profile and a
// shortcut survive; only the label says Standard.

import { useEffect } from "react";
import { defineMessages, t } from "@paged-media/strings";

import { scopeOf, type EditorScope } from "./editor-scope";
import { oneOf } from "../lib/stored-settings";
import { liveSetting, storedSetting, TEXT_CODEC } from "./stored-setting";
import { useRegistries } from "./registries-context";
import { placed } from "../chrome/menu/placement";

export type Density = "comfortable" | "professional" | "compact";

export const DENSITIES: readonly Density[] = [
  "comfortable",
  "professional",
  "compact",
];

export const DEFAULT_DENSITY: Density = "professional";

const STORAGE_KEY = "paged.density";

function isDensity(value: unknown): value is Density {
  return DENSITIES.includes(value as Density);
}

/** The editor's density, per editor; read from its storage on first use
 *  (a missing or unknown stored value is the default). */
export const DENSITY_SETTING = liveSetting(
  storedSetting<Density>(STORAGE_KEY, DEFAULT_DENSITY, oneOf(...DENSITIES), {
    codec: TEXT_CODEC,
  }),
  { accepts: isDensity },
);

export function getDensity(scope: EditorScope): Density {
  return DENSITY_SETTING.get(scope);
}

/** Switch the preset and remember it. */
export function setDensity(scope: EditorScope, density: Density): void {
  DENSITY_SETTING.set(scope, density);
}

/** This component's editor's density now. */
export function useDensity(): Density {
  return DENSITY_SETTING.use();
}

const M = defineMessages("shell.density", {
  comfortable: "Density: comfortable",
  professional: "Density: standard",
  compact: "Density: compact",
});

const MENU = defineMessages("menu", {
  "Interface density": "Interface density",
  Comfortable: "Comfortable",
  // The menu path keeps the old name (a public id); the row reads Standard.
  Professional: "Professional",
  Standard: "Standard",
  Compact: "Compact",
});

/** The commands that switch the preset, one per density. */
export const DENSITY_COMMANDS: Readonly<Record<Density, string>> = {
  comfortable: "paged.view.density.comfortable",
  professional: "paged.view.density.professional",
  compact: "paged.view.density.compact",
};

const to = (density: Density) => (paged: unknown) =>
  setDensity(scopeOf(paged), density);
const is = (density: Density) => (paged: unknown) =>
  getDensity(scopeOf(paged)) === density;

/** Register the three commands and Edit ▸ Settings ▸ Interface density for
 *  the lifetime of the calling component (the shell). */
export function useDensityCommands(): void {
  const registries = useRegistries();
  useEffect(() => {
    const commands = [
      {
        id: DENSITY_COMMANDS.comfortable,
        title: t(M.comfortable),
        category: "View",
        handler: to("comfortable"),
      },
      {
        id: DENSITY_COMMANDS.professional,
        title: t(M.professional),
        category: "View",
        handler: to("professional"),
      },
      {
        id: DENSITY_COMMANDS.compact,
        title: t(M.compact),
        category: "View",
        handler: to("compact"),
      },
    ];
    const menus = (["comfortable", "professional", "compact"] as const).map(
      (density) =>
        placed(DENSITY_COMMANDS[density], {
          checked: is(density),
          // ADR 1248 DL-D3: the preset is labelled Standard; its id stays.
          ...(density === "professional"
            ? { labelFor: () => t(MENU.Standard) }
            : {}),
        }),
    );
    const disposables = [
      ...commands.map((c) => registries.commands.register(c)),
      ...menus.map((m) => registries.menus.register(m)),
    ];
    return () => {
      for (const d of disposables) d.dispose();
    };
  }, [registries]);
}

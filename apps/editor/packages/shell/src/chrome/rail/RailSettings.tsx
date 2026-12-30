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

// Settings at the foot of the Direct Layout rail (the brief, §03; editor
// ADR 1255): the Edit menu's Settings…, where a narrow menu bar never hides
// it. A profile that forbids the command, or the button alone
// (`chrome:settings`), draws none.

import type { CSSProperties } from "react";

import { entryApplies } from "../../registries/types";
import { Icon } from "../../icons";
import { SETTINGS_COMMAND } from "../../settings/settings-command";
import { useRegistryView } from "../../state/live";
import { useOptionalPaged } from "../../state/paged-editor";
import { useRegistries } from "../../state/registries-context";
import { allToolsStyle, dividerStyle } from "./styles";

/** Whether the rail ends with the Settings button. */
export function useRailSettingsShown(): boolean {
  const registries = useRegistries();
  const commands = useRegistryView(registries.commands);
  const features = useRegistryView(registries.features);
  return (
    features.allows("chrome", "settings") &&
    commands.get(SETTINGS_COMMAND) !== undefined &&
    commands.offered?.(SETTINGS_COMMAND) !== false
  );
}

export function RailSettings() {
  const commands = useRegistryView(useRegistries().commands);
  const paged = useOptionalPaged();
  const command = commands.get(SETTINGS_COMMAND);
  if (!command) return null;
  return (
    <div style={pinnedStyle}>
      <span style={dividerStyle} aria-hidden />
      <button
        type="button"
        data-rail-settings=""
        aria-haspopup="dialog"
        aria-label={command.title}
        title={command.title}
        disabled={
          !entryApplies(undefined, SETTINGS_COMMAND, commands, () => paged)
        }
        onClick={() => void commands.invoke(SETTINGS_COMMAND)}
        style={allToolsStyle}
      >
        <Icon name="ui-settings" size={17} />
      </button>
    </div>
  );
}

const pinnedStyle: CSSProperties = {
  flexShrink: 0,
  display: "grid",
  justifyItems: "center",
};

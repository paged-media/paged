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

// The Export PDF dialog's preset rows: pick a preset, name the current
// options as one, or take them in and out as a profile file.

import type { Strings } from "@paged-media/strings";
import { KitSelect } from "@paged-media/ui";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { EXPORT_PDF } from "../messages";
import type { Preset } from "./presets";
import { Row } from "./Row";

export function PresetRows({
  strings,
  presets,
  presetId,
  naming,
  exporting,
  onApply,
  onName,
  onSave,
  onOpenProfile,
  onSaveProfile,
  problem,
}: {
  strings: Strings;
  /** Every preset offered (`presetChoices`). */
  presets: readonly Preset[];
  /** The preset the options are; "" when they are no preset's. */
  presetId: string;
  /** The name being typed for a new preset; null when none is. */
  naming: string | null;
  exporting: boolean;
  onApply: (id: string) => void;
  onName: (name: string | null) => void;
  onSave: (name: string) => void;
  onOpenProfile: () => void;
  onSaveProfile: () => void;
  /** Why a profile file was not opened; null when none was refused. */
  problem: string | null;
}) {
  return (
    <>
      <Row label={strings.t(EXPORT_PDF.preset)}>
        <KitSelect
          data-export-preset
          aria-label={strings.t(EXPORT_PDF.preset)}
          value={presetId}
          disabled={exporting}
          onChange={(e) => onApply(e.target.value)}
        >
          <option value="">{strings.t(EXPORT_PDF.presetCustom)}</option>
          {presets.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </KitSelect>
        {naming === null ? (
          <Button
            variant="outline"
            size="sm"
            data-export-preset-save
            disabled={exporting}
            onClick={() => onName("")}
          >
            {strings.t(EXPORT_PDF.savePreset)}
          </Button>
        ) : null}
      </Row>
      {naming !== null && (
        <Row label="">
          <Input
            data-export-preset-name
            aria-label={strings.t(EXPORT_PDF.presetName)}
            placeholder={strings.t(EXPORT_PDF.presetName)}
            value={naming}
            autoFocus
            className="h-[30px]"
            onChange={(e) => onName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                onSave(naming);
              }
            }}
          />
          <Button
            size="sm"
            data-export-preset-confirm
            disabled={naming.trim() === ""}
            onClick={() => onSave(naming)}
          >
            {strings.t(EXPORT_PDF.save)}
          </Button>
        </Row>
      )}
      <Row label="">
        <Button
          variant="outline"
          size="sm"
          data-export-profile-open
          disabled={exporting}
          onClick={onOpenProfile}
        >
          {strings.t(EXPORT_PDF.openProfile)}
        </Button>
        <Button
          variant="outline"
          size="sm"
          data-export-profile-save
          disabled={exporting}
          onClick={onSaveProfile}
        >
          {strings.t(EXPORT_PDF.saveProfile)}
        </Button>
      </Row>
      {problem !== null && (
        <Row label="">
          <span
            role="alert"
            data-export-profile-problem
            className="pg-ui-xs"
            style={{ color: "var(--status-error)" }}
          >
            {problem}
          </span>
        </Row>
      )}
    </>
  );
}

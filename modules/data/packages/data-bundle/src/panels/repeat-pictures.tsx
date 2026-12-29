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

// The pictures of Repeat with data: each graphic frame of the group with the
// field that fills it in every copy. Choosing one names it in the layout, so
// a run and every later one link that record's picture there; a frame with
// no field shows what the template shows.

import { useState, type ReactElement } from "react";

import { color, FieldSelect, space } from "@paged-media/panel-kit";
import { useStrings } from "@paged-media/strings";

import { REPEAT as M } from "../messages";
import type { PictureSlots } from "../repeat";
import type { DataSourceSession } from "../session";

const list = {
  color: color.mutedFg,
  fontSize: "var(--dock-text-2, 13px)",
  lineHeight: 1.5,
  margin: 0,
  paddingLeft: space[4],
} as const;

export function RepeatPictures({
  session,
  group,
  pickQuery,
  chosen,
  onChange,
}: {
  session: DataSourceSession;
  group: string | null;
  pickQuery: () => string | null;
  /** The fields chosen here for this group; null: the layout's. */
  chosen: Record<string, string> | null;
  onChange(fields: Record<string, string>): void;
}): ReactElement {
  const { t } = useStrings();
  const [read, setRead] = useState<{
    group: string;
    slots: PictureSlots;
  } | null>(null);
  const slots = read && read.group === group ? read.slots : null;
  const fields = chosen ?? slots?.chosen ?? {};

  async function open(): Promise<void> {
    const query = pickQuery();
    if (!group || !query) return;
    setRead({ group, slots: await session.pictureSlots(group, query) });
  }

  return (
    <>
      <button
        type="button"
        data-data-repeat-pictures
        disabled={!group}
        title={t(M.picturesTitle)}
        onClick={() => {
          void open();
        }}
      >
        {t(M.pictures)}
      </button>
      {slots && slots.frames.length === 0 && (
        <span style={list}>{t(M.noFrames)}</span>
      )}
      {slots && slots.frames.length > 0 && (
        <ul style={list}>
          {slots.frames.map((f) => (
            <li key={f.id}>
              <label>
                {t(M.pictureIn, { frame: f.name || f.id })}{" "}
                <FieldSelect
                  data-data-repeat-picture={f.id}
                  value={fields[f.id] ?? ""}
                  onChange={(e) => {
                    const next = { ...fields };
                    if (e.target.value) next[f.id] = e.target.value;
                    else delete next[f.id];
                    onChange(next);
                  }}
                >
                  <option value="">{t(M.templatePicture)}</option>
                  {slots.fields.map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                </FieldSelect>
              </label>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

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

// Pages ▸ "+" (Direct Layout 15.01): Insert after [folio] and Append, with
// how many pages and which master (the named page's by default). The SAME
// commands as Layout ▸ Add page / Append page and the Insert-after key, so
// every route gives the same pages. The form opens over the footer, beside
// the thumbnails: before Insert after runs, a line among them marks where
// the pages go.

import { useState } from "react";

import { useRegistries } from "@paged-media/shell";
import { KitSelect, NumberInput } from "@paged-media/ui";

import {
  PAGED_INSERT_APPEND_PAGE,
  PAGED_INSERT_NEW_PAGE,
} from "../../../commands/insert/ids";
import { M } from "./messages";
import { masterText } from "./page-map";
import { usePageStrings } from "./page-words";
import * as s from "./styles";
import type { PagesModuleState } from "./use-pages-module";

export function InsertPages({
  id,
  state,
  onPreview,
}: {
  id: string;
  state: PagesModuleState;
  /** Mark (or stop marking) where Insert after puts its pages. */
  onPreview: (on: boolean) => void;
}) {
  const strings = usePageStrings();
  const { commands } = useRegistries();
  const { map, target } = state;
  const [count, setCount] = useState(1);
  // undefined: the named page's own master.
  const [master, setMaster] = useState<string | null | undefined>(undefined);
  const targetMaster = target?.masterId
    ? map.master.get(target.masterId)
    : undefined;
  const chosen =
    master === undefined
      ? targetMaster
      : master === null
        ? undefined
        : map.master.get(master);
  const masterWords = chosen ? masterText(chosen) : strings.t(M.noMaster);
  const payload = () => ({
    count,
    ...(master !== undefined ? { master } : {}),
  });
  return (
    <div
      id={id}
      role="group"
      aria-label={strings.t(M.insertOptions)}
      aria-describedby={`${id}-summary`}
      data-insert-options
      style={s.insertForm}
    >
      <span id={`${id}-summary`} data-insert-summary className="sr-only">
        {strings.t(M.insertSummary, { count, master: masterWords })}
      </span>
      <div style={s.optionsGrid}>
        <label style={s.fieldLabel}>
          <span className="pg-field-name">{strings.t(M.insertCount)}</span>
          <NumberInput
            value={count}
            min={1}
            max={99}
            precision={0}
            inputAttributes={{ "data-insert-count": "" }}
            onChange={(v) => setCount(Math.min(99, Math.max(1, Math.round(v))))}
          />
        </label>
        <label style={s.fieldLabel}>
          <span className="pg-field-name">{strings.t(M.insertMaster)}</span>
          <KitSelect
            data-insert-master
            value={master === undefined ? "" : (master ?? "none")}
            onChange={(e) => {
              const v = e.target.value;
              setMaster(v === "" ? undefined : v === "none" ? null : v);
            }}
          >
            <option value="">
              {targetMaster ? masterText(targetMaster) : strings.t(M.noMaster)}
            </option>
            {map.masters
              .filter((m) => m.id !== targetMaster?.id)
              .map((m) => (
                <option key={m.id} value={m.id}>
                  {masterText(m)}
                </option>
              ))}
            <option value="none">{strings.t(M.noMaster)}</option>
          </KitSelect>
        </label>
      </div>
      <div style={s.footerButtons}>
        <button
          type="button"
          data-pages-append
          title={strings.t(M.appendTitle)}
          onClick={() =>
            void commands.invoke(PAGED_INSERT_APPEND_PAGE, payload())
          }
          className="pg-outline-button"
        >
          {strings.t(M.append)}
        </button>
        <button
          type="button"
          data-pages-insert-after={target?.id ?? ""}
          disabled={!target}
          onPointerEnter={() => onPreview(true)}
          onPointerLeave={() => onPreview(false)}
          onFocus={() => onPreview(true)}
          onBlur={() => onPreview(false)}
          onClick={() => void commands.invoke(PAGED_INSERT_NEW_PAGE, payload())}
          className="pg-outline-button pg-primary-button"
        >
          {strings.t(M.insertAfter, { folio: target?.folio ?? "" })}
        </button>
      </div>
    </div>
  );
}

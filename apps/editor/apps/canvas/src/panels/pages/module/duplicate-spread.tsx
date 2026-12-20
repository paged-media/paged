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

// Duplicate spread (Direct Layout 11.12; engine ADR 1397): an icon button
// in the Thumbnails' footer (the spread in view) and on a spread's row in
// Pages → Spreads that copies the whole spread, every
// page with its frames, right after it, in one undo step. Its name is a
// verb and an object ("Duplicate spread 6–7"), announced once; the
// tooltip, which shows on hover and on keyboard focus, adds the scope (how
// many pages, where the copy goes) as the button's description. Escape
// dismisses the tooltip and nothing else (editor ADR 1207, as amended).

import { useId, useState } from "react";

import { StatusLine } from "@paged-media/panel-kit";
import {
  Icon,
  setPageSelection,
  useCanvasClient,
  useEditorScope,
  useEscapeHandler,
} from "@paged-media/shell";
import { useStrings } from "@paged-media/strings";

import { M } from "./messages";
import type { MapSpread } from "./page-map";
import { duplicateSpread } from "./page-verbs";
import * as s from "./styles";

/** The pages the copy of `spread` becomes: the positions right after its
 *  last page ("8–9"; one page: "8"). */
export function copyPositions(spread: MapSpread): string {
  const last = Math.max(...spread.pages.map((p) => p.position));
  const n = spread.pages.length;
  return n === 1 ? String(last + 1) : `${last + 1}–${last + n}`;
}

export function DuplicateSpreadButton({
  spread,
  order,
  above = false,
}: {
  spread: MapSpread;
  order: readonly string[];
  /** The button stands at the panel's foot: its tooltip opens upwards. */
  above?: boolean;
}) {
  const strings = useStrings();
  const client = useCanvasClient();
  const scope = useEditorScope();
  const tipId = useId();
  const [tip, setTip] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const count = spread.pages.length;
  useEscapeHandler({
    id: "paged.pages.duplicateSpreadTip",
    tier: "menu",
    enabled: tip,
    isActive: () => tip,
    resolve: () => setTip(false),
  });
  const run = async () => {
    setTip(false);
    const done = await duplicateSpread(client, spread.id);
    if (!done.ok) {
      setRefusal(strings.t(M.refusedDuplicate, { reason: done.refusal }));
      return;
    }
    setRefusal(null);
    if (done.created.length > 0)
      setPageSelection(
        scope,
        done.created,
        done.order.length ? done.order : order,
      );
  };
  const detail = strings.t(
    count === 1
      ? M.duplicateSpreadOne
      : count === 2
        ? M.duplicateSpreadBoth
        : M.duplicateSpreadMany,
    { count, range: copyPositions(spread) },
  );
  return (
    <span style={s.tipAnchor}>
      <button
        type="button"
        data-spread-duplicate={spread.id}
        aria-label={strings.t(M.duplicateSpread, { range: spread.folios })}
        aria-describedby={tip ? tipId : undefined}
        onFocus={() => setTip(true)}
        onBlur={() => setTip(false)}
        onPointerEnter={() => setTip(true)}
        onPointerLeave={() => setTip(false)}
        onClick={() => void run()}
        className="pg-icon-button"
      >
        <Icon name="ui-duplicate" size={18} />
      </button>
      {tip ? (
        <span
          role="tooltip"
          data-spread-duplicate-tip={spread.id}
          style={above ? { ...s.tip, ...s.tipAbove } : s.tip}
        >
          <span aria-hidden="true" style={s.tipHead}>
            {strings.t(M.duplicateSpreadScope, { count })}
          </span>
          <span id={tipId}>{detail}</span>
        </span>
      ) : null}
      {refusal ? (
        <span
          data-spread-refusal
          role="alert"
          style={above ? { ...s.tip, ...s.tipAbove } : undefined}
        >
          <StatusLine tone="error">{refusal}</StatusLine>
        </span>
      ) : null}
    </span>
  );
}

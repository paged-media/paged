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

// A chart sheet on show in the worksheet's place: its chart on its page, which
// the engine draws. It has no cells, so it takes only the keys that go to
// another sheet or calculate.

import { useLayoutEffect, useRef, type ComponentType } from "react";

import { useStrings } from "@paged-media/strings";

import { gridKeyAction } from "../grid-nav";
import { WORKSHEET } from "../messages";
import type { WorkbookSession } from "../session";
import { editors, useSessionView, type SurfaceLink } from "./surface-link";
import type { ChartOn } from "./view-cells";

export function ChartTab({
  session,
  link,
  sheet,
  name,
  Chart,
  focusable,
  ...size
}: Omit<ChartOn, "session" | "revision"> & {
  session: WorkbookSession;
  link: SurfaceLink;
  sheet: number;
  name: string;
  Chart: ComponentType<ChartOn>;
  /** Whether it may take the focus as it comes. */
  focusable: () => boolean;
}) {
  const { t } = useStrings();
  const ref = useRef<HTMLDivElement | null>(null);
  const { revision, title } = useSessionView(session, () => ({
    revision: session.editRevision(),
    title:
      session.listCharts().find((c) => c.chartsheet && c.hostSheet === sheet)
        ?.title ?? "",
  }));
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    editors.set(link, el);
    if (focusable()) el.focus({ preventScroll: true });
    return () => {
      if (editors.get(link) === el) editors.delete(link);
    };
  }, [link, focusable]);
  return (
    <div
      ref={ref}
      data-testid="sheet-chart-tab"
      data-document-field=""
      tabIndex={0}
      role="img"
      aria-label={t(title ? WORKSHEET.chartSheetTitled : WORKSHEET.chartSheet, {
        name,
        title,
      })}
      style={{ position: "absolute", inset: 0, outline: "none" }}
      onKeyDown={(e) => {
        const action = gridKeyAction(e, null);
        if (action.kind !== "sheet" && action.kind !== "calculate") return;
        e.preventDefault();
        e.stopPropagation();
        session.act(action);
      }}
    >
      <Chart session={session} revision={revision} {...size} />
    </div>
  );
}

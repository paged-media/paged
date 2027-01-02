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

// Insert chart: what kind, and of which cells. It opens with what the
// selection says.

import { FieldSelect } from "@paged-media/panel-kit";
import { useStrings } from "@paged-media/strings";
import { useState } from "react";

import { CARDS, WORKBOOK, WORKSHEET } from "../messages";
import { tokenLabel } from "../panels/format-section";
import type { WorkbookSession } from "../session";
import { Buttons, Card, group, type CardChrome } from "./card";

export function ChartCard({
  session,
  chrome,
  close,
}: {
  session: WorkbookSession;
  chrome: CardChrome;
  close: () => void;
}) {
  const { t } = useStrings();
  const [found] = useState(() => session.chartData());
  const data = found.ok ? found.data : null;
  const [kind, setKind] = useState("column");
  const [title, setTitle] = useState("");
  const [values, setValues] = useState(data?.values ?? "");
  const [categories, setCategories] = useState(data?.categories ?? "");
  const [seriesIn, setSeriesIn] = useState(data?.seriesIn ?? "columns");
  const cancel = () => {
    close();
    chrome.done();
  };
  const insert = () => {
    if (!values.trim()) return;
    // The names found belong to the cells found.
    const same = values === data?.values && seriesIn === data.seriesIn;
    const made = session.addChart({
      kind,
      title: title.trim(),
      values: values.trim(),
      categories: categories.trim(),
      seriesIn,
      ...(same && data.names && { names: data.names }),
    });
    if (made) cancel();
  };
  const field = (
    label: string,
    id: string,
    value: string,
    set: (value: string) => void,
  ) => (
    <label style={{ ...group, justifyContent: "space-between" }}>
      {label}
      <input
        data-testid={`sheet-chart-${id}`}
        value={value}
        onChange={(e) => set(e.target.value)}
        style={{ width: 190 }}
      />
    </label>
  );
  return (
    <Card
      label={t(WORKSHEET.insertChart)}
      testId="sheet-chart-card"
      chrome={chrome}
      onCancel={cancel}
      onSubmit={insert}
    >
      {found.ok || found.message === "" ? null : (
        <p role="status" style={{ margin: 0 }}>
          {found.message}
        </p>
      )}
      <label style={{ ...group, justifyContent: "space-between" }}>
        {t(WORKBOOK.chartType)}
        <FieldSelect
          data-testid="sheet-chart-kind"
          autoFocus
          value={kind}
          onChange={(e) => setKind(e.target.value)}
          style={{ width: 190 }}
        >
          {session.chartKinds().map((k) => (
            <option key={k} value={k}>
              {tokenLabel(t, k)}
            </option>
          ))}
        </FieldSelect>
      </label>
      {field(t(WORKBOOK.titleAria), "title", title, setTitle)}
      {field(t(WORKBOOK.valuesAria), "values", values, setValues)}
      {field(t(WORKBOOK.labelsAria), "labels", categories, setCategories)}
      <label style={{ ...group, justifyContent: "space-between" }}>
        {t(WORKBOOK.seriesIn)}
        <FieldSelect
          data-testid="sheet-chart-series"
          value={seriesIn}
          onChange={(e) =>
            setSeriesIn(e.target.value === "rows" ? "rows" : "columns")
          }
          style={{ width: 190 }}
        >
          <option value="columns">{t(WORKBOOK.seriesInColumns)}</option>
          <option value="rows">{t(WORKBOOK.seriesInRows)}</option>
        </FieldSelect>
      </label>
      <Buttons>
        <button type="button" style={chrome.button} onClick={cancel}>
          {t(CARDS.cancel)}
        </button>
        <button
          type="button"
          data-testid="sheet-chart-insert"
          style={chrome.button}
          disabled={!values.trim()}
          onClick={insert}
        >
          {t(WORKSHEET.insert)}
        </button>
      </Buttons>
    </Card>
  );
}

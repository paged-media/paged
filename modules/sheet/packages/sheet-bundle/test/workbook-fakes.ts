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

// The workbook panel's fake engine and host, shared by its unit spec and its
// DOM test.

import type { BundleHost } from "@paged-media/plugin-api";
import { FALLBACK_WIDGETS } from "@paged-media/plugin-sdk";

import type { SheetEngine } from "../src";

import { fakeBundleHost } from "./fake-host";
import { placementDoors } from "./page-door";

export function fakeEngine(sheetCount = 2): SheetEngine {
  return {
    ...placementDoors(),
    loadXlsx() {},
    saveXlsx: () => new Uint8Array(),
    setCell: () => ({ changed: [] }),
    getCellDisplay: () => "",
    getCellInput: () => "",
    sortRange: () => ({ changed: [], edits: [] }),
    findAll: () => [],
    replaceAll: () => ({ occurrences: 0, changed: [], edits: [], skipped: [] }),
    getRangeLowered: () => ({
      cols: [],
      rows: [],
      rules: { h: [], v: [] },
      merges: [],
    }),
    getRangeStyled: () => ({
      cols: [],
      rows: [],
      rules: { h: [], v: [] },
      merges: [],
    }),
    getRangeValues: () => [],
    paginate: () => [],
    getGridScene: () => null as never,
    setGridSelection() {},
    listSheets: () =>
      Array.from({ length: sheetCount }, (_, id) => ({
        id,
        name: `Sheet${id + 1}`,
        rows: 2,
        cols: 2,
      })),
    listCharts: () => [{ index: 0, kind: "column", title: "", seriesCount: 2 }],
    chartKinds: () => ["column", "line"],
    addChart: () => 0,
    listFreezePanes: () => [],
    listDataValidations: () => [],
    listComments: () => [],
    listFunctions: () => [],
    getChartGeometry: () => ({ widthPt: 0, heightPt: 0, prims: [] }),
    dispose() {},
  } as unknown as SheetEngine;
}

export function fakeHost(features: string[] = []): {
  host: BundleHost;
  opened: string[];
} {
  const opened: string[] = [];
  const host = fakeBundleHost({
    log: { debug() {}, info() {}, warn() {}, error() {} },
    // The contract's widget catalog (the host's NumericField, editor ADR 1216).
    widgets: FALLBACK_WIDGETS,
    // The document doors every host has; nothing here fires them.
    document: {
      onDidChange: () => ({ dispose() {} }),
      onDidOpen: () => ({ dispose() {} }),
    },
    supports: (f: string) => features.includes(f),
    shell: { openPanel: (id: string) => void opened.push(id) },
  });
  return { host, opened };
}

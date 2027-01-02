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

// paged.sheet's commands, the HEADLESS layer: the real bundle on the
// plugin-sdk harness over the REAL canvas engine — real mutations, a real
// table on the page, real document undo. The same scenarios as the unit
// layer (../commands.spec.ts), from ../conformance/scenarios.ts; here they
// also assert what LANDED (the placed table, the in-frame grid, undo taking
// the workbook back).
//
// The sheet engine is a build artifact: without it the suite is skipped and
// says why; REQUIRE_REAL_ENGINE=1 (the CI lane) turns that into a failure.

import {
  afterEach,
  beforeEach,
  describe,
  it,
  setDefaultTimeout,
} from "bun:test";

import { covers } from "@paged-media/test-kit";

import { headlessEnv, type SheetEnv } from "../conformance/env";
import * as G from "../conformance/grid-commands";
import * as S from "../conformance/scenarios";
import { ENGINE_BUILT, WASM } from "../perf/workload";

if (process.env.REQUIRE_REAL_ENGINE === "1" && !ENGINE_BUILT) {
  describe("sheet commands, headless (wasm artifact) — REQUIRED", () => {
    it("FAILS: REQUIRE_REAL_ENGINE=1 but the wasm artifact is missing", () => {
      throw new Error(`REQUIRE_REAL_ENGINE=1 but ${WASM} is missing`);
    });
  });
}

describe.skipIf(!ENGINE_BUILT)(
  `paged.sheet commands on the real engine${ENGINE_BUILT ? "" : " (unavailable: the sheet wasm, bash scripts/build-wasm.sh)"}`,
  () => {
    setDefaultTimeout(60_000);
    let env: SheetEnv;
    beforeEach(async () => {
      env = await headlessEnv();
    });
    afterEach(() => env.dispose());

    it("importXlsx — the picked workbook opens and the panel shows it; the typed command loads bytes and refuses a non-workbook", async () => {
      covers("command:media.paged.sheet.command.importXlsx");
      await S.importXlsx(env);
    });

    it("relink — says when there is nothing to relink; refuses an item that shows no workbook; an earlier workbook's table shows this one", async () => {
      covers("command:media.paged.sheet.command.relink");
      await S.relink(env);
    });

    it("lowerToFrame — places the range as a native table; nothing to place without a workbook", async () => {
      covers("command:media.paged.sheet.command.lowerToFrame");
      await S.lowerToFrame(env);
    });

    it("lowerChartToFrame — a chartless workbook says so; a chart places", async () => {
      covers("command:media.paged.sheet.command.lowerChartToFrame");
      await S.lowerChartToFrame(env);
    });

    it("openGrid — opens the grid panel and touches no document", async () => {
      covers("command:media.paged.sheet.command.openGrid");
      await S.openGrid(env);
    });

    it("showGridInFrame — enters the frame placed last, which shows its cells; names what is missing first", async () => {
      covers("command:media.paged.sheet.command.showGridInFrame");
      await S.showGridInFrame(env);
    });

    it("hideGridInFrame — leaves the entered frame", async () => {
      covers("command:media.paged.sheet.command.hideGridInFrame");
      await S.hideGridInFrame(env);
    });

    it("sortRange — the palette opens the sort options; the typed sort reorders rows, one undo step", async () => {
      covers("command:media.paged.sheet.command.sortRange");
      await S.sortRange(env);
    });

    it("findReplace — the palette opens find; the typed replace counts, honours match case, one undo step", async () => {
      covers("command:media.paged.sheet.command.findReplace");
      await S.findReplace(env);
    });

    it("sheetFromDataset — the palette opens datasets; the typed command seeds a sheet from a published dataset", async () => {
      covers("command:media.paged.sheet.command.sheetFromDataset");
      await S.sheetFromDataset(env);
    });

    it("copySelection — gated on a workbook; copies the selected range as rows and TSV", async () => {
      covers("command:media.paged.sheet.command.copySelection");
      await S.copySelection(env);
    });

    it("pasteSelection — gated on a workbook; pastes at the selection, one journal step", async () => {
      covers("command:media.paged.sheet.command.pasteSelection");
      await S.pasteSelection(env);
    });

    it("styleFromCell — needs a placed cell; mints a cell style from it", async () => {
      covers("command:media.paged.sheet.command.styleFromCell");
      await S.styleFromCell(env);
    });

    it("paginateToChain — gated on a workbook; needs a chain frame; splits the range over the chain", async () => {
      covers("command:media.paged.sheet.command.paginateToChain");
      await S.paginateToChain(env);
    });

    it("newWorkbook — a blank Sheet1 opens in the workbook panel", async () => {
      covers("command:media.paged.sheet.command.newWorkbook");
      await S.newWorkbook(env);
    });

    it("insertRows — gated; refuses without a selection; inserts at the selection and by the typed command", async () => {
      covers("command:media.paged.sheet.command.insertRows");
      await S.structural(env, "insertRows");
    });

    it("deleteRows — gated; refuses without a selection; deletes at the selection and by the typed command", async () => {
      covers("command:media.paged.sheet.command.deleteRows");
      await S.structural(env, "deleteRows");
    });

    it("insertColumns — gated; refuses without a selection; inserts at the selection and by the typed command", async () => {
      covers("command:media.paged.sheet.command.insertColumns");
      await S.structural(env, "insertColumns");
    });

    it("deleteColumns — gated; refuses without a selection; deletes at the selection and by the typed command", async () => {
      covers("command:media.paged.sheet.command.deleteColumns");
      await S.structural(env, "deleteColumns");
    });

    it("addSheet — gated; adds a sheet from the palette and a named one by the typed command", async () => {
      covers("command:media.paged.sheet.command.addSheet");
      await S.addSheet(env);
    });

    it("fillDown — gated; fills the selection down, the journal takes it back; typed on a range", async () => {
      covers("command:media.paged.sheet.command.fillDown");
      await S.fill(env, "fillDown");
    });

    it("fillRight — gated; fills the selection right, the journal takes it back; typed on a range", async () => {
      covers("command:media.paged.sheet.command.fillRight");
      await S.fill(env, "fillRight");
    });

    it("clearCells — gated; clears the selection, the journal takes it back; typed on a range", async () => {
      covers("command:media.paged.sheet.command.clearCells");
      await S.clearCells(env);
    });

    it("findInSheet — gated; the palette opens find; the typed find lists matching cells", async () => {
      covers("command:media.paged.sheet.command.findInSheet");
      await S.findInSheet(env);
    });

    it("findNext — gated; with no search yet there is nothing to repeat", async () => {
      covers("command:media.paged.sheet.command.findNext");
      await S.findNext(env);
    });

    it("publishDataset — publishes a range as a dataset with its header as the schema; refuses a bad name", async () => {
      covers("command:media.paged.sheet.command.publishDataset");
      await S.publishDataset(env);
    });

    it("unpublishDataset — stops publishing; an unknown name answers false", async () => {
      covers("command:media.paged.sheet.command.unpublishDataset");
      await S.unpublishDataset(env);
    });

    it("cutSelection — gated; copies the selection now and empties it when the paste lands, one journal step", async () => {
      covers("command:media.paged.sheet.command.cutSelection");
      await S.cutSelection(env);
    });

    it("formatCells — gated; opens the Sheet properties panel and changes nothing", async () => {
      covers("command:media.paged.sheet.command.formatCells");
      await S.formatCells(env);
    });

    it("pasteSpecial — gated; opens the paste special card; its OK pastes with the options and closes it", async () => {
      covers("command:media.paged.sheet.command.pasteSpecial");
      await S.pasteSpecial(env);
    });

    it("dataValidation — gated; opens the Data validation card on the selection; its OK puts the rule on it", async () => {
      covers("command:media.paged.sheet.command.dataValidation");
      await S.dataValidation(env);
    });

    it("circleInvalid — gated; circles exactly the cells that break their rule, and toggles off", async () => {
      covers("command:media.paged.sheet.command.circleInvalid");
      await S.circleInvalid(env);
    });

    it("toggleFilter — gated; refuses without a selection; filters the region around the cell, and toggles off", async () => {
      covers("command:media.paged.sheet.command.toggleFilter");
      await S.toggleFilter(env);
    });

    it("hideSelection — gated; refuses without a selection; hides the selected rows, the journal takes it back", async () => {
      covers("command:media.paged.sheet.command.hideSelection");
      await S.hideSelection(env, "hideSelection");
    });

    it("unhideSelection — gated; refuses without a selection; shows the hidden rows again, the journal takes it back", async () => {
      covers("command:media.paged.sheet.command.unhideSelection");
      await S.hideSelection(env, "unhideSelection");
    });

    it("groupSelection — gated; refuses without a selection; groups the selected rows, the journal takes it back", async () => {
      covers("command:media.paged.sheet.command.groupSelection");
      await S.groupSelection(env, "groupSelection");
    });

    it("ungroupSelection — gated; refuses without a selection; ungroups the selected rows, the journal takes it back", async () => {
      covers("command:media.paged.sheet.command.ungroupSelection");
      await S.groupSelection(env, "ungroupSelection");
    });

    it("goalSeek — gated; opens the Goal Seek card; its OK solves the changing cell in one journal step", async () => {
      covers("command:media.paged.sheet.command.goalSeek");
      await S.goalSeek(env);
    });

    it("toggleBold — makes the selected cells bold", async () => {
      covers("command:media.paged.sheet.command.toggleBold");
      await G.gridCommand(env, "toggleBold");
    });

    it("toggleItalic — makes the selected cells italic", async () => {
      covers("command:media.paged.sheet.command.toggleItalic");
      await G.gridCommand(env, "toggleItalic");
    });

    it("toggleUnderline — underlines the selected cells", async () => {
      covers("command:media.paged.sheet.command.toggleUnderline");
      await G.gridCommand(env, "toggleUnderline");
    });

    it("mergeSelection — makes one cell of the selection", async () => {
      covers("command:media.paged.sheet.command.mergeSelection");
      await G.gridCommand(env, "mergeSelection");
    });

    it("unmergeSelection — parts a merged cell again", async () => {
      covers("command:media.paged.sheet.command.unmergeSelection");
      await G.gridCommand(env, "unmergeSelection");
    });

    it("toggleFreeze — freezes what is above and left of the active cell", async () => {
      covers("command:media.paged.sheet.command.toggleFreeze");
      await G.gridCommand(env, "toggleFreeze");
    });

    it("nextSheet — shows the next sheet, and stays on the last", async () => {
      covers("command:media.paged.sheet.command.nextSheet");
      await G.gridCommand(env, "nextSheet");
    });

    it("previousSheet — shows the previous sheet, and stays on the first", async () => {
      covers("command:media.paged.sheet.command.previousSheet");
      await G.gridCommand(env, "previousSheet");
    });

    it("calculateNow — calculates a workbook that waits to be asked", async () => {
      covers("command:media.paged.sheet.command.calculateNow");
      await G.gridCommand(env, "calculateNow");
    });

    it("duplicateSheet — copies the sheet on show and shows the copy", async () => {
      covers("command:media.paged.sheet.command.duplicateSheet");
      await G.gridCommand(env, "duplicateSheet");
    });

    it("moveSheetLeft — puts the sheet on show before the one on its left", async () => {
      covers("command:media.paged.sheet.command.moveSheetLeft");
      await G.gridCommand(env, "moveSheetLeft");
    });

    it("moveSheetRight — puts the sheet on show after the one on its right", async () => {
      covers("command:media.paged.sheet.command.moveSheetRight");
      await G.gridCommand(env, "moveSheetRight");
    });

    it("deleteSheet — deletes the sheet on show; the only one stays", async () => {
      covers("command:media.paged.sheet.command.deleteSheet");
      await G.deleteSheet(env);
    });
    // Findings: the behaviour the command should have, failing until the
    // product does it (expected failures; fixing them flips these red).
    it("SHT-1 — importXlsx (typed) rejects bytes that are not a workbook, even with one open", async () => {
      // Fixed: it resolved with the workbook address whether or not the
      // bytes loaded (the command's only check was that an engine
      // existed). Now the load's own answer decides; the open workbook
      // stays.
      await S.importXlsxRefusesGarbage(env);
    });

    it("SHT-2 — findReplace (typed) that matches nothing writes no undo step", async () => {
      // A write whose workbook hash is unchanged writes no version label.
      await S.findReplaceNoMatchWritesNothing(env);
    });
  },
);

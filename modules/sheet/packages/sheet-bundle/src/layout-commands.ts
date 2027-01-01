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

// The typed commands of the workbook's page and files (plan G4): place a
// range, a name or a print area; import delimited text and OpenDocument; the
// formula display. What a placement asks for is checked and resolved by the
// engine (`sheet-file/src/objects/place.rs`, sheet ADR 539). The commands
// that change only the workbook are the object model's (`object-model.ts`).

import type { BundleHost, Disposable } from "@paged-media/plugin-api";

import { command } from "./declared";
import { WORKBOOK_ADDRESS } from "./object-model";
import type { WorkbookSession } from "./session";

/** The arguments of `place`, as the manifest declares them. */
interface PlaceArgs {
  source: "range" | "name" | "printArea";
  ref: string;
  chain?: string;
  repeatHeaderRows: number;
  sizing: "window" | "fixed" | "fit";
  box?: { width: number; height: number };
  view?: { topLeft?: string; lock: boolean };
  print?: { headings: boolean; gridlines: boolean };
}

/** `textFrame:<id>` (what `place` and `lowerToFrame` answer) or a bare id. */
const frameIdOf = (ref: string): string =>
  ref.startsWith("textFrame:") ? ref.slice("textFrame:".length) : ref;

const placed = (ids: readonly string[]) => {
  const frames = ids.map((id) => `textFrame:${id}`);
  return { frame: frames[0]!, frames };
};

export function contributeLayoutCommands(
  host: BundleHost,
  session: WorkbookSession,
): Disposable {
  async function place(args: PlaceArgs) {
    const { ref, chain, repeatHeaderRows, sizing, box, view, print } = args;
    if (!(await session.ensureRestored()))
      throw new Error("no workbook is open");
    // Which sheet and ranges the placement binds; every name is resolved by
    // the engine (a print area of several ranges gives one range per area, in
    // the order it lists them).
    const { sheet, ranges, topLeft } =
      session.state().engine!.objectPlace!(args);
    session.setActiveSheet(sheet);
    session.setRange(ranges[0]!);
    if (chain !== undefined) {
      const frameId = frameIdOf(chain);
      const r = await session.paginateSelection({
        frameId,
        repeatHeaderRows,
        ...(ranges.length > 1 ? { areas: ranges } : {}),
      });
      if (!r.ok) throw new Error(`could not place ${ref}: ${r.message}`);
      return placed([frameId]);
    }
    const one = {
      sizing,
      ...(box ? { boxPt: { widthPt: box.width, heightPt: box.height } } : {}),
      ...(view ? { view: { ...view, ...(topLeft ? { topLeft } : {}) } } : {}),
      ...(print ? { print } : {}),
    };
    // Several ranges: one table each, in order, each in its own frame under
    // the one before; one document write, one undo step.
    const frame = ranges.length > 1 ? null : await session.lowerSelection(one);
    const ids =
      ranges.length > 1
        ? await session.placeAreas(ranges, one)
        : frame && [frame];
    if (!ids) throw new Error(`could not place ${ref}`);
    return placed(ids);
  }

  /** The address of the workbook a file gave; a file that gave none is
   *  refused. */
  const opened = (name: string, what: string) => {
    if (!session.state().engine?.listSheets().length)
      throw new Error(`${name} could not be read as ${what}`);
    return WORKBOOK_ADDRESS;
  };

  return host.contribute.objectModel({
    kinds: [],
    commands: [
      command("place", place),
      // Sheet ADR 543 — after another workbook took the document's place.
      command("relink", async ({ items }: { items?: string[] }) => {
        if (!(await session.ensureRestored()))
          throw new Error("no workbook is open");
        return session.relinkPlacements(items);
      }),
      command(
        "importCsv",
        async ({ text, name }: { text: string; name: string }) => {
          await session.importCsv(text, name);
          return opened(name, "delimited text");
        },
      ),
      // Sheet ADR 521 — files and dialect.
      command(
        "importOds",
        async ({ bytes, name }: { bytes: Uint8Array; name: string }) => {
          await session.importOds(bytes, name);
          return opened(name, "an OpenDocument spreadsheet");
        },
      ),
      command(
        "toggleR1C1",
        async ({ r1c1, lang }: { r1c1?: boolean; lang?: string }) => {
          await session.ensureRestored();
          const now = session.formulaDisplay();
          if (!now) throw new Error("no workbook is open");
          if (!session.setFormulaDisplay({ r1c1: r1c1 ?? !now.r1c1, lang }))
            throw new Error("the engine took no formula display");
          return session.formulaDisplay() ?? now;
        },
      ),
    ],
  });
}

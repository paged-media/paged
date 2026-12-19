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

// PDF ▸ Convert placed PDF to vectors (publish ADR 658; it was Object ▸
// Convert Placed PDF to Vectors, editor ADR 1248): the selected
// placed PDF or Illustrator frame becomes native page items where it is,
// in one undo step. The report goes to the Problems panel (the bundle's
// diagnostics), the failure too.

import { documentStays } from "@paged-media/helpers";
import { defineMessages, t } from "@paged-media/strings";

import type { BundleHost, Disposable } from "@paged-media/plugin-api";

import { convertEligibility } from "./convert-eligibility";
import { convertPlacedToVectors } from "./place";

const M = defineMessages("publish.pdfConvert", {
  title: "Convert Placed PDF to Vectors",
  failed: "Convert placed PDF to vectors: {why}",
});

// The menu's segments stay English (identities); the host shows them
// through these messages. The module's own directory is Plugins ▸ PDF; the
// former segment stays, search reads the row's old path through it.
defineMessages("menu", {
  "Convert Placed PDF to Vectors": "Convert Placed PDF to Vectors",
  PDF: "PDF",
  "Convert placed PDF to vectors": "Convert placed PDF to vectors",
});

export const CONVERT_COMMAND = "media.paged.pdf.command.convertPlaced";
export const CONVERT_MENU_PATH = "PDF/Convert placed PDF to vectors";
/** The diagnostics key the report goes under. */
export const VECTORS_DIAGNOSTICS = "media.paged.pdf.vectors";

/** The command and its entry in the module's PDF menu. */
export function contributeConvertMenu(host: BundleHost): Disposable {
  const subs: Disposable[] = [];
  // Direct Layout 08.11: the row is offered for an eligible frame and says
  // why not for anything else.
  const eligible = convertEligibility(host);
  subs.push(eligible);
  subs.push(
    host.contribute.command({
      id: CONVERT_COMMAND,
      title: t(M.title),
      category: "Object",
      applicability: () => eligible.applicability(),
      onDidChangeApplicability: (listener) => eligible.onDidChange(listener),
      handler: async () => {
        // The problems are those of the document on screen: the report of
        // one left meanwhile is not shown there.
        const stays = documentStays(host);
        const report = (
          problems: Parameters<BundleHost["diagnostics"]["set"]>[1],
        ) => {
          if (stays()) host.diagnostics.set(VECTORS_DIAGNOSTICS, problems);
        };
        try {
          const r = await convertPlacedToVectors(host, {});
          report(
            r.losses
              .filter((l) => l.code !== "colours")
              .map((l) => ({
                severity: "info" as const,
                message: l.message ?? l.code,
                source: CONVERT_COMMAND,
                // The entry itself, for the host's compatibility report
                // (extensions ADR 1107).
                loss: l,
              })),
          );
          return r;
        } catch (err) {
          const why = err instanceof Error ? err.message : String(err);
          report([
            {
              severity: "warning",
              message: t(M.failed, { why }),
              source: CONVERT_COMMAND,
            },
          ]);
          host.log.warn(`${CONVERT_COMMAND}: ${why}`);
          return null;
        }
      },
    }),
  );
  subs.push(
    host.contribute.menu({
      path: CONVERT_MENU_PATH,
      command: CONVERT_COMMAND,
      group: "convert-plugin",
      order: 10,
      formerPaths: ["Object/Convert Placed PDF to Vectors"],
      aliases: ["Pdf"],
    }),
  );
  return {
    dispose() {
      for (const s of subs) s.dispose();
    },
  };
}

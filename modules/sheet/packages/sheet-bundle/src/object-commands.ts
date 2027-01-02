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

// What a worksheet's menus do with charts, pictures and shapes (sheet ADR
// 546): put one in, order them, take one away.

import { documentStays } from "@paged-media/helpers";
import type { BundleHost } from "@paged-media/plugin-api";
import {
  pictureFileTypes,
  pictureFormat,
  pictureFormatOf,
} from "@paged-media/plugin-sdk";

import type { ObjectOrder } from "./engine-drawn";
import { COMMANDS } from "./messages";
import type { WorkbookSession } from "./session";
import type { WorksheetUi } from "./surface/worksheet-ui";

/** The pictures a workbook holds and every program that reads it shows. */
const PICTURES = ["png", "jpg", "gif", "bmp", "tif"].map(pictureFormat);

/** Is the file, by its name or else its type, a picture for a workbook? */
export function isWorkbookPicture(name: string | null, type: string): boolean {
  const format = pictureFormatOf(name ?? "", type);
  return format !== undefined && PICTURES.includes(format);
}

/** What a picture from a file is called on the sheet. */
export const pictureName = (fileName: string) =>
  fileName.replace(/\.[^.]+$/, "");

type Run = () => void | Promise<void>;

/** Each command, what it does, and whether it is offered. */
export function objectCommands(
  host: BundleHost,
  session: WorkbookSession,
  ui: WorksheetUi,
): [id: keyof typeof COMMANDS & string, run: Run, when?: () => boolean][] {
  const chosen = () => session.selectedObject() !== null;
  const order = (to: ObjectOrder): Run => {
    return () => void session.orderObject(to);
  };
  return [
    ["insertChart", () => ui.chart(true)],
    [
      "insertPicture",
      async () => {
        // The picture is for the workbook it was picked in.
        const stays = documentStays(host);
        const [file] = await host.shell.pickFile({
          accept: pictureFileTypes(PICTURES).extensions,
          multiple: false,
        });
        if (file && stays())
          session.addPicture(file.bytes, pictureName(file.name));
      },
      () => host.supports("shell.pickFile@1"),
    ],
    ["nextObject", () => session.nextObject(1)],
    ["deleteObject", () => void session.deleteObject(), chosen],
    ["objectToFront", order("front"), chosen],
    ["objectForward", order("forward"), chosen],
    ["objectBackward", order("backward"), chosen],
    ["objectToBack", order("back"), chosen],
  ];
}

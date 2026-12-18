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

// The picture's and the selection's commands (Direct Layout MN-3, the
// brief's 08.13 and 08.15): on the selected frames that show a picture.
//
//   Fit image / Fill frame  the engine's own fitting (engine ADR 1341,
//                           `paged.fitFrame`): the picture fitted whole /
//                           filling the frame at the frame's reference
//                           point, one undo step per frame.
//   Crop                    the frame's Content level, as a double-click
//                           enters it: the picture moves and scales inside
//                           the frame.
//   Replace image…          a new file for the frame's picture, the frame
//                           and its fitting kept (engine ADR 1308).
//   Explain image / Explain selection   X-Ray on the selection.
//   Edit frame path         the frame's points, as Enter on it.
//   Show in Links           the Links panel with the picture's link picked.
//
// NOT BUILT. Remove picture (empty the frame, keep it): no wire op takes a
// frame's picture away (`placeImage` needs a source, `replaceImageBytes`
// with none clears only the embedded bytes and keeps the link, the image
// element and its transform; `releaseFrom` takes page items, and the
// picture is none). The command is registered so its row stands where the
// brief puts it and says why, greyed, on a picture (ADR 1218; ADR 249 as
// amended 2026-12-18): it never runs.

import {
  DIRECT_SELECT_TOOL_ID,
  lockRefusalOf,
  elementSupportsPathEdit,
  imageContentLevelOf,
  type CommandApplicability,
  type CommandContribution,
  type PagedEditor,
} from "@paged-media/shell";
import type { CanvasClient, ElementId } from "@paged-media/client";
import { t } from "@paged-media/strings";

import { pickLink } from "../../panels/structure/link-focus";
import { M } from "./messages";
import type { TargetCommandDeps } from "./deps";
import {
  HERE,
  disabled,
  live,
  needs,
  panelApplicability,
  pictureFrames,
  showPanel,
  asContributions,
} from "./live";

export const PICTURE_COMMAND_IDS = {
  fitImage: "paged.picture.fitImage",
  fillFrame: "paged.picture.fillFrame",
  crop: "paged.picture.crop",
  replace: "paged.picture.replace",
  explain: "paged.picture.explain",
  editFramePath: "paged.object.editFramePath",
  showInLinks: "paged.links.showInLinks",
  explainSelection: "paged.object.explainSelection",
  removePicture: "paged.picture.remove",
} as const;

const XRAY_PANEL = "paged.xray";
const LINKS_PANEL = "paged.links";

/** The engine's fitting modes the two commands use. */
export type PictureFit = "Proportionally" | "FillProportionally";

/** Fit each frame's picture by `mode` with the engine's fitting (one
 *  undo step per frame). The frames the engine did not fit, with its
 *  words; empty when all fitted. `paged.fitFrame` answers false for a
 *  write the document refused (a locked layer, say), which the script
 *  turns into an error so a refusal is never a silent success. */
export async function fitPictures(
  client: Pick<CanvasClient, "executeScript">,
  frames: readonly { id: ElementId; address: string }[],
  mode: PictureFit,
): Promise<{ id: ElementId; error: string }[]> {
  const refusals: { id: ElementId; error: string }[] = [];
  for (const frame of frames) {
    const reply = await client.executeScript(
      `if (!paged.fitFrame(${JSON.stringify(frame.address)}, ${JSON.stringify(mode)})) throw new Error("the document refused the fit");`,
    );
    if (reply.error) refusals.push({ id: frame.id, error: reply.error });
  }
  return refusals;
}

/** The frames a fit acts on: the ones a Retry names (`{ targets }`), else
 *  the selected frames that show a picture. */
function fitTargets(paged: PagedEditor, payload: unknown): ElementId[] {
  const targets = (payload as { targets?: unknown } | undefined)?.targets;
  return Array.isArray(targets)
    ? (targets as ElementId[])
    : pictureFrames(paged);
}

/** The one selected frame, when it shows a picture. */
function onePicture(state: unknown): ElementId | null {
  const ids = live(state).selection?.elementSelection ?? [];
  const frames = pictureFrames(state);
  return ids.length === 1 && frames.length === 1 ? frames[0]! : null;
}

export function buildPictureCommands(
  deps: TargetCommandDeps,
): CommandContribution[] {
  const anyPicture = (state: unknown): CommandApplicability =>
    needs(state, "document", "noText", "selection") ??
    (pictureFrames(state).length > 0 ? HERE : disabled(t(M.needsPicture)));
  const onePictureHere = (state: unknown): CommandApplicability =>
    needs(state, "document", "noText", "selection") ??
    (onePicture(state) ? HERE : disabled(t(M.needsOnePicture)));
  const inPanel =
    (own: (state: unknown) => CommandApplicability, panelId: string) =>
    (state: unknown): CommandApplicability => {
      const v = own(state);
      return v.state !== "here"
        ? v
        : (panelApplicability(state, panelId) ?? HERE);
    };
  // A refused fit (Direct Layout 22.15) is said as an operation's
  // refusal: what, why (a lock names whose and its remedy), that nothing
  // changed, and Retry on the same frames once they are free.
  const fit =
    (mode: PictureFit, command: string) =>
    async (paged: PagedEditor, payload?: unknown) => {
      deps.clear();
      const frames = fitTargets(paged, payload).map((id) => ({
        id,
        address: deps.addressOf(id),
      }));
      const refused = await fitPictures(paged.client, frames, mode);
      if (refused.length === 0) return;
      const lock = deps.refuse
        ? await lockRefusalOf(paged.client, refused[0]!.id)
        : null;
      if (!lock || !deps.refuse) {
        for (const r of refused) deps.report("error", r.error);
        return;
      }
      const action = t(mode === "Proportionally" ? M.fitAction : M.fillAction);
      const targets = refused.map((r) => r.id);
      deps.refuse({
        action,
        outcome: "blocked",
        reason: lock.reason,
        document: "unchanged",
        ...(lock.remedy ? { remedy: lock.remedy } : {}),
        detail: refused.map((r) => r.error).join("\n"),
        source: "paged.picture",
        key: `paged.picture|${command}`,
        retry: { command, args: { targets }, targets },
      });
    };
  return asContributions([
    {
      id: PICTURE_COMMAND_IDS.fitImage,
      title: t(M.fitImage),
      category: "Object",
      applicability: anyPicture,
      handler: fit("Proportionally", PICTURE_COMMAND_IDS.fitImage),
    },
    {
      id: PICTURE_COMMAND_IDS.fillFrame,
      title: t(M.fillFrame),
      category: "Object",
      applicability: anyPicture,
      handler: fit("FillProportionally", PICTURE_COMMAND_IDS.fillFrame),
    },
    {
      id: PICTURE_COMMAND_IDS.crop,
      title: t(M.crop),
      category: "Object",
      applicability: (state: unknown) =>
        needs(state, "outsideContext") ?? onePictureHere(state),
      handler: async (paged: PagedEditor) => {
        const frame = onePicture(paged);
        if (frame) await imageContentLevelOf(paged.scope).enter(frame);
      },
    },
    {
      id: PICTURE_COMMAND_IDS.replace,
      title: t(M.replaceImage),
      category: "Object",
      applicability: onePictureHere,
      handler: async (paged: PagedEditor) => {
        const frame = onePicture(paged);
        if (frame && deps.replacePicture)
          await deps.replacePicture(paged, String(frame.id));
      },
    },
    {
      id: PICTURE_COMMAND_IDS.explain,
      title: t(M.explainImage),
      category: "Object",
      applicability: inPanel(onePictureHere, XRAY_PANEL),
      handler: (paged: PagedEditor) => showPanel(paged, XRAY_PANEL),
    },
    {
      id: PICTURE_COMMAND_IDS.editFramePath,
      title: t(M.editFramePath),
      category: "Object",
      applicability: (state: unknown): CommandApplicability => {
        const unmet = needs(
          state,
          "document",
          "outsideContext",
          "noText",
          "noPathEdit",
          "selection",
        );
        if (unmet) return unmet;
        const ids = live(state).selection?.elementSelection ?? [];
        return ids.length === 1 && elementSupportsPathEdit(ids[0])
          ? HERE
          : disabled(t(M.needsPathFrame));
      },
      handler: (paged: PagedEditor) => {
        // The points are edited under Selection (Direct Selection edits
        // them already); another tool would leave the mode at once.
        const base = paged.tool.toolState.base;
        if (base !== "select" && base !== DIRECT_SELECT_TOOL_ID)
          paged.tool.setBaseTool("select");
        paged.selection.setPathEditMode(true);
      },
    },
    {
      id: PICTURE_COMMAND_IDS.showInLinks,
      title: t(M.showInLinks),
      category: "Object",
      applicability: inPanel(onePictureHere, LINKS_PANEL),
      handler: async (paged: PagedEditor) => {
        const frame = onePicture(paged);
        if (!frame) return;
        pickLink(paged.scope, String(frame.id));
        await showPanel(paged, LINKS_PANEL);
      },
    },
    {
      // On a picture it says why it waits; elsewhere what to select.
      id: PICTURE_COMMAND_IDS.removePicture,
      title: t(M.removePicture),
      category: "Object",
      applicability: (state: unknown): CommandApplicability => {
        const v = onePictureHere(state);
        return v.state !== "here" ? v : disabled(t(M.removeWaits));
      },
      handler: () => {
        deps.report("info", t(M.removeWaits));
      },
    },
    {
      id: PICTURE_COMMAND_IDS.explainSelection,
      title: t(M.explainSelection),
      category: "Object",
      applicability: (state: unknown) =>
        needs(state, "document", "noText", "selection") ??
        panelApplicability(state, XRAY_PANEL) ??
        HERE,
      handler: (paged: PagedEditor) => showPanel(paged, XRAY_PANEL),
    },
  ]);
}

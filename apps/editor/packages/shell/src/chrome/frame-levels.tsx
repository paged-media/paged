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

// The Frame · Content · Edit levels (editor ADR 1215; the UX strategy's
// §3.2; UXI-CTX-013): a compact segmented control the control bar's target
// shows (control-bar/BarTarget.tsx) for the selected frame, or the frame
// the active context was entered on:
// which level is being edited, and a press to change it. Shown only for a
// frame that has more than one level (a picture frame; content a module
// owns). Going up leaves the levels above through the exit resolver
// (ADR 1214); going down enters the level — "Edit image" is D-05's
// explicit action. It sits in a bar of fixed height, so it never moves
// the page (UXI-CTX-008).
//
// Direct Layout 07.08 (editor ADR 1256): each level says what it changes
// (Frame: page position, size and stroke; Content: scale and crop inside
// the frame; Edit image: pixels, masks and adjustment layers), and a
// picture frame names its original link beside the levels, so the choice
// is made knowing which file it is.

import { useStrings } from "@paged-media/strings";
import type { ElementId, LinkSummary } from "@paged-media/client";

import { useCollection } from "../catalog/use-collection";
import { useEditContextStack } from "../state/edit-context-stack";
import { useEditContextEntry } from "../state/use-edit-context-entry";
import { useRegistries } from "../state/registries-context";
import { useRegistryView } from "../state/live";
import { useSelection } from "../state/selection-context";
import { useSelectionObjectType } from "../state/use-selection-object-type";
import {
  currentFrameLevel,
  frameLevelDepth,
  frameLevels,
  imageEditorOf,
  type FrameLevel,
} from "../state/frame-content";
import { FRAME_CONTENT } from "./messages";

function sameElement(a: ElementId, b: ElementId): boolean {
  const x = a as unknown as { kind?: string; id?: unknown };
  const y = b as unknown as { kind?: string; id?: unknown };
  return x.kind === y.kind && String(x.id) === String(y.id);
}

/** The levels of the frame in hand, or null when it has only the one. */
export interface FrameLevelsView {
  readonly label: string;
  readonly current: string;
  readonly levels: ReadonlyArray<{
    readonly level: FrameLevel;
    readonly hint: string;
    readonly go: () => void;
  }>;
  /** A picture frame's original link is named beside them. */
  readonly pictureOf: ElementId | null;
}

/** The levels of the selected frame, or of the frame the active context was
 *  entered on. Needs an engine client. */
export function useFrameLevels(): FrameLevelsView | null {
  const strings = useStrings();
  const contexts = useEditContextStack();
  const { elementSelection, elementGeometry } = useSelection();
  const registries = useRegistries();
  const editContexts = useRegistryView(registries.editContexts);
  const owned = useSelectionObjectType();
  const { enterFrameLevel } = useEditContextEntry();

  const frame =
    contexts.active?.scopeRoot ??
    (elementSelection.length === 1 ? elementSelection[0]! : null);
  if (!frame) return null;
  const geometry = elementGeometry.find((g) => sameElement(g.id, frame));
  const imageEditor = imageEditorOf(editContexts.list());
  const ownerContext = owned?.editContext ?? null;
  const owner =
    ownerContext && ownerContext.type !== imageEditor?.type
      ? ownerContext
      : null;
  const levels = frameLevels({
    hasImage: geometry?.hasImage === true,
    imageEditor,
    owner,
  });
  if (levels.length < 2) return null;
  const current = currentFrameLevel(levels, contexts.stack, frame);
  const currentIndex = levels.findIndex((l) => l.id === current);

  const go = (level: FrameLevel, index: number) => {
    if (index === currentIndex) return;
    if (index < currentIndex) {
      // Up: leave the frame's levels above `level`. A level that was
      // skipped on the way down (Edit image entered from the frame) is
      // entered once the ones above it have left.
      const start = frameLevelDepth(contexts.stack, frame);
      if (level.id === "frame") {
        void contexts.leaveTo(start, "breadcrumb");
        return;
      }
      const at = contexts.stack.findIndex(
        (f, i) => i >= start && f.type === level.contextType,
      );
      if (at >= 0) {
        void contexts.leaveTo(at + 1, "breadcrumb");
        return;
      }
      void contexts.leaveTo(start, "breadcrumb").then((left) => {
        if (left) void enterFrameLevel(frame, level.id, null);
      });
      return;
    }
    void enterFrameLevel(frame, level.id, owner ? level.contextType : null);
  };

  const hintOf = (level: FrameLevel): string =>
    strings.t(
      level.id === "frame"
        ? FRAME_CONTENT.frameHint
        : level.id === "content"
          ? FRAME_CONTENT.contentHint
          : owner
            ? FRAME_CONTENT.editOwnedHint
            : FRAME_CONTENT.editImageHint,
    );

  return {
    label: strings.t(FRAME_CONTENT.label),
    current,
    levels: levels.map((level, i) => ({
      level,
      hint: hintOf(level),
      go: () => go(level, i),
    })),
    pictureOf: geometry?.hasImage === true ? frame : null,
  };
}

/** The levels as joined choices, the picture's link after them. */
export function FrameLevelSwitch({ view }: { view: FrameLevelsView }) {
  return (
    <>
      <div
        role="radiogroup"
        aria-label={view.label}
        data-frame-levels=""
        data-frame-level-current={view.current}
        className="pg-bar-segments"
      >
        {view.levels.map(({ level, hint, go }) => (
          <button
            key={level.id}
            type="button"
            role="radio"
            aria-checked={level.id === view.current}
            aria-description={hint}
            title={`${level.label} · ${hint}`}
            data-frame-level={level.id}
            data-frame-level-hint={hint}
            data-active={level.id === view.current ? "true" : undefined}
            onClick={go}
          >
            {level.label}
          </button>
        ))}
      </div>
      {view.pictureOf ? <OriginalLink frame={view.pictureOf} /> : null}
    </>
  );
}

/** The picture's original link, by file name (Direct Layout 07.08). */
function OriginalLink({ frame }: { frame: ElementId }) {
  const strings = useStrings();
  const links = useCollection<LinkSummary>("links");
  const id = String((frame as unknown as { id?: unknown }).id ?? "");
  const link = links?.find((l) => l.hostSelfId === id) ?? null;
  if (!link?.uri) return null;
  // A picture whose bytes are the document's own has no file to name; its
  // `inline:` address is the engine's (the Links panel names it by its frame).
  if (link.uri.startsWith("inline:"))
    return (
      <span className="pg-bar-note" data-frame-link="inline" style={linkStyle}>
        {strings.t(FRAME_CONTENT.embeddedPicture)}
      </span>
    );
  const name = fileNameOf(link.uri);
  return (
    <span
      className="pg-bar-note"
      data-frame-link={link.uri}
      title={strings.t(FRAME_CONTENT.originalLink, { name: link.uri })}
      style={linkStyle}
    >
      {strings.t(FRAME_CONTENT.originalLink, { name })}
    </span>
  );
}

/** The last segment of a link's path or URL, decoded where it can be. */
export function fileNameOf(uri: string): string {
  const path = uri.replace(/[?#].*$/, "").replace(/[\\/]+$/, "");
  const last = path.split(/[\\/]/).pop() ?? path;
  try {
    return decodeURIComponent(last) || uri;
  } catch {
    return last || uri;
  }
}

const linkStyle: React.CSSProperties = {
  flexShrink: 1,
  minWidth: 0,
  maxWidth: 180,
  overflow: "hidden",
  textOverflow: "ellipsis",
};

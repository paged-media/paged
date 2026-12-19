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

// The Content workspace's bar (Direct Layout 09.58, 09.59): story choice
// and style management before a caret exists, and with one the Direct
// Layout text bar as it is plus the story's fit. Its controls apply in the
// Content workspace's context, which the bar resolves after the
// selection's (`paged.layout.mode:content`), so a caret keeps the text
// bar's fields, order and pins, and a picture selected offers no type
// setting: the type fields apply only to a caret or a range.
//
// Before a caret, ahead of the selection's groups:
//   Story       Choose story… (the Stories list); with one text frame
//               selected, Edit <its story>
//   Browse      the document's stories, counted
//   Find        Search text (Edit ▸ Find)
//   Manage      Styles (Paragraph styles)
// and after them:
//   Navigation  the story before or after, its first frame shown
//   View        Focus (the Focus workspace)
// With a caret or a range, after the text bar's groups:
//   Story       whether the story fits, and the page it runs over on

import type { StorySummary } from "@paged-media/client";
import type { ControlAvailability } from "@paged-media/plugin-api";
import {
  FOCUS_WORKSPACE_COMMAND,
  useCamera,
  useCanvasClient,
  useCockpitActions,
  useCollection,
  useContentSelection,
  useDocument,
  useEditorScope,
  useRegistries,
  useSelection,
} from "@paged-media/shell";
import { BAR_CONTEXT, modeContext } from "@paged-media/shell/control-bar-ui";
import { t, useStrings } from "@paged-media/strings";

import { revealFrame } from "../../panels/structure/story-reveal";
import { useAnimatedCamera } from "../../ui/useAnimatedCamera";
import { BarButton, BarReadout } from "../contexts/kit";
import { barContribution, type BarContribution } from "../contexts/types";
import { MODE_BAR as M } from "./messages";

const CONTENT = modeContext("content");
const STORIES_PANEL = "paged.stories";
const PARAGRAPH_STYLES_PANEL = "paged.paragraph-styles";
const FIND_COMMAND = "paged.edit.find";

/** A story's name on the bar: its first words, cut at a word. */
export function storyName(story: StorySummary | undefined): string | null {
  const words = story?.excerpt?.trim().replace(/…$/, "").trim();
  if (!words) return null;
  if (words.length <= 24) return words;
  const cut = words.slice(0, 24);
  const space = cut.lastIndexOf(" ");
  return `${space > 8 ? cut.slice(0, space) : cut}…`;
}

/** The story a text frame is a frame of. */
export function storyOfFrame(
  stories: readonly StorySummary[],
  frameId: string,
): StorySummary | undefined {
  return stories.find((s) => s.frames?.includes(frameId));
}

/** Where a story runs over: the last page it is on. */
export function oversetPage(
  story: StorySummary,
  pageName: (page: string) => string,
): string | null {
  if (!story.overset) return null;
  const last = story.pages?.at(-1);
  return last ? pageName(last) : null;
}

/** The stories with a frame, in the document's order. */
const placed = (stories: readonly StorySummary[] | null) =>
  (stories ?? []).filter((s) => (s.frames?.length ?? 0) > 0);

/** The one text frame selected, by its id; null otherwise. */
function useSelectedTextFrame(): string | null {
  const { elementSelection } = useSelection();
  if (elementSelection.length !== 1) return null;
  const only = elementSelection[0] as unknown as {
    kind?: string;
    id?: unknown;
  };
  return only.kind === "textFrame" ? String(only.id) : null;
}

function StoryFit() {
  const strings = useStrings();
  const stories = useCollection<StorySummary>("stories");
  const pages = useCollection<{ selfId: string; name?: string; index: number }>(
    "pages",
  );
  const { contentSelection } = useContentSelection();
  // The story's fit, as the last composition left it.
  const story = contentSelection
    ? stories?.find((s) => s.selfId === contentSelection.storyId)
    : undefined;
  const pageName = (id: string) => {
    const p = pages?.find((x) => x.selfId === id);
    return p?.name ?? String((p?.index ?? 0) + 1);
  };
  const over = story ? oversetPage(story, pageName) : null;
  const fit = !story ? "unknown" : story.overset ? "overset" : "fits";
  return (
    <BarReadout
      testId="content-story-fit"
      title={
        fit === "overset"
          ? over
            ? strings.t(M.oversetTitle, { page: over })
            : strings.t(M.overset)
          : undefined
      }
    >
      <span data-story-fit={fit}>
        {fit === "unknown"
          ? "—"
          : fit === "fits"
            ? strings.t(M.fits)
            : over
              ? strings.t(M.oversetOn, { page: over })
              : strings.t(M.overset)}
      </span>
    </BarReadout>
  );
}

function ChooseStory() {
  const strings = useStrings();
  const stories = useCollection<StorySummary>("stories");
  const { setContentSelection } = useContentSelection();
  const frame = useSelectedTextFrame();
  const actions = useCockpitActions();
  const selected = frame ? storyOfFrame(stories ?? [], frame) : undefined;
  if (selected) {
    const name = storyName(selected) ?? strings.t(M.thisStory);
    return (
      <BarButton
        testId="content-edit-story"
        title={strings.t(M.editStoryTitle, { name })}
        onClick={() =>
          setContentSelection({ storyId: selected.selfId, start: 0, end: 0 })
        }
      >
        {strings.t(M.editStory, { name })}
      </BarButton>
    );
  }
  return (
    <BarButton
      testId="content-choose-story"
      title={strings.t(M.chooseStoryTitle)}
      disabled={!actions.openPanel}
      onClick={() => actions.openPanel?.(STORIES_PANEL)}
    >
      {strings.t(M.chooseStory)}
    </BarButton>
  );
}

function StoryCount() {
  const strings = useStrings();
  const stories = useCollection<StorySummary>("stories");
  return (
    <BarReadout testId="content-story-count">
      {stories === null
        ? "—"
        : strings.t(M.storyCount, { count: placed(stories).length })}
    </BarReadout>
  );
}

function FindText() {
  const strings = useStrings();
  const registries = useRegistries();
  return (
    <BarButton
      testId="content-find"
      title={strings.t(M.searchTextTitle)}
      onClick={() => void registries.commands.invoke(FIND_COMMAND)}
    >
      {strings.t(M.searchText)}
    </BarButton>
  );
}

function ManageStyles() {
  const strings = useStrings();
  const actions = useCockpitActions();
  return (
    <BarButton
      testId="content-styles"
      title={strings.t(M.stylesTitle)}
      disabled={!actions.openPanel}
      onClick={() => actions.openPanel?.(PARAGRAPH_STYLES_PANEL)}
    >
      {strings.t(M.styles)}
    </BarButton>
  );
}

function StoryArrows() {
  const strings = useStrings();
  const stories = placed(useCollection<StorySummary>("stories"));
  const frame = useSelectedTextFrame();
  const client = useCanvasClient();
  const { handle } = useDocument();
  const { camera, setCamera, viewportSize } = useCamera();
  const animateCamera = useAnimatedCamera(camera, setCamera);
  const { setElementSelection, setElementGeometry } = useSelection();
  const scope = useEditorScope();
  const current = frame
    ? stories.findIndex((s) => s.frames?.includes(frame))
    : -1;
  const go = (step: 1 | -1) => {
    if (stories.length === 0) return;
    const at =
      current < 0
        ? step > 0
          ? 0
          : stories.length - 1
        : (current + step + stories.length) % stories.length;
    const first = stories[at]!.frames?.[0];
    if (!first) return;
    void revealFrame(
      {
        scope,
        client,
        handle,
        viewportSize,
        setElementSelection,
        setElementGeometry,
        animateCamera,
      },
      first,
    );
  };
  return (
    <span style={{ display: "inline-flex", gap: 2 }}>
      <BarButton
        testId="content-previous-story"
        title={strings.t(M.previousStory)}
        disabled={stories.length === 0}
        onClick={() => go(-1)}
      >
        ‹
      </BarButton>
      <BarButton
        testId="content-next-story"
        title={strings.t(M.nextStory)}
        disabled={stories.length === 0}
        onClick={() => go(1)}
      >
        ›
      </BarButton>
    </span>
  );
}

function FocusView() {
  const strings = useStrings();
  const registries = useRegistries();
  return (
    <BarButton
      testId="content-focus"
      title={strings.t(M.focusTitle)}
      onClick={() => void registries.commands.invoke(FOCUS_WORKSPACE_COMMAND)}
    >
      {strings.t(M.focus)}
    </BarButton>
  );
}

/** Whether the bar is for a caret, a range or a cell. */
const inText = (contexts: readonly string[]) =>
  contexts.includes(BAR_CONTEXT.text) || contexts.includes(BAR_CONTEXT.cell);

/** Offered before a caret exists; a caret's bar is the text bar's. */
const beforeCaret = {
  availability: ({
    contexts,
  }: {
    contexts: readonly string[];
  }): ControlAvailability =>
    inText(contexts)
      ? { available: false, reason: t(M.withoutCaret) }
      : { available: true },
};

/** Offered with a caret or a range. */
const withCaret = {
  availability: ({
    contexts,
  }: {
    contexts: readonly string[];
  }): ControlAvailability =>
    inText(contexts)
      ? { available: true }
      : { available: false, reason: t(M.withCaret) },
};

export function contentModeContribution(): BarContribution {
  const { g, c } = barContribution();
  const at = [CONTENT];
  return {
    groups: [
      // Before a caret: story choice and style management come first,
      // ahead of the selection's groups (09.58).
      g("content.choose", t(M.story), at, 1, {
        priority: 85,
        collapse: "label",
      }),
      g("content.browse", t(M.browse), at, 2, { priority: 60 }),
      g("content.find", t(M.find), at, 3, { priority: 65 }),
      g("content.manage", t(M.manage), at, 4, { priority: 75 }),
      g("content.navigation", t(M.navigation), at, 200, { priority: 22 }),
      g("content.view", t(M.view), at, 210, { priority: 20 }),
      // With a caret: the text bar's groups (10–80) as they are, then the
      // story's fit (09.59).
      g("content.story", t(M.story), at, 95, {
        priority: 85,
        collapse: "label",
      }),
    ],
    controls: [
      c("content.choose", "content.choose", t(M.story), at, {
        render: ChooseStory,
        minWidth: 110,
        aliases: [t(M.chooseStory)],
        ...beforeCaret,
      }),
      c("content.browse", "content.browse", t(M.browse), at, {
        render: StoryCount,
        minWidth: 72,
        ...beforeCaret,
      }),
      c("content.find", "content.find", t(M.find), at, {
        render: FindText,
        command: FIND_COMMAND,
        minWidth: 88,
        ...beforeCaret,
      }),
      c("content.manage", "content.manage", t(M.manage), at, {
        render: ManageStyles,
        minWidth: 56,
        ...beforeCaret,
      }),
      c("content.navigation", "content.navigation", t(M.navigation), at, {
        render: StoryArrows,
        minWidth: 60,
        ...beforeCaret,
      }),
      c("content.view", "content.view", t(M.view), at, {
        render: FocusView,
        command: FOCUS_WORKSPACE_COMMAND,
        minWidth: 56,
        ...beforeCaret,
      }),
      c("content.story", "content.story", t(M.storyFit), at, {
        render: StoryFit,
        minWidth: 80,
        aliases: [t(M.fits), t(M.overset)],
        ...withCaret,
      }),
    ],
  };
}

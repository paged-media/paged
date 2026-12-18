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

// One story in the Stories panel (Direct Layout 15.02, 17.12, and the host
// side of 26.06), in place of the list; loaded on demand.
//
//   · Reading order: each frame of the thread, a tab stop that selects it
//     and brings it into view, with its ordinal, its page by its printed
//     folio, and where the text goes next ("Feeds 2", the last one
//     "Overset" or "End").
//   · Last frame, and when the story runs past it: how many words, the
//     warning that they will be missing from print, Show overflow (the
//     hidden ending, as the engine would set it in the last frame were it
//     open-ended: Explain's `oversetPreview`), and Continue here — thread
//     the story on into the empty text frame selected (`linkFrames`, one
//     undo step), offered only when there is one.
//   · Read story: the Story view (the doc module's), when this build has it.
//   · The story's status (17.12): fit, language and reflow, with the
//     stored page allowance (`StoryStatus`, compact: the chain is above).
//   · Back: the list as it was (the panel keeps its filter, search and
//     scroll), the focus on this story's row; or, for a story revealed
//     from the document map's Structure, that view as it was (15.04).

import { useEffect, useRef, useState } from "react";

import {
  useCanvasClient,
  useCollection,
  useContentSelection,
  useRegistries,
  useRegistryView,
  useSelection,
} from "@paged-media/shell";
import type { ElementId, Mutation, StorySummary } from "@paged-media/client";
import { defineMessages, useStrings } from "@paged-media/strings";

import { wordsFrom } from "../../ui/story-text";
import { StoryStatus } from "../type/story-status";
import type { StoryFacts } from "./story-facts";
import { revealFrame, type RevealDeps } from "./story-reveal";

const M = defineMessages("app.storyDetail", {
  back: "Stories",
  backTitle: "Back to the list of stories",
  /** Back to the view a story was revealed from (the document map's
   *  Structure). */
  backTo: "Back to {view}",
  readingOrder: "Reading order",
  frame: "Frame",
  page: "Page",
  link: "Link",
  frameName: "Frame {n}, page {page}",
  pasteboard: "Pasteboard",
  feeds: "Feeds {n}",
  end: "End",
  overset: "Overset",
  lastFrame: "Last frame",
  onPage: "p. {page}",
  unplaced: "This story is in no frame: its text shows nowhere.",
  missing: "The overset words will be missing from print.",
  showOverflow: "Show overflow",
  hideOverflow: "Hide overflow",
  overflowReading: "Reading the hidden ending…",
  continueHere: "Continue here",
  continueTitle:
    "Thread the story on into the empty text frame selected on the canvas",
  continueNone: "Select an empty text frame to continue the story there.",
  readStory: "Read story",
  counts:
    "{words, plural, one {# word} other {# words}} · {paragraphs, plural, one {# paragraph} other {# paragraphs}}",
});

/** The doc module's Story view command (a soft link: absent in a build
 *  without the doc module, and Read story is not offered). */
const STORY_VIEW_COMMAND = "media.paged.doc.command.storyView";

/** The empty text frame the selection names, if that is all it names:
 *  where Continue here can thread the story on. */
function useContinueTarget(storyFrames: readonly string[]): string | null {
  const { elementSelection, elementGeometry } = useSelection();
  const stories = useCollection<StorySummary>("stories");
  if (elementSelection.length !== 1) return null;
  const only = elementSelection[0]!;
  if (only.kind !== "textFrame") return null;
  const frameId = String((only as { id?: unknown }).id);
  if (storyFrames.includes(frameId)) return null;
  const storyId = elementGeometry.find(
    (g) => String((g.id as { id?: unknown }).id) === frameId,
  )?.storyId;
  const story = stories?.find((s) => s.selfId === storyId);
  return story && story.characterCount === 0 ? frameId : null;
}

/** The hidden ending of the story whose last frame is `frameId`. */
function useOverflowPreview(frameId: string | null, open: boolean) {
  const client = useCanvasClient();
  const [lines, setLines] = useState<{
    frameId: string;
    lines: string[];
  } | null>(null);
  useEffect(() => {
    if (!open || !frameId) return;
    let live = true;
    void client
      .explain({ kind: "textFrame", id: frameId } as ElementId, {
        aspect: "overset",
      })
      .then(
        (x) => {
          if (live) setLines({ frameId, lines: x.flow?.oversetPreview ?? [] });
        },
        () => {
          if (live) setLines({ frameId, lines: [] });
        },
      );
    return () => {
      live = false;
    };
  }, [client, frameId, open]);
  return lines && lines.frameId === frameId ? lines.lines : null;
}

export function StoryDetail(props: {
  story: StorySummary;
  facts: StoryFacts | undefined;
  /** The story's name in the list (its opening words). */
  title: string;
  /** Its line in the list ("pp. 6–9 · 4 frames · 23 words overset"). */
  line: string;
  reveal: RevealDeps;
  onBack: () => void;
  /** The view Back returns to, when it is not the list of stories. */
  backTo?: string;
}) {
  const strings = useStrings();
  const client = useCanvasClient();
  const registries = useRegistries();
  const commands = useRegistryView(registries.commands);
  const { setContentSelection } = useContentSelection();
  const { story, facts } = props;
  const frames = facts?.frames ?? [];
  const last = frames[frames.length - 1] ?? null;
  const [overflowOpen, setOverflowOpen] = useState(false);
  const overflow = useOverflowPreview(
    story.overset ? (last?.frameId ?? null) : null,
    overflowOpen,
  );
  const target = useContinueTarget(frames.map((f) => f.frameId));
  const canRead = commands.get(STORY_VIEW_COMMAND) !== undefined;

  // The detail takes the focus (its Back button) as it opens.
  const backRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    backRef.current?.focus();
  }, []);

  const continueHere = () => {
    if (!last || !target) return;
    void client
      .mutate({
        op: "linkFrames",
        args: { from: last.frameId, to: target },
      } as Mutation)
      .catch(() => {});
  };

  const readStory = () => {
    setContentSelection({ storyId: story.selfId, start: 0, end: 0 });
    void registries.commands.invoke(STORY_VIEW_COMMAND);
  };

  const words = facts?.text != null ? wordsFrom(facts.text, 0) : null;

  return (
    <div
      className="flex flex-col gap-3 px-3 py-2"
      data-story-detail={story.selfId}
    >
      <div className="flex items-center gap-2">
        <button
          ref={backRef}
          type="button"
          data-story-back=""
          title={
            props.backTo
              ? strings.t(M.backTo, { view: props.backTo })
              : strings.t(M.backTitle)
          }
          className="pg-ui-xs rounded border border-input px-2 py-0.5"
          onClick={props.onBack}
        >
          ‹ {props.backTo ?? strings.t(M.back)}
        </button>
      </div>
      <div>
        <h3 className="m-0 text-sm font-semibold" data-story-title="">
          {props.title}
        </h3>
        <p className="pg-ui-xs m-0 text-muted-foreground" data-story-line="">
          {props.line}
        </p>
        {words !== null ? (
          <p
            className="pg-ui-xs m-0 text-muted-foreground"
            data-story-counts=""
          >
            {strings.t(M.counts, {
              words,
              paragraphs: story.paragraphCount,
            })}
          </p>
        ) : null}
      </div>

      {frames.length === 0 ? (
        <p className="pg-ui-xs m-0" data-story-unplaced="">
          {strings.t(M.unplaced)}
        </p>
      ) : (
        <section aria-label={strings.t(M.readingOrder)}>
          <div className="pg-label mb-1">{strings.t(M.readingOrder)}</div>
          <table className="w-full text-xs" data-story-reading-order="">
            <thead>
              <tr className="text-left text-muted-foreground">
                <th className="font-normal">{strings.t(M.frame)}</th>
                <th className="font-normal">{strings.t(M.page)}</th>
                <th className="font-normal">{strings.t(M.link)}</th>
              </tr>
            </thead>
            <tbody>
              {frames.map((f, i) => {
                const folio = f.folio ?? strings.t(M.pasteboard);
                const isLast = i === frames.length - 1;
                return (
                  <tr key={f.frameId} data-story-frame={i + 1}>
                    <td>
                      <button
                        type="button"
                        className="rounded border border-input px-1.5"
                        aria-label={strings.t(M.frameName, {
                          n: i + 1,
                          page: folio,
                        })}
                        data-story-frame-go={f.frameId}
                        onClick={() =>
                          void revealFrame(props.reveal, f.frameId)
                        }
                      >
                        {i + 1}
                      </button>
                    </td>
                    <td className="pg-value">{folio}</td>
                    <td>
                      {!isLast
                        ? strings.t(M.feeds, { n: i + 2 })
                        : story.overset
                          ? strings.t(M.overset)
                          : strings.t(M.end)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {last ? (
            <div
              className="mt-1 flex items-baseline justify-between gap-3"
              data-story-last-frame=""
            >
              <span className="pg-label">{strings.t(M.lastFrame)}</span>
              <span className="pg-mono-meta">
                {strings.t(M.onPage, {
                  page: last.folio ?? strings.t(M.pasteboard),
                })}
              </span>
            </div>
          ) : null}
        </section>
      )}

      {story.overset && (
        <div className="flex flex-col gap-1.5" data-story-overflow="">
          <p
            role="status"
            className="pg-ui-xs m-0"
            style={{ color: "var(--status-error)" }}
          >
            {strings.t(M.missing)}
          </p>
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              className="pg-ui-xs rounded border border-input px-2 py-1"
              aria-expanded={overflowOpen}
              data-story-show-overflow=""
              disabled={!last}
              onClick={() => setOverflowOpen(!overflowOpen)}
            >
              {strings.t(overflowOpen ? M.hideOverflow : M.showOverflow)}
            </button>
            <span title={target ? undefined : strings.t(M.continueNone)}>
              <button
                type="button"
                className="pg-ui-xs rounded border border-input px-2 py-1"
                title={strings.t(M.continueTitle)}
                data-story-continue=""
                disabled={!target || !last}
                onClick={continueHere}
              >
                {strings.t(M.continueHere)}
              </button>
            </span>
          </div>
          {overflowOpen && (
            <blockquote
              className="pg-ui-xs m-0 border-l-2 border-input pl-2"
              data-story-overflow-text=""
            >
              {overflow === null
                ? strings.t(M.overflowReading)
                : overflow.join("\n") ||
                  (facts?.text && facts.oversetFrom !== null
                    ? facts.text.slice(facts.oversetFrom)
                    : "")}
            </blockquote>
          )}
          {!target ? (
            <p
              className="pg-ui-xs m-0 text-muted-foreground"
              data-story-continue-hint=""
            >
              {strings.t(M.continueNone)}
            </p>
          ) : null}
        </div>
      )}

      {canRead && (
        <div>
          <button
            type="button"
            className="pg-ui-xs rounded border border-input px-2 py-1"
            data-story-read=""
            onClick={readStory}
          >
            {strings.t(M.readStory)}
          </button>
        </div>
      )}

      <div className="-mx-3 border-t border-input">
        <StoryStatus storyId={story.selfId} compact />
      </div>
    </div>
  );
}

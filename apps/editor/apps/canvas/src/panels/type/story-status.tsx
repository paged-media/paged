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

// Story status (the Direct Layout brief's 17.12, Story → Fit): the
// selected story's live fit and chain, read from the engine on every
// change to the document.
//
//   · Fit: whether the story fits its chain, or how many characters run
//     past the last frame (Explain's `FlowFacts`).
//   · Chain: the frames it runs through, and the page of the final one.
//   · Language: the story's language, or Mixed.
//   · Show last port: selects the chain's final frame and brings it into
//     view; the story stays the one shown (the frame is its own).
//   · Page growth: only the explicit Add pages switch turns automatic
//     reflow on. "Allow up to N extra pages" is a stored preference of its
//     own (`paged.storyReflow.allowance`, editor ADR 1248, the brief's
//     17.12): it can be set while reflow is off, which writes nothing to
//     the document, and the switch turns the rule on with it (one
//     `setFlowGrowRule`, one undo step). While the rule is on the field
//     edits the document's limit as well. The engine clears the limit
//     with the rule (`SetFlowGrowRule` keeps no limit while it is off),
//     which is why the preference holds it meanwhile.
//
// Embedded in the Stories detail (`storyId`, `compact`), it shows that
// story, and leaves the chain and its last frame to the detail's reading
// order.

import { useEffect, useState, type ReactNode } from "react";

import {
  TogglePill,
  displayName,
  fieldValueOf,
  liveSetting,
  storedSetting,
  useCanvasClient,
  useCollection,
  useContentSelection,
  useEditorScope,
  useObjectProperty,
  usePaged,
  useSelection,
} from "@paged-media/shell";
import {
  changesTheDocument,
  type ElementId,
  type StorySummary,
} from "@paged-media/client";
import { NumericField } from "@paged-media/ui";
import { defineMessages, useStrings } from "@paged-media/strings";

import { revealItems } from "../../issues/reveal-targets";

const M = defineMessages("app.storyStatus", {
  none: "Select text or a text frame to see its story.",
  fit: "Fitting",
  fits: "Fits",
  overset:
    "{count, plural, one {# character} other {# characters}} past the last frame",
  chain: "Chain",
  frames: "{count, plural, one {# frame} other {# frames}}",
  finalFrame: "Final frame",
  onPage: "Page {page}",
  pasteboard: "Pasteboard",
  showLastPort: "Show last port",
  showLastPortTitle: "Select the chain's final frame and bring it into view",
  language: "Language",
  mixed: "Mixed",
  growth: "Page growth",
  addPages: "Add pages",
  allowance: "Allow up to",
  allowancePages: "{count, plural, one {# extra page} other {# extra pages}}",
  allowanceOff: "The page limit takes effect when automatic reflow is on.",
  reading: "Reading…",
});

/** The extra pages automatic reflow may add, as the user last set them:
 *  a whole number from 1 to 999 (default 2). */
export const REFLOW_ALLOWANCE_KEY = "paged.storyReflow.allowance";
export const REFLOW_ALLOWANCE = liveSetting(
  storedSetting(
    REFLOW_ALLOWANCE_KEY,
    2,
    (v): v is number =>
      typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= 999,
  ),
);

/** The live facts of one story's chain. */
interface ChainFacts {
  storyId: string;
  frames: string[];
  overset: boolean;
  oversetCharacters: number;
  finalPage: string | null;
}

/** The story the selection is in: the caret's, else a selected frame's. */
function useSelectedStory(): string | null {
  const { contentSelection } = useContentSelection();
  const { elementGeometry } = useSelection();
  if (contentSelection) return contentSelection.storyId;
  return elementGeometry.find((g) => g.storyId)?.storyId ?? null;
}

/** The chain and fit of `storyId`, read again on every change to the
 *  document. `null` while the first read is out. */
/** The story's chain and the flow facts of its last frame, read once. */
async function readChainFacts(
  client: ReturnType<typeof useCanvasClient>,
  storyId: string,
): Promise<ChainFacts> {
  const links = await client.frameChain(storyId);
  const last = links[links.length - 1];
  const x = last
    ? await client.explain(
        { kind: "textFrame", id: last.frameId } as ElementId,
        // The flow facts come with the whole explanation.
        { aspect: "all" },
      )
    : null;
  return {
    storyId,
    frames: links.map((l) => l.frameId),
    overset: x?.flow?.overset ?? links.some((l) => l.overflow),
    oversetCharacters: x?.flow?.oversetCharacters ?? 0,
    finalPage: x?.page?.name ?? null,
  };
}

function useChainFacts(storyId: string | null): ChainFacts | null {
  const client = useCanvasClient();
  const [facts, setFacts] = useState<ChainFacts | null>(null);
  useEffect(() => {
    if (!storyId) return;
    let cancelled = false;
    const read = () =>
      readChainFacts(client, storyId).then(
        (next) => {
          if (!cancelled) setFacts(next);
        },
        () => {
          if (!cancelled) setFacts(null);
        },
      );
    void read();
    const off = client.subscribe((msg) => {
      if (changesTheDocument(msg)) void read();
    });
    return () => {
      cancelled = true;
      off();
    };
  }, [client, storyId]);
  return facts && facts.storyId === storyId ? facts : null;
}

export function StoryStatus(props: {
  /** The story to show; the selection's when absent. */
  storyId?: string;
  /** Leave the chain and its final frame out (a host lists them). */
  compact?: boolean;
}) {
  const strings = useStrings();
  const paged = usePaged();
  const client = useCanvasClient();
  const scope = useEditorScope();
  const selectedStory = useSelectedStory();
  const storyId = props.storyId ?? selectedStory;
  const preferred = REFLOW_ALLOWANCE.use();
  const chain = useChainFacts(storyId);
  const stories = useCollection<StorySummary>("stories");
  const summary = stories?.find((s) => s.selfId === storyId) ?? null;
  // The stories collection's overset flag counts too (the build's own
  // verdict), so the two reads cannot disagree on screen.
  const facts = chain && {
    ...chain,
    overset: chain.overset || summary?.overset === true,
  };
  const storyTarget = storyId ? [`story:${storyId}`] : [];
  const grow = useObjectProperty({ path: "flowGrow", targets: storyTarget });
  const allowance = useObjectProperty({
    path: "flowGrowMaxPages",
    targets: storyTarget,
  });
  const characters = summary?.characterCount ?? 0;
  const language = useObjectProperty({
    path: "characterLanguage",
    targets: storyId ? [`storyRange:${storyId}@0..${characters}`] : [],
  });

  if (!storyId)
    return (
      <p
        className="pg-ui-xs px-3 py-2 text-muted-foreground"
        data-story-status="none"
      >
        {strings.t(M.none)}
      </p>
    );

  const growOn = fieldValueOf(grow.state) === true;
  const held = fieldValueOf(allowance.state);
  // On, the document's limit (the preference when it holds none); off,
  // the preference.
  const limit = growOn && typeof held === "number" ? held : preferred;
  const lang = fieldValueOf(language.state);
  const last = facts?.frames[facts.frames.length - 1] ?? null;

  const row = (label: string, value: ReactNode, attr: string) => (
    <div
      className="flex items-baseline justify-between gap-3"
      data-story-fact={attr}
    >
      <span className="pg-label">{label}</span>
      <span className="pg-mono-meta text-right" data-story-fact-value="">
        {value}
      </span>
    </div>
  );

  return (
    <div className="flex flex-col gap-2 px-3 py-2" data-story-status={storyId}>
      {facts ? (
        <>
          {row(
            strings.t(M.fit),
            facts.overset
              ? strings.t(M.overset, { count: facts.oversetCharacters })
              : strings.t(M.fits),
            facts.overset ? "overset" : "fits",
          )}
          {props.compact ? null : (
            <>
              {row(
                strings.t(M.chain),
                strings.t(M.frames, { count: facts.frames.length }),
                "chain",
              )}
              {row(
                strings.t(M.finalFrame),
                facts.finalPage
                  ? strings.t(M.onPage, { page: facts.finalPage })
                  : strings.t(M.pasteboard),
                "final-frame",
              )}
            </>
          )}
        </>
      ) : (
        <span className="pg-ui-xs text-muted-foreground">
          {strings.t(M.reading)}
        </span>
      )}
      {row(
        strings.t(M.language),
        language.state.state === "mixed"
          ? strings.t(M.mixed)
          : typeof lang === "string" && lang
            ? displayName(lang)
            : "—",
        "language",
      )}
      <div title={strings.t(M.showLastPortTitle)}>
        <button
          type="button"
          className="pg-ui-xs rounded border border-input px-2 py-1"
          data-story-show-last-port=""
          disabled={!last}
          onClick={() => {
            if (!last) return;
            void revealItems(
              paged,
              {
                invoke: async (id, payload) =>
                  paged.registries.commands.invoke(id, payload),
              },
              [{ kind: "textFrame", id: last } as ElementId],
            );
          }}
        >
          {strings.t(M.showLastPort)}
        </button>
      </div>
      <div
        className="-mx-3 mt-1 border-t border-input px-3 pt-2"
        data-story-growth=""
      >
        <div className="pg-label mb-1">{strings.t(M.growth)}</div>
        <div className="flex items-center justify-between gap-3">
          <span className="pg-ui-xs">{strings.t(M.addPages)}</span>
          <TogglePill
            testId="story-status-grow"
            label={strings.t(M.addPages)}
            checked={growOn}
            disabled={grow.commit == null}
            onToggle={(on) => {
              if (!on) return void grow.commit?.(false);
              // The rule and the allowance together: one undo step.
              void client
                .mutate({
                  op: "setFlowGrowRule",
                  args: { storyId, grow: true, maxPages: preferred },
                })
                .catch(() => {});
            }}
          />
        </div>
        <div className="mt-1 grid grid-cols-[1fr_96px] items-center gap-3">
          <span className="pg-ui-xs">
            {strings.t(M.allowance)}{" "}
            <span
              className="text-muted-foreground"
              data-story-allowance-words=""
            >
              {strings.t(M.allowancePages, { count: limit })}
            </span>
          </span>
          <div data-story-allowance={growOn ? "on" : "off"}>
            <NumericField
              value={limit}
              min={1}
              max={999}
              step={1}
              precision={0}
              aria-label={strings.t(M.allowance)}
              onCommit={(v) => {
                const n = Math.min(999, Math.max(1, Math.round(v)));
                REFLOW_ALLOWANCE.set(scope, n);
                if (growOn) void allowance.commit?.(n);
              }}
            />
          </div>
        </div>
        {growOn ? null : (
          <p
            className="pg-ui-xs mt-1 text-muted-foreground"
            data-story-allowance-reason=""
          >
            {strings.t(M.allowanceOff)}
          </p>
        )}
      </div>
    </div>
  );
}

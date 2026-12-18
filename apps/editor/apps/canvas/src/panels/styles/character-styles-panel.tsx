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

// SDK Phase 5 / panel-gallery pass — Character Styles panel.
//
// The shared style-manager surface (style-apply.tsx → shell ApplyList):
// style rows apply through the `(StoryRange, AppliedCharacterStyle)` arm;
// New/Delete ride createCharacterStyle / deleteCharacterStyle.
//
// Direct Layout, the Styles browser (the brief's 16.02): at a collapsed
// caret the list chooses the style of the NEXT TEXT, held for the text
// typed there (finding PN-152, ADR 236) through the same held state the
// bar's character style uses (shell `useCharacterStyleProperty`). Over a
// range it applies to the selected characters, and Clear style takes the
// character style off them alone. The selection's local character values
// stand beside the style's.

import {
  heldAt,
  mutateReported,
  useCanvasClient,
  useContentSelection,
  useObjectField,
  useStoryRange,
} from "@paged-media/shell";
import type { Value } from "@paged-media/client";

import { defineMessages, useStrings } from "@paged-media/strings";

import { storyRangeAddress } from "../../document/story-range";
import { LocalDifferences, useLocalDifferences } from "./local-differences";
import { StyleApplyPanel } from "./style-apply";
import { StylesBrowserTabs } from "./styles-browser";

const M = defineMessages("app.characterStylesPanel", {
  newStyle: "New character style",
  nextText: "Next text",
  nextTextNone:
    "Characters typed at the caret take the style of the text around them.",
  nextTextHeld: "Only characters typed from this point take {style}.",
  clearStyle: "Clear style",
  clearStyleTitle:
    "Take the character style off the selected characters; their paragraph style and local values stay",
  clearAction: "clear the character style",
});

/** InDesign's root character style: no character style. */
export const NO_CHARACTER_STYLE = "CharacterStyle/$ID/[No character style]";

const isCharacterPath = (path: string) => path.startsWith("character");

/** The display name of a character style id. */
function styleWords(id: string): string {
  const raw = id.slice(id.indexOf("/") + 1);
  return raw.replace(/^\$ID\//, "");
}

export function CharacterStylesPanel() {
  const strings = useStrings();
  const client = useCanvasClient();
  // ADR 323 — the applied style is an object-model field on the selection.
  const applied = useObjectField({
    path: "appliedCharacterStyle",
    scope: "content",
  });
  const {
    contentSelection: sel,
    typingStyle,
    setTypingStyle,
  } = useContentSelection();
  // A caret in a table cell holds one too (09.21), as the bar's does.
  const atCaret = sel !== null && sel.start === sel.end;
  const held = heldAt(typingStyle, sel);
  const caret = atCaret
    ? {
        held,
        hold: (selfId: string) =>
          setTypingStyle({
            storyId: sel.storyId,
            offset: sel.start,
            ...(sel.cell ? { cell: sel.cell } : {}),
            characterStyle: selfId,
          }),
      }
    : null;
  const local = useLocalDifferences(isCharacterPath);
  const appliedId =
    applied.value?.type === "text" ? (applied.value.value as string) : "";
  const range = sel !== null && sel.start !== sel.end && !sel.cell;
  // The selected characters, as the engine addresses them.
  const address = storyRangeAddress(useStoryRange(range ? sel : null));
  const clear =
    address && applied.onCommit && appliedId && appliedId !== NO_CHARACTER_STYLE
      ? () =>
          void mutateReported(
            client,
            {
              op: "set",
              args: {
                address,
                path: "appliedCharacterStyle",
                value: { type: "text", value: NO_CHARACTER_STYLE } as Value,
              },
            },
            { action: strings.t(M.clearAction) },
          )
      : null;
  return (
    <div className="p-0" data-character-styles-panel="ready">
      <StylesBrowserTabs family="character" />
      {atCaret && (
        <section
          className="flex flex-col gap-1 border-b border-input px-3 py-2"
          data-next-text={held ?? ""}
        >
          <div className="pg-label">{strings.t(M.nextText)}</div>
          <div className="text-[11px]" style={{ color: "var(--pg-muted-fg)" }}>
            {held
              ? strings.t(M.nextTextHeld, { style: styleWords(held) })
              : strings.t(M.nextTextNone)}
          </div>
        </section>
      )}
      {range && <LocalDifferences read={local} />}
      <StyleApplyPanel
        collection="characterStyles"
        applied={applied}
        family="character"
        itemIcon="panel-character-styles"
        testId="character-styles"
        createOp="createCharacterStyle"
        deleteOp="deleteCharacterStyle"
        newName={strings.t(M.newStyle)}
        caret={caret}
        appliedOverride={range && (local.differences?.length ?? 0) > 0}
      />
      {clear && (
        <div className="px-3.5 pb-2">
          <button
            type="button"
            data-cockpit-action="clear-character-style"
            title={strings.t(M.clearStyleTitle)}
            onClick={clear}
            className="rounded-[4px] border border-input px-2 py-0.5 text-[12px]"
          >
            {strings.t(M.clearStyle)}
          </button>
        </div>
      )}
    </div>
  );
}

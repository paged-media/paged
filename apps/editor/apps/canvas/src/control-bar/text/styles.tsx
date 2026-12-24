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

// The styles on the text bar (studies 09.16, 09.17): the paragraph's
// style, and the character style apart from it. Over a range the
// character style is the range's ("Character — None"); at a caret it is
// NEXT TEXT, the style the text typed there takes (the held typing style,
// finding PN-152), shown before anything is typed and kept apart from the
// paragraph: choosing Emphasis at the caret writes nothing, and the one
// character typed next is Emphasis while its paragraph keeps its style.
// The Character styles panel reads and holds through the same state
// (`useCharacterStyleProperty`).

import {
  useCharacterStyleProperty,
  useObjectProperty,
} from "@paged-media/shell";
import { useStrings } from "@paged-media/strings";

import { cleanStyleName, NO_PARAGRAPH_STYLE, useStyleRows } from "../fields";
import { PICK } from "./picker-messages";
import { TextSelect } from "./select";

/** `CharacterStyle/$ID/[No character style]`, "" and the like: no style. */
export function isNoCharacterStyle(id: string): boolean {
  return id === "" || /\[No character style\]$/.test(id);
}

export function ParagraphStyle() {
  const strings = useStrings();
  const field = useObjectProperty({
    path: "appliedParagraphStyle",
    scope: "content",
  });
  const rows = useStyleRows("paragraphStyles");
  return (
    <TextSelect
      field={field}
      label={strings.t(PICK.paragraphStyle)}
      testId="paragraph-style"
      unset={NO_PARAGRAPH_STYLE}
      options={rows.map((r) => [r.selfId, cleanStyleName(r.name)] as const)}
      nameOf={(v) => cleanStyleName(v.replace(/^ParagraphStyle\//, ""))}
      width={124}
    />
  );
}

function CharacterStyleSelect(props: {
  testId: string;
  title: string;
  width: number;
}) {
  const strings = useStrings();
  const field = useCharacterStyleProperty();
  const rows = useStyleRows("characterStyles");
  const none = strings.t(PICK.noCharacterStyle);
  const options = rows.map(
    (r) =>
      [
        r.selfId,
        isNoCharacterStyle(r.selfId) ? none : cleanStyleName(r.name),
      ] as const,
  );
  return (
    <TextSelect
      field={field}
      label={props.title}
      testId={props.testId}
      options={options}
      nameOf={(v) =>
        isNoCharacterStyle(v)
          ? none
          : cleanStyleName(v.replace(/^CharacterStyle\//, ""))
      }
      width={props.width}
    />
  );
}

/** The character style of the selected text. */
export function CharacterStyle() {
  const strings = useStrings();
  return (
    <CharacterStyleSelect
      testId="character-style"
      title={strings.t(PICK.characterStyle)}
      width={104}
    />
  );
}

/** The style held for the text typed at the caret. */
export function NextText() {
  const strings = useStrings();
  return (
    <span data-bar-next-text="" title={strings.t(PICK.nextTextTitle)}>
      <CharacterStyleSelect
        testId="next-text"
        title={strings.t(PICK.nextText)}
        width={116}
      />
    </span>
  );
}

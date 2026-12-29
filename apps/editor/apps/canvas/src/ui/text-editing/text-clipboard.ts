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

// Cut, Copy and Paste of a text selection (UXI-CLP-004; editor ADR 1262).
// The text editor offers its three verbs here, so the Edit menu, the context
// menu and the command search run the same ones as the keys. A copy goes to
// the system clipboard as plain text and as HTML that carries the text's
// formatting (engine ADR 1517): pasted back into text it looks as it did,
// and another application gets the words.

import {
  base64ToBytes,
  bytesToBase64,
  escapeXmlAttr,
} from "@paged-media/helpers";
import { scoped } from "@paged-media/shell";

/** A copy of text: its letters, and its formatting when it was copied here. */
export interface TextClip {
  text: string;
  formatting: string | null;
}

/** The verbs of the live text selection. */
export interface TextClipboardVerbs {
  /** Copy the range, and with `cut` take it out. */
  copy(cut: boolean): void;
  /** Put the clipboard's text in place of the selection. */
  paste(clip: TextClip): void;
}

/** The text editor's verbs, while one is mounted. */
export const TEXT_CLIPBOARD = scoped("textClipboard", () => ({
  verbs: null as TextClipboardVerbs | null,
}));

/** The HTML attribute that carries a copy's formatting. */
const FORMATTING_ATTR = "data-paged-text";
/** The largest formatting the HTML form carries. */
const FORMATTING_MAX = 512 * 1024;

/** The HTML form of a copy: its words, and its formatting beside them. */
export function textClipHtml({ text, formatting }: TextClip): string {
  const carry =
    formatting && formatting.length <= FORMATTING_MAX
      ? ` ${FORMATTING_ATTR}="${bytesToBase64(new TextEncoder().encode(formatting))}"`
      : "";
  return `<span${carry}>${escapeXmlAttr(text).replace(/\n/g, "<br>")}</span>`;
}

/** The text a clipboard holds. Another application's line breaks (CRLF, CR)
 *  are each one paragraph break. */
export function textClipOf(forms: { text: string; html: string }): TextClip {
  return {
    text: forms.text.replace(/\r\n?/g, "\n"),
    formatting: formattingIn(forms.html),
  };
}

function formattingIn(html: string): string | null {
  const carried = new RegExp(`${FORMATTING_ATTR}="([^"]+)"`).exec(html);
  if (!carried) return null;
  try {
    return new TextDecoder().decode(base64ToBytes(carried[1]!));
  } catch {
    // Not a copy this editor wrote: its words are pasted.
    return null;
  }
}

/** Whether text is selected in the editor `state` is of: a caret, or (for
 *  Cut and Copy) a range. */
export function textIsSelected(state: unknown, range: boolean): boolean {
  const sel = (
    state as {
      contentSelection?: {
        contentSelection?: { start: number; end: number } | null;
      } | null;
    } | null
  )?.contentSelection?.contentSelection;
  return sel != null && (!range || sel.start !== sel.end);
}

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

// A small application's document kind (editor ADR 1266) for the tests: its
// module keeps the document, one text, with a history of its own.

import type { DocumentKindContribution } from "@paged-media/plugin-api";

export const BOOK_KIND = "media.paged.test.documentKind.book";

/** A book: one text. `.book` holds it, `.txt` loses its bold, `.tpl` is a
 *  template. */
export function bookKind() {
  const listeners = new Set<() => void>();
  let revision = 0;
  const past: string[] = [];
  const future: string[] = [];
  const change = (text: string) => {
    book.text = text;
    revision += 1;
    for (const l of listeners) l();
  };
  /** One step from one pile to the other. */
  const step = (from: string[], to: string[]) => {
    const text = from.pop();
    if (text === undefined) return;
    to.push(book.text);
    change(text);
  };
  const book = {
    text: "",
    typing: null as string | null,
    refuses: null as string | null,
    opened: [] as string[],
    type(text: string) {
      past.push(book.text);
      future.length = 0;
      change(text);
    },
  };
  const kind: DocumentKindContribution = {
    id: BOOK_KIND,
    title: "Book",
    formats: [
      {
        id: "book",
        label: "Book",
        extensions: [".book"],
        mimeType: "application/x-book",
      },
      {
        id: "txt",
        label: "Text",
        extensions: [".txt"],
        mimeType: "text/plain",
      },
      {
        id: "tpl",
        label: "Book template",
        extensions: [".tpl"],
        mimeType: "application/x-book-template",
        save: false,
      },
    ],
    async newDocument(template) {
      book.opened.push(template ? `new from ${template.name}` : "new");
      book.text = template ? new TextDecoder().decode(template.bytes) : "";
    },
    async open(file) {
      const text = new TextDecoder().decode(file.bytes);
      if (text.startsWith("damaged")) throw new Error("the file is damaged");
      book.opened.push(file.name);
      book.text = text;
    },
    async finishEdit() {
      if (book.refuses) throw new Error(book.refuses);
      if (book.typing !== null) book.type(book.typing);
      book.typing = null;
    },
    unfinished: () => book.typing !== null,
    serialize: async (format) => ({
      bytes: new TextEncoder().encode(`${format}:${book.text}`),
      losses: format === "txt" ? ["Bold text"] : [],
    }),
    revision: () => revision,
    undo: async () => step(past, future),
    redo: async () => step(future, past),
    history: () => ({
      undo: past.length > 0 ? { label: "typing" } : null,
      redo: future.length > 0 ? { label: "typing" } : null,
    }),
    onDidChange(listener) {
      listeners.add(listener);
      return { dispose: () => void listeners.delete(listener) };
    },
  };
  return { book, kind };
}

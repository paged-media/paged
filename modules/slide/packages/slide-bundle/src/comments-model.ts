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

// A deck's comments (ADR 711, amendment 2026-10-25; engine ADR 1055):
// PowerPoint's threaded comments and its legacy ones. They live in the
// document as the engine's comment threads, so the host's Comments panel
// shows them beside every other module's, they undo with the document and
// they save with it; the deck's model (slide ADR 729) writes the ones the
// commands make.
//
// Decks saved before the engine kept comments hold them in this plugin's
// container part `comments/comments.json` (ADR 703): the first open reads
// the part into the document and empties it.

import { hostHere } from "@paged-media/helpers";
import type { BundleHost, MutationInput } from "@paged-media/plugin-api";

import { edit } from "./edit.js";
import type { CommentReply, SlideComment } from "./engine.js";

export type { CommentReply, SlideComment };

/** The container part (this plugin's namespace). */
export const COMMENTS_PART = "comments/comments.json";

/** The part's shape. */
export interface CommentsFile {
  v: 1;
  /** Each slide's comments, oldest first, by page id. */
  byPage: Record<string, SlideComment[]>;
}

/** The part's bytes as a file, or null when they are not one. */
function parseFile(bytes: Uint8Array | null): CommentsFile | null {
  if (!bytes) return null;
  try {
    const f = JSON.parse(new TextDecoder().decode(bytes)) as CommentsFile;
    if (f?.v !== 1 || typeof f.byPage !== "object" || f.byPage === null)
      return null;
    return f;
  } catch {
    return null;
  }
}

/** The fields of a comment a thread has no place for, kept as its source. */
const sourceOf = (c: SlideComment | CommentReply) => {
  const { replies: _replies, ...rest } = c as SlideComment;
  return { format: "pptx", data: JSON.stringify(rest) };
};

const specOf = (c: SlideComment | CommentReply, resolved = false) => ({
  id: c.id,
  author: c.author,
  initials: c.initials,
  date: c.created,
  text: c.text,
  person: c.authorId || null,
  resolved,
  source: sourceOf(c),
});

/** The engine mutations that put a deck's comments into its document: each
 *  author once, each slide comment as a thread on its page or shape, each
 *  reply in its thread. */
export function commentMutations(file: CommentsFile): MutationInput[] {
  const ops: { op: string; args: object }[] = [];
  const people = new Set<string>();
  const person = (c: CommentReply) => {
    if (!c.authorId || people.has(c.authorId)) return;
    people.add(c.authorId);
    ops.push({
      op: "setPerson",
      args: {
        person: { id: c.authorId, name: c.author, initials: c.initials },
      },
    });
  };
  for (const [pageId, list] of Object.entries(file.byPage)) {
    for (const c of list) {
      person(c);
      const resolved = c.status === "resolved" || c.status === "closed";
      ops.push({
        op: "insertCommentThread",
        args: {
          anchor:
            c.shapeId != null
              ? { kind: "cell", item: pageId, address: `shape:${c.shapeId}` }
              : { kind: "page", page: pageId, at: [c.x ?? 0, c.y ?? 0] },
          comment: specOf(c, resolved),
        },
      });
      for (const r of c.replies) {
        person(r);
        ops.push({
          op: "replyComment",
          args: { parentId: c.id, comment: specOf(r) },
        });
      }
    }
  }
  return ops as MutationInput[];
}

/** Move an older deck's comments from the container part into the document;
 *  the part is emptied so this happens once. */
async function lift(host: BundleHost): Promise<void> {
  const rows = await host.document.collection("comments");
  if (rows.length > 0) return;
  const old = parseFile(await host.parts.read(COMMENTS_PART));
  if (!old || Object.values(old.byPage).every((l) => l.length === 0)) return;
  const ops = commentMutations(old);
  await edit(host, { op: "batch", args: { ops } } as MutationInput);
  await host.parts.write(
    COMMENTS_PART,
    new TextEncoder().encode(JSON.stringify({ v: 1, byPage: {} })),
  );
}

/** Does that for every document that opens. `ready` says when the one on
 *  screen has its comments. */
export class CommentsLift {
  private lifting: Promise<void> = Promise.resolve();
  private readonly opened: () => void;

  constructor(private readonly host: BundleHost) {
    const run = () => {
      const here = hostHere(host);
      this.lifting = lift(here).catch(() => {
        // No document is open, or this host keeps no parts.
      });
    };
    this.opened = host.document.onDidOpen(run).dispose;
    run();
  }

  ready(): Promise<void> {
    return this.lifting;
  }

  /** The name the last comment was written under, or null. */
  authorName(): string | null {
    try {
      const name = this.host.storage.get<string>("commentAuthor");
      return typeof name === "string" && name.trim() ? name.trim() : null;
    } catch {
      return null; // no storage
    }
  }

  dispose(): void {
    this.opened();
  }
}

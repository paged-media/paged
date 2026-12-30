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

// [plugin-slide.comments] A deck's comments over the engine's comment threads
// (engine ADR 1055): an older deck's container part is moved into the
// document once, each comment a thread on its page or shape, and the
// commands write threads through the engine's mutations.

import { describe, expect, it } from "bun:test";

import {
  COMMENTS_PART,
  commentMutations,
  CommentsLift,
  type CommentsFile,
  type SlideComment,
} from "../src/comments-model";
import { fakeDeck, type Mutation } from "./deck";

function comment(over: Partial<SlideComment> = {}): SlideComment {
  return {
    id: "{C1}",
    authorId: "{B}",
    author: "Ben Ode",
    initials: "BO",
    created: "2026-10-01T09:00:00.000",
    text: "Tighten the title",
    x: 120,
    y: 40,
    shapeId: null,
    status: null,
    replies: [],
    legacy: false,
    ...over,
  };
}

const THREAD = {
  id: "{C1}",
  threadId: "{C1}",
  author: "Ben Ode",
  initials: "BO",
  person: "{B}",
  text: "Tighten the title",
  resolved: false,
  page: "p1",
  at: [120, 40],
};
const REPLY = {
  ...THREAD,
  id: "{R1}",
  parentId: "{C1}",
  text: "Done",
  page: undefined,
};

describe("[plugin-slide.comments] the comments model", () => {
  it("puts a deck's comments into the document: each author once, each comment a thread on its page or shape, each reply in its thread", () => {
    const file: CommentsFile = {
      v: 1,
      byPage: {
        p1: [
          comment({
            replies: [
              {
                id: "{R1}",
                authorId: "{B}",
                author: "Ben Ode",
                initials: "BO",
                created: "2026-10-02T09:00:00.000",
                text: "Done",
              },
            ],
          }),
          comment({
            id: "{C2}",
            shapeId: 5,
            x: null,
            y: null,
            status: "resolved",
          }),
        ],
      },
    };
    const ops = commentMutations(file) as Mutation[];
    expect(ops.map((o) => o.op)).toEqual([
      "setPerson",
      "insertCommentThread",
      "replyComment",
      "insertCommentThread",
    ]);
    expect(ops[0]!.args.person).toEqual({
      id: "{B}",
      name: "Ben Ode",
      initials: "BO",
    });
    expect(ops[1]!.args.anchor).toEqual({
      kind: "page",
      page: "p1",
      at: [120, 40],
    });
    expect(ops[1]!.args.comment).toMatchObject({
      id: "{C1}",
      author: "Ben Ode",
      date: "2026-10-01T09:00:00.000",
      person: "{B}",
      resolved: false,
    });
    expect(ops[2]!.args).toMatchObject({
      parentId: "{C1}",
      comment: { id: "{R1}", text: "Done" },
    });
    expect(ops[3]!.args.anchor).toEqual({
      kind: "cell",
      item: "p1",
      address: "shape:5",
    });
    expect(ops[3]!.args.comment.resolved).toBe(true);
  });

  it("the commands write threads: the deck's own author keeps their id, a new one gets one id", async () => {
    const f = fakeDeck({
      label: { deck: {} },
      collections: { comments: [THREAD, REPLY] },
    });
    const say = (command: string, args: object) =>
      f.model.run<Record<string, string>>(command, { slide: "p1", ...args });
    const { ops } = f;

    const made = await say("addComment", {
      text: "Use the brand blue",
      author: "Ana Lima",
      x: 10,
      y: 20,
    });
    expect(ops().map((o) => o.op)).toEqual([
      "setPerson",
      "insertCommentThread",
    ]);
    const ana = ops()[0]!.args.person;
    expect(ana).toMatchObject({ name: "Ana Lima", initials: "AL" });
    expect(ana.id).toMatch(/^\{[0-9A-F-]{36}\}$/);
    expect(ops()[1]!.args.anchor).toEqual({
      kind: "page",
      page: "p1",
      at: [10, 20],
    });
    expect(ops()[1]!.args.comment).toMatchObject({
      id: made.comment,
      person: ana.id,
      text: "Use the brand blue",
    });

    await say("replyComment", {
      comment: "{C1}",
      text: "Agreed",
      author: "Ben Ode",
    });
    expect(ops().map((o) => o.op)).toEqual(["setPerson", "replyComment"]);
    expect(ops()[0]!.args.person.id).toBe("{B}");
    expect(ops()[1]!.args.parentId).toBe("{C1}");

    await say("resolveComment", { comment: "{C1}" });
    expect(f.sent.at(-1)).toEqual({
      op: "resolveComment",
      args: { commentId: "{C1}", resolved: true },
    });
    await say("deleteComment", { comment: "{C1}", reply: "{R1}" });
    expect(f.sent.at(-1)).toEqual({
      op: "deleteComment",
      args: { commentId: "{R1}" },
    });

    for (const [command, args] of [
      ["replyComment", { comment: "{missing}", text: "x" }],
      ["resolveComment", { comment: "{missing}" }],
      ["deleteComment", { comment: "{C1}", reply: "{nope}" }],
    ] as const)
      await expect(say(command, args)).rejects.toThrow(/unknownAddress/);
    await expect(say("addComment", { text: " " })).rejects.toThrow(
      /a comment needs text/,
    );
  });

  it("an older deck's container part is moved into the document once", async () => {
    const parts = new Map<string, Uint8Array>();
    const f = fakeDeck({
      host: {
        parts: {
          read: async (p: string) => parts.get(p) ?? null,
          write: async (p: string, b: Uint8Array) => void parts.set(p, b),
        },
      },
    });
    parts.set(
      COMMENTS_PART,
      new TextEncoder().encode(
        JSON.stringify({
          v: 1,
          byPage: { p1: [comment()] },
        } satisfies CommentsFile),
      ),
    );
    const lift = new CommentsLift(f.host);
    await lift.ready();
    const ops = f.sent.flatMap((m) =>
      m.op === "batch" ? (m.args.ops as Mutation[]) : [m],
    );
    expect(ops.map((o) => o.op)).toEqual(["setPerson", "insertCommentThread"]);
    // The part is emptied so the next open does not move it again.
    const left = JSON.parse(
      new TextDecoder().decode(parts.get(COMMENTS_PART)!),
    );
    expect(left).toEqual({ v: 1, byPage: {} });
    lift.dispose();
  });
});

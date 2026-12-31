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

// The document door's whole-object reads (`host.document`): a story's frame
// chain, a story as data, a write tried on a copy (engine ADRs 1310, 1382),
// where values come from and what a style reaches (engine ADR 1389), the
// lookups and what a page removal takes (engine ADR 1390), and the inks at a
// point (engine ADR 1391). Each needs `capabilities.document.read`.

import type {
  FrameChainLink,
  InkAtReading,
  LookupAnswer,
  LookupQuery,
  PageDeleteConsequences,
  PagedEditor,
  PreviewQuery,
  PreviewReport,
  ProvenanceQuery,
  ProvenanceReport,
  StoryContent,
  StyleImpactQuery,
  StyleImpactReport,
} from "@paged-media/plugin-api";

export function documentReads(
  getEditor: () => PagedEditor,
  requireDocRead: (door: string) => void,
) {
  // The newest `styleImpact` call: an older one's answer is dropped.
  let impactTicket = 0;
  return {
    async provenance(query: ProvenanceQuery): Promise<ProvenanceReport> {
      requireDocRead("document.provenance");
      const reply = await getEditor().client.send({
        kind: "requestProvenance",
        payload: query,
      });
      if (reply.kind === "provenance") return reply.payload;
      throw new Error(`document.provenance: the engine answered ${reply.kind}`);
    },
    async styleImpact(
      query: Omit<StyleImpactQuery, "ticket">,
    ): Promise<StyleImpactReport | null> {
      requireDocRead("document.styleImpact");
      const ticket = (impactTicket = (impactTicket + 1) >>> 0);
      const reply = await getEditor().client.send({
        kind: "requestStyleImpact",
        payload: { ...query, ticket },
      });
      if (reply.kind !== "styleImpact")
        throw new Error(
          `document.styleImpact: the engine answered ${reply.kind}`,
        );
      return impactTicket === ticket ? reply.payload : null;
    },
    async inkAt(
      pageId: string,
      point: [number, number],
    ): Promise<InkAtReading | null> {
      requireDocRead("document.inkAt");
      const reply = await getEditor().client.send({
        kind: "requestInkAt",
        payload: { pageId, point },
      });
      if (reply.kind === "inkAt") return reply.payload;
      throw new Error(`document.inkAt: the engine answered ${reply.kind}`);
    },
    async lookup(query: LookupQuery): Promise<LookupAnswer> {
      requireDocRead("document.lookup");
      const reply = await getEditor().client.send({
        kind: "requestLookup",
        payload: query,
      });
      if (reply.kind === "lookup") return reply.payload;
      throw new Error(`document.lookup: the engine answered ${reply.kind}`, {
        cause: "payload" in reply ? reply.payload : undefined,
      });
    },
    async pageDeleteConsequences(
      pageIds: string[],
    ): Promise<PageDeleteConsequences> {
      requireDocRead("document.pageDeleteConsequences");
      const reply = await getEditor().client.send({
        kind: "requestPageDeleteConsequences",
        payload: { pageIds },
      });
      if (reply.kind === "pageDeleteConsequences") return reply.payload;
      throw new Error(
        `document.pageDeleteConsequences: the engine answered ${reply.kind}`,
      );
    },
    async frameChain(storyId: string): Promise<FrameChainLink[]> {
      requireDocRead("document.frameChain");
      const reply = await getEditor().client.send({
        kind: "requestFrameChain",
        payload: { storyId },
      });
      return reply.kind === "frameChainResult" ? reply.payload.links : [];
    },
    async dryRun(query: PreviewQuery): Promise<PreviewReport> {
      // A write tried on a copy (engine ADRs 1310, 1382): a read.
      requireDocRead("document.dryRun");
      const reply = await getEditor().client.send({
        kind: "requestPreview",
        payload: query,
      });
      if (reply.kind === "previewed") return reply.payload;
      throw new Error(`document.dryRun: the engine answered ${reply.kind}`);
    },
    async storyContent(storyId: string): Promise<StoryContent | null> {
      // DOC-03 (protocol v54): the whole story as data a plugin can diff.
      requireDocRead("document.storyContent");
      const reply = await getEditor().client.send({
        kind: "requestStoryContent",
        payload: { storyId },
      });
      return reply.kind === "storyContentResult"
        ? (reply.payload.content ?? null)
        : null;
    },
  };
}

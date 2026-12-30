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

// The binary doors and plugin resources: scene layers and images, `.paged`
// parts, writes that carry bytes, tiled image resources.
// The bodies of the `CanvasClient` methods of that group; the class holds
// their signatures and documentation and calls these.
// Internal to `@paged-media/client`: not exported from the package index.

import type {
  SceneLayer,
  Mutation,
  PageId,
  ProviderTileWire,
  ResourceTilesNeededWire,
  WorkerToMain,
} from "../protocol";
import type { CanvasClient } from "../client";
import type { ClientCore } from "./core";
import { GESTURE_WAIT_MS, transferable, sceneImageApplied } from "./support";

/** `CanvasClient.submitSceneLayer`. */
export async function submitSceneLayer(
  client: CanvasClient,
  elementId: string,
  layer: SceneLayer,
  caller?: string,
): Promise<{ fontFallbacks: string[] }> {
  const reply = await client.send({
    kind: "submitSceneLayer",
    // C-34 — `caller` names the plugin whose render this is. The
    // engine records the frame's owner and refuses a foreign replace;
    // a frame's in-frame render belongs to ONE content type and this
    // door used to be an unconditional insert. OMITTED is the prior
    // behaviour exactly (no owner recorded, nothing enforced), so
    // this is additive and needs no protocol bump.
    payload: caller ? { elementId, layer, caller } : { elementId, layer },
  });
  if (reply.kind === "sceneLayerApplied") {
    return { fontFallbacks: reply.payload.fontFallbacks ?? [] };
  }
  throw new Error(`unexpected reply: ${reply.kind}`);
}

/** `CanvasClient.clearSceneLayer`. */
export async function clearSceneLayer(
  client: CanvasClient,
  elementId: string,
): Promise<void> {
  const reply = await client.send({
    kind: "clearSceneLayer",
    payload: { elementId },
  });
  if (reply.kind === "sceneLayerApplied") return;
  throw new Error(`unexpected reply: ${reply.kind}`);
}

/** `CanvasClient.submitSceneImageBinary`. */
export async function submitSceneImageBinary(
  core: ClientCore,
  elementId: string,
  image: {
    rgba: Uint8Array;
    width: number;
    height: number;
    dest: [number, number, number, number];
  },
  caller?: string,
  transfer = false,
): Promise<{ pageIds: PageId[] }> {
  const reply = await core.postDirect(
    {
      op: "submitSceneImage",
      elementId,
      caller: caller ?? null,
      rgba: image.rgba,
      width: image.width,
      height: image.height,
      dest: image.dest,
    },
    transfer ? transferable([image.rgba]) : [],
  );
  return sceneImageApplied(reply, "submitSceneImageBinary", elementId);
}

/** `CanvasClient.submitSceneImageTilesBinary`. */
export async function submitSceneImageTilesBinary(
  core: ClientCore,
  elementId: string,
  tiles: ReadonlyArray<{
    x: number;
    y: number;
    width: number;
    height: number;
    rgba: Uint8Array;
  }>,
  caller?: string,
  transfer = false,
): Promise<{ pageIds: PageId[] }> {
  const reply = await core.postDirect(
    {
      op: "submitSceneImageTiles",
      elementId,
      caller: caller ?? null,
      tiles: tiles.map((t) => ({
        x: t.x,
        y: t.y,
        width: t.width,
        height: t.height,
        rgba: t.rgba,
      })),
    },
    transfer ? transferable(tiles.map((t) => t.rgba)) : [],
  );
  return sceneImageApplied(reply, "submitSceneImageTilesBinary", elementId);
}

/** `CanvasClient.writePagedPartBinary`. */
export async function writePagedPartBinary(
  core: ClientCore,
  path: string,
  bytes: Uint8Array,
  caller?: string,
  transfer = false,
): Promise<void> {
  const reply = await core.postDirect(
    { op: "writePagedPart", path, caller: caller ?? null, bytes },
    transfer ? transferable([bytes]) : [],
  );
  if (reply.kind === "pagedPartWritten") return;
  if (reply.kind === "pagedPartFailed") throw new Error(reply.payload.error);
  throw new Error(`unexpected reply: ${reply.kind}`);
}

/** `CanvasClient.deletePagedPart`. */
export async function deletePagedPart(
  client: CanvasClient,
  path: string,
  caller?: string,
): Promise<boolean> {
  const reply = await client.send({
    kind: "deletePagedPart",
    payload: caller ? { path, caller } : { path },
  });
  const r = reply as unknown as {
    kind: string;
    payload: { existed?: boolean; error?: string };
  };
  if (r.kind === "pagedPartDeleted") return r.payload.existed === true;
  if (r.kind === "pagedPartFailed") throw new Error(r.payload.error);
  throw new Error(`unexpected reply: ${r.kind}`);
}

/** `CanvasClient.placedAssetBytesBinary`. */
export function placedAssetBytes(
  core: ClientCore,
  elementId: string,
): Promise<{
  uri: string;
  width: number;
  height: number;
  encoded: Uint8Array;
} | null> {
  return core.postDirectBytes({ op: "placedAssetBytes", elementId });
}

/** `CanvasClient.decodeImageBinary`. */
export function decodeImage(
  core: ClientCore,
  bytes: Uint8Array,
  maxDim?: number,
  page?: number,
): Promise<{ width: number; height: number; rgba: Uint8Array } | null> {
  return core.postDirectBytes({
    op: "decodeImage",
    bytes,
    maxDim: maxDim ?? null,
    page: page ?? null,
  });
}

/** `CanvasClient.pictureInfoBinary`. */
export function pictureInfo(
  core: ClientCore,
  bytes: Uint8Array,
  page?: number,
): Promise<{
  format: string;
  width: number;
  height: number;
  pages: number;
} | null> {
  return core.postDirectBytes({
    op: "pictureInfo",
    bytes,
    page: page ?? null,
  });
}

/** `CanvasClient.mutateWithBytes`. */
export async function mutateWithBytes(
  core: ClientCore,
  mutation: Mutation,
  bytes: Uint8Array,
  transfer = false,
): Promise<WorkerToMain> {
  // Engine ADR 1300 — after this client's own gesture, as `send` orders.
  if (core.client.gestureActive) {
    await core.client.whenGestureIdle({ timeoutMs: GESTURE_WAIT_MS });
  }
  const group = core.undoGroup;
  if (group) {
    return group.serial((seq) =>
      seq === null
        ? core.postDirect(
            {
              op: "mutateWithBytes",
              mutationJson: JSON.stringify(mutation),
              bytes,
            },
            transfer ? transferable([bytes]) : [],
          )
        : core.client.amendWithBytes(seq, mutation, bytes, transfer),
    );
  }
  return core.postDirect(
    { op: "mutateWithBytes", mutationJson: JSON.stringify(mutation), bytes },
    transfer ? transferable([bytes]) : [],
  );
}

/** `CanvasClient.amendWithBytes`. */
export async function amendWithBytes(
  core: ClientCore,
  appliedSeq: number,
  mutation: Mutation,
  bytes: Uint8Array,
  transfer = false,
): Promise<WorkerToMain> {
  return core.postDirect(
    {
      op: "amendWithBytes",
      appliedSeq,
      mutationJson: JSON.stringify(mutation),
      bytes,
    },
    transfer ? transferable([bytes]) : [],
  );
}

/** `CanvasClient.claimImageResource`. */
export async function claimImageResource(
  core: ClientCore,
  claim: {
    imageId: string;
    levels: number;
    tileSize: number;
    baseWidth: number;
    baseHeight: number;
    revision: number;
  },
): Promise<void> {
  const reply = await core.client.send({
    kind: "claimImageResource",
    payload: claim,
  });
  if (reply.kind === "resourceClaimApplied") {
    core.emitTilesNeeded(reply.payload.needed);
    return;
  }
  throw new Error(`unexpected reply: ${reply.kind}`);
}

/** `CanvasClient.releaseImageResource`. */
export async function releaseImageResource(
  client: CanvasClient,
  imageId: string,
): Promise<void> {
  const reply = await client.send({
    kind: "releaseImageResource",
    payload: { imageId },
  });
  if (reply.kind === "resourceClaimApplied") return;
  throw new Error(`unexpected reply: ${reply.kind}`);
}

/** `CanvasClient.submitResourceTiles`. */
export async function submitResourceTiles(
  core: ClientCore,
  imageId: string,
  level: number,
  tiles: ProviderTileWire[],
  generation: number,
): Promise<void> {
  const reply = await core.client.send({
    kind: "submitResourceTiles",
    payload: { imageId, level, tiles, generation },
  });
  if (reply.kind === "resourceClaimApplied") {
    core.emitTilesNeeded(reply.payload.needed);
    return;
  }
  throw new Error(`unexpected reply: ${reply.kind}`);
}

/** `CanvasClient.onResourceTilesNeeded`. */
export function onResourceTilesNeeded(
  core: ClientCore,
  listener: (need: ResourceTilesNeededWire) => void,
): () => void {
  core.tilesNeededListeners.add(listener);
  const offWire = core.client.subscribe((msg) => {
    if (msg.kind === "resourceTilesNeeded") listener(msg.payload);
  });
  return () => {
    core.tilesNeededListeners.delete(listener);
    offWire();
  };
}

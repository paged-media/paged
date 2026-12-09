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

// A plug-in that works through paged's object model (`host.model`,
// extensions ADR 1112): its typed command labels every page item of the
// first page as one write and answers what it reads back. The CLI loads it
// with `--plugins <path>`.

import type { PagedBundle, ValueType } from "@paged-media/plugin-api";

export const LABEL_FRAMES = "acme.model.labelFrames";

const ARGS: ValueType = {
  kind: "struct",
  fields: { label: { kind: "text" } },
};

const bundle: PagedBundle = {
  manifest: {
    id: "acme.model",
    name: "Object model user",
    version: "0.0.0",
    apiVersion: "^0.2.0",
    // It writes the frames' own `label`, a plain label (engine ADR 1343,
    // amendment 1).
    capabilities: {
      document: { read: "broad", write: "broad", labels: true },
    },
    contributes: {
      objectModel: {
        kinds: [],
        commands: [{ id: LABEL_FRAMES, title: "Label frames", args: ARGS }],
      },
    },
  },
  activate(host) {
    return host.contribute.objectModel({
      kinds: [],
      commands: [
        {
          id: LABEL_FRAMES,
          title: "Label frames",
          args: ARGS,
          async handler(_ctx, args) {
            const { label } = args as { label: string };
            const doc = (await host.model.activeDocument())!;
            const page = (await doc.pages.item(0))!;
            await page.frames.everyItem().set("label", label);
            host.model.units = "mm";
            return {
              frames: await page.frames.map((f) => f.address),
              labels: await page.frames.everyItem().get("label"),
              bounds: await page.frames.everyItem().get("frameBounds"),
            };
          },
        },
      ],
    });
  },
};

export default bundle;

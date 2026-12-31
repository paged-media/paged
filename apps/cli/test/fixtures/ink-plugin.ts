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

// A plug-in with a template field of its own: the fill of a frame, as one of
// the swatches the author allows. `paged-node template` reads and writes it
// through the plug-in; the native program does not have the kind.
import type { PagedBundle, TemplateFieldRef } from "@paged-media/plugin-api";

const KIND = "acme.ink.fill";
const PATH = "frameFillColor";

const address = (field: TemplateFieldRef) => `rectangle:${field.targetId}`;
const allowed = (field: TemplateFieldRef) =>
  (field.def as { swatches: string[] }).swatches;

const bundle: PagedBundle = {
  manifest: {
    id: "acme.ink",
    name: "Ink",
    version: "1.0.0",
    apiVersion: "^0.2.0",
    capabilities: { document: { read: "broad", write: "broad" } },
    contributes: {
      objectModel: {
        kinds: [],
        templateFields: [{ kind: KIND, title: "Ink" }],
      },
    },
  },
  activate(host) {
    return host.contribute.objectModel({
      kinds: [],
      templateFields: [
        {
          kind: KIND,
          title: "Ink",
          control: { kind: "text" },
          grants: ["appearance.fill"],
          async read({ objects }, field) {
            const fill = await objects.get(address(field), PATH);
            return fill.kind === "value" ? fill.value : null;
          },
          async write({ objects }, field, value) {
            if (!allowed(field).includes(value as string))
              return { ok: false, problem: `${String(value)} is not allowed` };
            const done = await objects.set(address(field), PATH, value);
            return done.applied
              ? { ok: true }
              : { ok: false, problem: "the document refused the fill" };
          },
        },
      ],
    });
  },
};

export default bundle;

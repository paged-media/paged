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

// The files an asset export will create (the brief's 21.01): one row per
// file with its scale, its resolved name and its final pixels, before
// anything is written; how many files and where they go; and every name
// two files would share, which blocks the export until it is unique.

import type { CSSProperties } from "react";

import { defineMessages, useStrings } from "@paged-media/strings";

import {
  assetFormat,
  formatScale,
  nameClashes,
  type PlannedFile,
} from "../../../asset-export/model";
import { pixelsAt, type AssetSizes } from "./sizes";

const M = defineMessages("app.assetExportFiles", {
  title: "Files to create",
  scale: "Scale",
  preview: "Preview",
  pixels: "Pixels",
  vector: "Vector",
  scaleAt: "{scale}×",
  size: "{w} × {h}",
  unknown: "Not measured",
  readFailed: "The sizes could not be read: {error}",
  zipped:
    "{count, plural, one {# unique file} other {# unique files}} in {archive}",
  separate:
    "{count, plural, one {# file} other {# unique files, each its own download}}",
  clash:
    "{name} would be written {count, plural, one {# time} other {# times}}: by {assets}. Give the assets different file names to export.",
  and: "{rest} and {last}",
  objectEdge:
    "An object's pixels are its frame's; a stroke or an effect past the frame adds to them.",
});

/** "Paper fold, Cover and Back" in the editor's words. */
function joined(
  t: (k: string, p?: Record<string, string>) => string,
  items: readonly string[],
) {
  if (items.length < 2) return items[0] ?? "";
  return t(M.and, {
    rest: items.slice(0, -1).join(", "),
    last: items[items.length - 1]!,
  });
}

export function FilesToCreate({
  plan,
  sizes,
  zip,
  archive,
}: {
  plan: readonly PlannedFile[];
  sizes: AssetSizes;
  zip: boolean;
  archive: string;
}) {
  const strings = useStrings();
  const t = (k: string, p?: Record<string, string | number>) => strings.t(k, p);
  const clashes = nameClashes(plan);
  const zipped = zip && plan.length > 1;
  return (
    <section
      className="flex flex-col gap-1 pg-ui-xs"
      aria-label={strings.t(M.title)}
      data-asset-files={plan.length}
    >
      <div className="font-medium">{strings.t(M.title)}</div>
      <table style={tableStyle}>
        <thead>
          <tr className="text-muted-foreground">
            <th style={cellStyle}>{strings.t(M.scale)}</th>
            <th style={cellStyle}>{strings.t(M.preview)}</th>
            <th style={{ ...cellStyle, textAlign: "end" }}>
              {strings.t(M.pixels)}
            </th>
          </tr>
        </thead>
        <tbody>
          {plan.map((f) => {
            const vector = assetFormat(f.setting.format).vector;
            const size = sizes.sizes.get(f.asset.id);
            const px = size && !vector ? pixelsAt(size, f.setting.scale) : null;
            return (
              <tr
                key={`${f.asset.id}|${f.setting.id}`}
                data-asset-file={f.fileName}
                data-asset-file-clash={f.clash ? "true" : undefined}
              >
                <td style={cellStyle} data-asset-file-scale>
                  {vector
                    ? strings.t(M.vector)
                    : strings.t(M.scaleAt, {
                        scale: formatScale(f.setting.scale),
                      })}
                </td>
                <td
                  style={{
                    ...cellStyle,
                    color: f.clash ? "var(--status-error)" : undefined,
                    overflowWrap: "anywhere",
                  }}
                  data-asset-file-name
                >
                  {f.fileName}
                </td>
                <td
                  style={{ ...cellStyle, textAlign: "end" }}
                  className="pg-value"
                  data-asset-file-pixels
                >
                  {vector
                    ? "—"
                    : px
                      ? strings.t(M.size, { w: px.width, h: px.height })
                      : strings.t(M.unknown)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {plan.some(
        (f) =>
          f.asset.elementIds.length > 0 &&
          !assetFormat(f.setting.format).vector,
      ) && (
        <div className="text-muted-foreground" data-asset-object-edge>
          {strings.t(M.objectEdge)}
        </div>
      )}
      {sizes.error !== null && (
        <div className="text-muted-foreground" data-asset-sizes-failed>
          {strings.t(M.readFailed, { error: sizes.error })}
        </div>
      )}
      {clashes.length > 0 ? (
        clashes.map((c) => (
          <div
            key={c.fileName}
            data-asset-name-clash={c.fileName}
            style={{ color: "var(--status-error)" }}
          >
            {strings.t(M.clash, {
              name: c.fileName,
              count: c.assets.length,
              assets: joined(t, c.assets),
            })}
          </div>
        ))
      ) : plan.length > 0 ? (
        <div data-asset-files-summary>
          {zipped
            ? strings.t(M.zipped, { count: plan.length, archive })
            : strings.t(M.separate, { count: plan.length })}
        </div>
      ) : null}
    </section>
  );
}

const tableStyle: CSSProperties = {
  width: "100%",
  borderCollapse: "collapse",
  tableLayout: "fixed",
};

const cellStyle: CSSProperties = {
  textAlign: "start",
  fontWeight: "normal",
  padding: "2px 4px 2px 0",
  verticalAlign: "top",
};

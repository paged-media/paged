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
// Shown where the engine cannot draw the workbook (sheet ADR 546).

import { useEffect, useRef, type CSSProperties } from "react";

import type { BundleHost } from "@paged-media/plugin-api";
import { useStrings } from "@paged-media/strings";

import { WORKSHEET } from "../messages";
import type { WorkbookSession } from "../session";
import { useSessionView } from "./surface-link";
import type { ViewCanvas } from "./view-canvas";

/** A button on the sheet's white, in every theme. */
const onPaper: CSSProperties = { color: "#1a1a1a" };

/** Nothing can be shown: the workbook is whole, and can be taken away. */
export function NoDisplay({
  host,
  session,
  canvas,
  lost,
}: {
  host: BundleHost;
  session: WorkbookSession;
  canvas: ViewCanvas;
  lost: boolean;
}) {
  const { t } = useStrings();
  const draft = useSessionView(
    session,
    () => session.cellEditState()?.text ?? null,
  );
  const again = useRef<HTMLButtonElement | null>(null);
  useEffect(() => again.current?.focus(), []);
  const copy = (text: string) => void navigator.clipboard?.writeText(text);
  const details = [
    `state: ${canvas.state}`,
    `gpu: ${"gpu" in navigator}`,
    `secure: ${globalThis.isSecureContext}`,
    `reason: ${canvas.why ?? "-"}`,
    `size: ${canvas.size?.deviceWidth ?? 0}x${canvas.size?.deviceHeight ?? 0}`,
    `browser: ${navigator.userAgent}`,
  ].join("\n");
  return (
    <div
      role="alert"
      data-testid="sheet-no-display"
      style={{
        position: "absolute",
        inset: 0,
        zIndex: 5,
        display: "grid",
        placeItems: "center",
        background: lost ? "rgba(255,255,255,0.86)" : "#ffffff",
        color: "#1a1a1a",
        font: "14px var(--font-sans, sans-serif)",
      }}
    >
      <div style={{ maxWidth: 440, padding: 20, textAlign: "center" }}>
        <p style={{ margin: 0, fontWeight: 600 }}>
          {t(lost ? WORKSHEET.lost : WORKSHEET.needsGpu)}
        </p>
        <p style={{ margin: "8px 0 16px" }}>
          {t(
            lost
              ? WORKSHEET.lostHelp
              : canvas.state === "engine"
                ? WORKSHEET.engineHelp
                : WORKSHEET.needsGpuHelp,
          )}
        </p>
        <div
          style={{
            display: "flex",
            gap: 8,
            justifyContent: "center",
            flexWrap: "wrap",
          }}
        >
          <button
            ref={again}
            type="button"
            className="pg-outline-button pg-primary-button"
            onClick={canvas.retry}
          >
            {t(WORKSHEET.retry)}
          </button>
          <button
            type="button"
            className="pg-outline-button"
            style={onPaper}
            onClick={() => {
              const copy = session.saveWorkbook();
              if (copy)
                void host.shell.saveFile({
                  suggestedName: copy.fileName,
                  bytes: copy.bytes,
                });
            }}
          >
            {t(WORKSHEET.saveCopy)}
          </button>
          {draft ? (
            <button
              type="button"
              className="pg-outline-button"
              style={onPaper}
              onClick={() => copy(draft)}
            >
              {t(WORKSHEET.copyEntry)}
            </button>
          ) : null}
          <button
            type="button"
            className="pg-outline-button"
            style={onPaper}
            onClick={() => copy(details)}
          >
            {t(WORKSHEET.copyDetails)}
          </button>
        </div>
      </div>
    </div>
  );
}

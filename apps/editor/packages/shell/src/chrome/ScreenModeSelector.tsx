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

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { useStrings } from "@paged-media/strings";

import {
  SCREEN_MODES,
  useScreenMode,
  type ScreenMode,
} from "../state/screen-mode-context";
import { SCREEN_MODE } from "./messages";

// Concept 1 (T7) — the screen-mode control at the foot of the rail.
// Cycles Normal / Preview / Bleed / Slug / Presentation. View state
// only; nothing is written to the document.

const MODE_GLYPH: Record<ScreenMode, string> = {
  normal: "▢",
  preview: "◼",
  bleed: "▣",
  slug: "▦",
  presentation: "⬛",
};

/**
 * The screen mode's button and menu. `placement` is where the menu opens:
 * beside the rail's foot (`side`) or below the bar's field (`below`).
 * The open menu takes the focus; Escape closes it and gives the focus back
 * to the button (Direct Layout 09.36).
 */
export function ScreenModeSelector({
  placement = "side",
}: { placement?: "side" | "below" } = {}) {
  const strings = useStrings();
  const { screenMode, setScreenMode } = useScreenMode();
  const [open, setOpen] = useState(false);
  const current = SCREEN_MODES.find((m) => m.mode === screenMode);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    menuRef.current
      ?.querySelector<HTMLElement>('[aria-checked="true"], [role^="menuitem"]')
      ?.focus();
  }, [open]);
  const close = () => {
    setOpen(false);
    buttonRef.current?.focus();
  };

  return (
    <div style={{ position: "relative" }}>
      <button
        ref={buttonRef}
        type="button"
        title={strings.t(SCREEN_MODE.title, {
          mode: current?.label ?? screenMode,
        })}
        data-screen-mode={screenMode}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        style={buttonStyle}
      >
        <span
          aria-hidden
          style={{ fontSize: "var(--dock-text)", lineHeight: 1 }}
        >
          {MODE_GLYPH[screenMode]}
        </span>
      </button>
      {open && (
        <>
          <div
            style={backdropStyle}
            onClick={() => setOpen(false)}
            aria-hidden
          />
          <div
            ref={menuRef}
            style={placement === "below" ? menuBelowStyle : menuStyle}
            role="menu"
            onKeyDown={(e) => {
              if (e.key !== "Escape") return;
              e.preventDefault();
              e.stopPropagation();
              close();
            }}
          >
            {SCREEN_MODES.map(({ mode, label }) => (
              <button
                key={mode}
                type="button"
                role="menuitemradio"
                aria-checked={mode === screenMode}
                data-screen-mode-option={mode}
                onClick={() => {
                  setScreenMode(mode);
                  close();
                }}
                style={
                  mode === screenMode
                    ? { ...itemStyle, ...itemActiveStyle }
                    : itemStyle
                }
              >
                <span aria-hidden style={{ width: 16 }}>
                  {MODE_GLYPH[mode]}
                </span>
                {label}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

const buttonStyle: CSSProperties = {
  width: "max(30px, var(--target, 28px))",
  height: "var(--target, 28px)",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  border: "1px solid var(--chrome-divider)",
  borderRadius: 5,
  background: "var(--elevated)",
  color: "var(--chrome-icon)",
  cursor: "pointer",
  padding: 0,
};

const backdropStyle: CSSProperties = {
  position: "fixed",
  inset: 0,
  zIndex: 49,
};

const menuStyle: CSSProperties = {
  position: "absolute",
  left: "calc(100% + 4px)",
  bottom: 0,
  zIndex: 50,
  display: "flex",
  flexDirection: "column",
  minWidth: 150,
  padding: 4,
  borderRadius: 6,
  border: "1px solid var(--chrome-divider)",
  background: "var(--elevated)",
  boxShadow: "var(--shadow-pop)",
};

const menuBelowStyle: CSSProperties = {
  ...menuStyle,
  left: 0,
  top: "calc(100% + 4px)",
  bottom: "auto",
};

const itemStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 8,
  height: "var(--target, 28px)",
  padding: "0 8px",
  border: "none",
  borderRadius: 4,
  background: "transparent",
  color: "var(--chrome-menu-text)",
  cursor: "pointer",
  fontSize: "var(--dock-text)",
  textAlign: "left",
};

const itemActiveStyle: CSSProperties = {
  background: "var(--chrome-slot-active)",
  color: "var(--chrome-icon-active)",
};

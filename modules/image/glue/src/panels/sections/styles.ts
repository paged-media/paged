// Shared panel styles (moved out of image-panel.tsx so sections can
// live in their own files without copying them).

import type { CSSProperties } from "react";
import { chrome, font, space } from "@paged-media/panel-kit";

export const row: CSSProperties = {
  display: "flex",
  justifyContent: "space-between",
  alignItems: "center",
  gap: space[2],
  minHeight: "var(--target, 28px)",
};

export const kicker: CSSProperties = {
  fontSize: "var(--dock-text, 14px)",
  fontWeight: 600,
};

export const sectionTitle: CSSProperties = {
  ...kicker,
  marginTop: space[3],
  marginBottom: space[1],
};

export const mono: CSSProperties = {
  fontFamily: font.mono,
};

export const note: CSSProperties = {
  fontSize: "var(--dock-text-2, 13px)",
  color: "var(--pg-text-secondary)",
  marginTop: space[1],
};

/** The panel's own heading: a plain title, not a kicker. */
export const panelTitle: CSSProperties = {
  fontSize: "var(--dock-text, 14px)",
  fontWeight: 600,
  margin: `0 0 ${space[1]}`,
};

/** The commit bar: Apply, Reset and the status line stay in view while
 *  the sections below scroll. Bleeds over the panel padding so the
 *  sections do not show through at its edges. */
export const actionBar: CSSProperties = {
  background: "var(--pg-panel)",
  margin: "calc(-1 * var(--density-pad, 12px))",
  marginBottom: 0,
  padding: "var(--density-pad, 12px)",
  paddingBottom: space[2],
  borderBottom: `1px solid ${chrome.divider}`,
};

/** A small colour chip beside a colour select (the select itself keeps
 *  the theme's surface, so its text stays readable). */
export const swatch = (css: string): CSSProperties => ({
  display: "inline-block",
  width: 14,
  height: 14,
  flex: "none",
  borderRadius: 3,
  border: "1px solid var(--pg-border)",
  background: css,
});

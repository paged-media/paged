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

// Font family and face on the text bar (studies 09.17, 09.19). The family
// select lists the document's families as the engine resolves them
// (`fonts`, v91): a family the text asks for that no face serves is named
// as it is asked ("Newsreader (missing)"), never silently, and beside it
// the face that sets the text meanwhile ("Fallback Inter Regular") and the
// way to the review of what stands in for what (Fonts, `paged.fonts`).
// Nothing here substitutes a font: the text keeps the font it asks for,
// and the warning stays until the face is there.

import type { FontSummary } from "@paged-media/client";
import {
  useCollection,
  useContentSelection,
  useObjectProperty,
  useRegistries,
} from "@paged-media/shell";
import { useStrings } from "@paged-media/strings";
import { Icon } from "@paged-media/ui";

import { PICK } from "./picker-messages";
import { readingOf, TextSelect } from "./select";

/** A family the text asks for, as the engine resolves it: missing, and the
 *  face that sets it meanwhile ("Inter Regular"; null: none does). */
export function familyStanding(
  fonts: readonly FontSummary[],
  family: string,
): { missing: boolean; fallback: string | null } {
  const f = fonts.find((x) => x.family === family);
  if (!f) return { missing: false, fallback: null };
  const substituted = f.faces?.find((r) => r.substituted);
  const missing = f.isMissing === true || substituted !== undefined;
  const face = substituted ?? f.faces?.[0];
  const fallback = face?.resolvedFamily
    ? [face.resolvedFamily, face.resolvedStyle].filter(Boolean).join(" ")
    : null;
  return { missing, fallback: missing ? fallback : null };
}

export function FontFamily() {
  const strings = useStrings();
  const registries = useRegistries();
  const field = useObjectProperty({
    path: "characterFontFamily",
    scope: "content",
  });
  const fonts = useCollection<FontSummary>("fonts") ?? [];
  const { contentSelection } = useContentSelection();
  const reading = readingOf(field, !!contentSelection);
  const family = reading.kind === "value" ? reading.value : null;
  const standing =
    family !== null && family !== ""
      ? familyStanding(fonts, family)
      : { missing: false, fallback: null };
  const name = (f: string) =>
    f === ""
      ? strings.t(PICK.defaultFamily)
      : familyStanding(fonts, f).missing
        ? strings.t(PICK.missingFamily, { family: f })
        : f;
  const options = fonts.map((f) => [f.family, name(f.family)] as const);
  const title =
    standing.missing && family
      ? standing.fallback
        ? strings.t(PICK.missingTitle, {
            family,
            fallback: standing.fallback,
          })
        : strings.t(PICK.missingNoFallback, { family })
      : strings.t(PICK.font);
  return (
    <span
      data-font-family-control=""
      data-font-missing={standing.missing ? family : undefined}
      style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
    >
      <TextSelect
        field={field}
        label={strings.t(PICK.font)}
        title={title}
        testId="font-family"
        options={options}
        nameOf={name}
        width={132}
        before={
          standing.missing ? (
            <span
              role="img"
              data-missing-font-mark=""
              aria-label={strings.t(PICK.missingFont)}
              title={title}
              style={{
                color: "var(--pg-warn, #b45309)",
                display: "inline-flex",
              }}
            >
              <Icon name="ui-warn" size={12} />
            </span>
          ) : null
        }
      />
      {standing.missing ? (
        <>
          <span data-font-fallback="" title={title} style={note}>
            {standing.fallback
              ? strings.t(PICK.fallback, { face: standing.fallback })
              : strings.t(PICK.noFallback)}
          </span>
          <button
            type="button"
            data-font-review=""
            title={strings.t(PICK.reviewUsesTitle)}
            onClick={() =>
              void registries.commands
                .invoke("paged.panel.show.paged.fonts")
                .catch(() => {})
            }
            style={linkButton}
          >
            {strings.t(PICK.reviewUses)}
          </button>
        </>
      ) : null}
    </span>
  );
}

export function FontFace() {
  const strings = useStrings();
  const field = useObjectProperty({
    path: "characterFontStyle",
    scope: "content",
  });
  const familyField = useObjectProperty({
    path: "characterFontFamily",
    scope: "content",
  });
  const fonts = useCollection<FontSummary>("fonts") ?? [];
  const { contentSelection } = useContentSelection();
  const fam = readingOf(familyField, !!contentSelection);
  const summary =
    fam.kind === "value" ? fonts.find((f) => f.family === fam.value) : null;
  const styles = [
    ...new Set([
      ...(summary?.styles ?? []),
      ...(summary?.faces ?? [])
        .map((r) => r.requestedStyle)
        .filter((s): s is string => !!s),
    ]),
  ];
  const name = (s: string) => (s === "" ? strings.t(PICK.defaultFace) : s);
  return (
    <TextSelect
      field={field}
      label={strings.t(PICK.face)}
      testId="font-face"
      options={styles.map((s) => [s, name(s)] as const)}
      nameOf={name}
      width={72}
    />
  );
}

const note: React.CSSProperties = {
  fontSize: 11.5,
  color: "var(--pg-muted-fg)",
  whiteSpace: "nowrap",
};

const linkButton: React.CSSProperties = {
  padding: "2px 4px",
  border: "none",
  background: "transparent",
  color: "var(--pg-link)",
  fontSize: 12,
  cursor: "pointer",
  whiteSpace: "nowrap",
};

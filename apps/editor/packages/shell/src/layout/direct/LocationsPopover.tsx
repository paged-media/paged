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

// Locations (the brief's 07.10): the shelf's way through the navigation
// history (state/navigation-history.ts), with the location trail's places
// (state/location-trail.tsx):
//
//   Recent locations
//   Current view    pp. 6–7 · Fit spread · 61%
//   Back to         p. 9 · Final frame · 125%
//                   p. 8 · Row 3, Column 2 · 180%
//   Forward to      …
//   Return to the object, selection and view you left.   [Back to p. 9]
//
// A row goes straight to its place: the places it passes stay for the way
// back, as a browser's history list does. A return restores the camera and
// the recorded selection; it is not an undo step and opens no panel. The
// list is read when the popover opens.

import { defineMessages, useStrings } from "@paged-media/strings";
import {
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type ReactNode,
} from "react";

import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "../../components/ui/popover";
import { Icon } from "../../icons";
import {
  useCamera,
  useNavigationHistoryState,
} from "../../state/camera-context";
import { useOptionalDocument } from "../../state/document-context";
import {
  locationParts,
  locationText,
  LOCATIONS,
} from "../../state/location-trail";
import type { Location, NavigationEntry } from "../../state/navigation-history";

export const LOCATIONS_POPOVER = defineMessages(
  "shell.directLayout.locations",
  {
    open: "Locations",
    heading: "Recent locations",
    current: "Current view",
    backTo: "Back to",
    forwardTo: "Forward to",
    none: "No places yet. A jump to a page, a fit or a search result leaves one here.",
    hint: "Return to the object, selection and view you left.",
    backToPlace: "Back to {place}",
  },
);

/** The shelf's button and its popover. */
export function LocationsButton() {
  const strings = useStrings();
  const [open, setOpen] = useState(false);
  const counts = useNavigationHistoryState();
  const label = strings.t(LOCATIONS_POPOVER.open);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        data-dl-locations
        aria-label={label}
        title={label}
        data-back={counts.back}
        style={buttonStyle}
      >
        <Icon name="ui-history" size={14} />
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="end"
        sideOffset={6}
        aria-label={strings.t(LOCATIONS_POPOVER.heading)}
        data-dl-locations-popover=""
        style={popoverStyle}
      >
        {open && <LocationsList onDone={() => setOpen(false)} />}
      </PopoverContent>
    </Popover>
  );
}

function LocationsList({ onDone }: { onDone: () => void }) {
  const strings = useStrings();
  const { navigation } = useCamera();
  const trail = useSyncExternalStore(
    navigation.subscribe,
    navigation.trail,
    navigation.trail,
  );
  // The view now, as the popover opens.
  const [here] = useState(() => navigation.here());
  const pageIds = (useOptionalDocument()?.handle?.pageIds ?? []).map(String);
  const words = (entry: NavigationEntry) =>
    entry.location
      ? locationText(entry.location, pageIds)
      : strings.t(LOCATIONS.zoom, {
          percent: Math.round(entry.camera.scale * 100),
        });
  const go = (steps: number) => {
    onDone();
    navigation.travel(steps);
  };
  const first = trail.back[0];
  const firstPlace = first?.location
    ? shortPlace(first.location, pageIds)
    : first
      ? words(first)
      : "";
  return (
    <div style={listStyle}>
      <div style={headingStyle}>{strings.t(LOCATIONS_POPOVER.heading)}</div>
      {here && (
        <Row
          kind={strings.t(LOCATIONS_POPOVER.current)}
          text={locationText(here, pageIds)}
          current
        />
      )}
      {trail.back.length === 0 && trail.forward.length === 0 && (
        <p style={noteStyle}>{strings.t(LOCATIONS_POPOVER.none)}</p>
      )}
      {trail.back.length > 0 && (
        <Section title={strings.t(LOCATIONS_POPOVER.backTo)}>
          {trail.back.map((entry, i) => (
            <li key={`b${i}`}>
              <button
                type="button"
                data-dl-location-back={i}
                onClick={() => go(-(i + 1))}
                style={rowButtonStyle}
              >
                {words(entry)}
              </button>
            </li>
          ))}
        </Section>
      )}
      {trail.forward.length > 0 && (
        <Section title={strings.t(LOCATIONS_POPOVER.forwardTo)}>
          {trail.forward.map((entry, i) => (
            <li key={`f${i}`}>
              <button
                type="button"
                data-dl-location-forward={i}
                onClick={() => go(i + 1)}
                style={rowButtonStyle}
              >
                {words(entry)}
              </button>
            </li>
          ))}
        </Section>
      )}
      <p style={noteStyle}>{strings.t(LOCATIONS_POPOVER.hint)}</p>
      <div style={footStyle}>
        <button
          type="button"
          data-dl-location-back-one
          disabled={!first}
          onClick={() => go(-1)}
          style={primaryStyle}
        >
          {first
            ? strings.t(LOCATIONS_POPOVER.backToPlace, { place: firstPlace })
            : strings.t(LOCATIONS_POPOVER.backTo)}
        </button>
      </div>
    </div>
  );
}

/** A place by its pages, else by what was selected ("p. 9"). */
function shortPlace(location: Location, pageIds: readonly string[]): string {
  const { pages, label, zoom } = locationParts(location, pageIds);
  return pages || label || zoom;
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title}>
      <div style={kindStyle}>{title}</div>
      <ul style={ulStyle}>{children}</ul>
    </section>
  );
}

function Row({
  kind,
  text,
  current = false,
}: {
  kind: string;
  text: string;
  current?: boolean;
}) {
  return (
    <div data-dl-location-current={current || undefined} style={currentStyle}>
      <span style={kindStyle}>{kind}</span>
      <span aria-current={current ? "location" : undefined}>{text}</span>
    </div>
  );
}

// ── visuals: theme roles and density variables only ──────────────────

const buttonStyle: CSSProperties = {
  flexShrink: 0,
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  width: 26,
  height: 26,
  padding: 0,
  border: "none",
  borderRadius: "var(--density-field-radius)",
  background: "transparent",
  color: "var(--pg-text-primary)",
  cursor: "pointer",
};

const popoverStyle: CSSProperties = {
  width: 320,
  padding: 0,
  background: "var(--pg-panel)",
  color: "var(--pg-text-primary)",
  border: "1px solid var(--pg-group-perimeter)",
  borderRadius: "var(--density-panel-radius)",
  boxShadow: "var(--shadow-floating)",
};

const listStyle: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 8,
  padding: 12,
  fontSize: "var(--dock-text)",
};

const headingStyle: CSSProperties = {
  fontWeight: 600,
  fontSize: "var(--dock-text)",
};

const kindStyle: CSSProperties = {
  fontSize: "var(--dock-text-2)",
  color: "var(--pg-text-secondary)",
};

const currentStyle: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 2,
};

const ulStyle: CSSProperties = {
  listStyle: "none",
  margin: "2px 0 0",
  padding: 0,
  display: "flex",
  flexDirection: "column",
  gap: 2,
};

const rowButtonStyle: CSSProperties = {
  width: "100%",
  textAlign: "left",
  padding: "4px 6px",
  border: "none",
  borderRadius: "var(--density-field-radius)",
  background: "transparent",
  color: "var(--pg-link)",
  fontFamily: "var(--font-sans)",
  fontSize: "var(--dock-text)",
  cursor: "pointer",
};

const noteStyle: CSSProperties = {
  margin: 0,
  fontSize: "var(--dock-text-2)",
  color: "var(--pg-text-secondary)",
};

const footStyle: CSSProperties = {
  display: "flex",
  justifyContent: "flex-end",
};

const primaryStyle: CSSProperties = {
  height: "var(--density-control-h)",
  padding: "0 12px",
  border: "none",
  borderRadius: "var(--density-field-radius)",
  background: "var(--pg-tool-active)",
  color: "var(--pg-tool-active-fg)",
  fontFamily: "var(--font-sans)",
  fontSize: "var(--dock-text)",
  fontWeight: 600,
  cursor: "pointer",
};

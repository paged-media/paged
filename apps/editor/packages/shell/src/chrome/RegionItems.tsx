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

// The contents of a region that holds commands and host components: the
// header's right-hand cluster when a profile lists it, and the actions bar
// (docs/composable-editor.md §5.2). A command id renders as a button that
// invokes it and greys while it does not apply (ADR 249), saying why as a
// menu row does (ADR 1218): the reason is its tooltip and its description,
// and the button keeps its focus so that both can be read. Where the menus
// grey the command by more than its own needs (Undo with nothing to undo),
// the button follows them. The host's Submit is the filled button; a group renders
// its items together; `host` leaves a slot the embedding host fills
// (plan task E5). An id no command answers to renders nothing.

import { Fragment, useId } from "react";
import { useStrings } from "@paged-media/strings";

import { Button } from "../components/ui/button";
import type { RegionItem } from "../profile/types";
import { entryApplicability } from "../registries/types";
import { useRegistryView } from "../state/live";
import { useOptionalPaged } from "../state/paged-editor";
import { useRegistries } from "../state/registries-context";
import {
  touchTargetStyle,
  useCompactLayout,
  useTouchSized,
} from "../state/compact";
import { WhyNote, whyIdOf } from "./menu/why";
import { REGIONS } from "./messages";

/** What the host's customer came to do: the one filled button. */
const PRIMARY = "paged.host.submit";

/** Whether an actions bar with these items can share the header's row: it
 *  holds only what stands at its end. A host that fills the bar's start too
 *  (its own Back, a price) lays the bar out itself. */
export function endsOnly(items: readonly RegionItem[]): boolean {
  const spacer = (item: RegionItem | undefined) =>
    typeof item === "object" && item.kind === "spacer";
  return spacer(items[0]) && !items.slice(1).some(spacer);
}

/** A command as a button. `label`: its name here, in place of its title,
 *  which is then the tooltip. */
export function CommandButton({ id, label }: { id: string; label?: string }) {
  const registries = useRegistries();
  const commands = useRegistryView(registries.commands);
  const menus = useRegistryView(registries.menus);
  const paged = useOptionalPaged();
  // A fill shape on a phone or tablet: every button is a touch target
  // (editor ADR 294).
  const touch = touchTargetStyle(useTouchSized());
  // On a phone the header's commands and Submit fit one row of 360 px.
  const tight = useCompactLayout() !== null ? { paddingInline: 8 } : null;
  const whyId = whyIdOf("region", useId());

  const command = commands.get(id);
  if (!command || commands.offered?.(id) === false) return null;
  const route = menus.route(id);
  const verdict = entryApplicability(
    route?.when,
    id,
    commands,
    () => paged,
    route?.applicability,
  );
  const here = verdict.state === "here";
  const reason = here ? undefined : verdict.reason;
  const primary = id === PRIMARY;
  return (
    <Fragment>
      <Button
        size="sm"
        variant={primary ? "default" : label ? "outline" : "ghost"}
        data-region-command={id}
        data-region-primary={primary ? "" : undefined}
        style={primary ? touch : { ...touch, ...tight }}
        disabled={!here && reason === undefined}
        className="aria-disabled:cursor-default aria-disabled:opacity-50"
        {...(reason === undefined
          ? label
            ? { title: command.title }
            : {}
          : {
              "aria-disabled": true,
              "aria-describedby": whyId,
              title: reason,
            })}
        onClick={() => {
          if (here) void commands.invoke(id);
        }}
      >
        {label ?? command.title}
      </Button>
      {reason === undefined ? null : <WhyNote id={whyId} text={reason} />}
    </Fragment>
  );
}

export function RegionItems({ items }: { items: readonly RegionItem[] }) {
  const render = (item: RegionItem, key: string) => {
    if (typeof item === "string") return <CommandButton key={key} id={item} />;
    switch (item.kind) {
      case "separator":
        return (
          <span
            key={key}
            aria-hidden
            style={{
              width: 1,
              alignSelf: "stretch",
              background: "var(--chrome-border)",
            }}
          />
        );
      case "spacer":
        return <span key={key} aria-hidden style={{ flex: 1 }} />;
      case "host":
        return <div key={key} data-host-component={item.id} />;
      case "group":
        return (
          <div
            key={key}
            role="group"
            data-region-group={item.id}
            style={{ display: "flex", alignItems: "center", gap: 4 }}
          >
            {item.items.map((child, i) => render(child, `${key}.${i}`))}
          </div>
        );
    }
  };

  return <Fragment>{items.map((item, i) => render(item, String(i)))}</Fragment>;
}

/** The actions bar: a row of host actions and commands, full width, or
 *  (`beside`) at the end of the header's row. */
export function ActionsBar({
  items,
  beside = false,
}: {
  items: readonly RegionItem[];
  beside?: boolean;
}) {
  const strings = useStrings();
  return (
    <div
      data-actions-bar
      role="toolbar"
      aria-label={strings.t(REGIONS.actions)}
      style={{
        display: "flex",
        alignItems: "center",
        gap: 8,
        padding: "6px 12px",
        ...(beside
          ? { flex: "1 0 auto" }
          : {
              borderBottom: "1px solid var(--chrome-border)",
              background: "var(--pg-bg)",
            }),
      }}
    >
      <RegionItems items={items} />
    </div>
  );
}

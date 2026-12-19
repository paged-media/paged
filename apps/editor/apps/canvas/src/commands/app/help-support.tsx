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

// Help's support rows (the Direct Layout brief's 08.10 and chapter 33):
// About Paged… shows the running versions, Copy version details copies
// them, and Report an issue… opens a report the user writes and reviews.
// Choosing a row never sends anything: the report leaves only when the
// user opens the issue form, in their browser, where they review it again
// before they submit it. The commands and the open state load with the
// editor; the two dialogs (`help-support-dialogs.tsx`) the first time one
// opens.

import { PROTOCOL_VERSION, ENGINE_VERSION } from "@paged-media/client";
import {
  type CommandContribution,
  createValueStore,
  Deferred,
  type EditorScope,
  lazyPart,
  placed,
  reportOperation,
  type RouteContribution,
  scoped,
  scopeOf,
  useScoped,
} from "@paged-media/shell";
import { defineMessages, t } from "@paged-media/strings";
import { useSyncExternalStore } from "react";

export const M = defineMessages("app.helpSupport", {
  about: "About Paged…",
  aboutTitle: "About Paged",
  copyVersion: "Copy version details",
  copied: "Version details copied",
  copyFailed: "copy the version details",
  close: "Close",
  report: "Report an issue…",
  reportTitle: "Report an issue",
  reportNote:
    "Nothing is sent from here. Open the issue form takes this report to GitHub in your browser, where you review it again before you submit it.",
  summary: "Summary",
  details: "What happened, and what you expected",
  includeVersions: "Include the version details",
  copyReport: "Copy report",
  reportCopied: "Report copied",
  openForm: "Open the issue form",
  cancel: "Cancel",
});

export const ABOUT_COMMAND = "paged.help.version";
export const COPY_VERSION_COMMAND = "paged.help.copyVersion";
export const REPORT_ISSUE_COMMAND = "paged.help.reportIssue";

const ISSUE_FORM = "https://github.com/paged-media/paged/issues/new";

/** The build that runs: the editor's stamp when the build has one, the
 *  engine's package version and the wire protocol, and the browser. */
export function versionDetails(): string {
  const mode = import.meta.env.MODE as string | undefined;
  const editor =
    (import.meta.env.VITE_APP_VERSION as string | undefined) ??
    (mode ? `development build (${mode})` : "development build");
  const lines = [
    `Paged editor ${editor}`,
    `Engine ${ENGINE_VERSION}`,
    `Wire protocol ${PROTOCOL_VERSION}`,
  ];
  if (typeof navigator !== "undefined") lines.push(navigator.userAgent);
  return lines.join("\n");
}

/** The issue form's address with the report filled in: the summary as
 *  its title, the description and (when asked) the versions as its body. */
export function issueFormUrl(
  summary: string,
  details: string,
  versions: string | null,
): string {
  const body = [details.trim(), versions ? `---\n${versions}` : ""]
    .filter(Boolean)
    .join("\n\n");
  const query = new URLSearchParams({ title: summary.trim(), body });
  return `${ISSUE_FORM}?${query.toString()}`;
}

type Dialog = "about" | "report" | null;
const OPEN = scoped("helpSupportDialog", () => createValueStore<Dialog>(null));

export function openHelpDialog(scope: EditorScope, which: Dialog): void {
  scope.get(OPEN).set(which);
}

/** Which of the two dialogs is open, if one is. */
export function openHelpDialogOf(scope: EditorScope): Dialog {
  return scope.get(OPEN).get();
}

/** Copy `text`, and say whether it was copied. */
export async function copy(paged: unknown, text: string, done: string) {
  try {
    await navigator.clipboard.writeText(text);
    reportOperation(paged, {
      action: t(M.copyFailed),
      outcome: "success",
      title: done,
      document: "unchanged",
      prominent: true,
      source: "paged.help",
    });
  } catch (error) {
    reportOperation(paged, {
      action: t(M.copyFailed),
      outcome: "recoverable-failure",
      reason: error instanceof Error ? error.message : String(error),
      document: "unchanged",
      source: "paged.help",
    });
  }
}

export const HELP_SUPPORT_COMMANDS: CommandContribution[] = [
  {
    id: ABOUT_COMMAND,
    get title() {
      return t(M.about);
    },
    category: "Help",
    handler: (paged) => openHelpDialog(scopeOf(paged), "about"),
  },
  {
    id: COPY_VERSION_COMMAND,
    get title() {
      return t(M.copyVersion);
    },
    category: "Help",
    handler: (paged) => copy(paged, versionDetails(), t(M.copied)),
  },
  {
    id: REPORT_ISSUE_COMMAND,
    get title() {
      return t(M.report);
    },
    category: "Help",
    handler: (paged) => openHelpDialog(scopeOf(paged), "report"),
  },
];

export const HELP_SUPPORT_MENU_ITEMS: RouteContribution[] = [
  placed(REPORT_ISSUE_COMMAND),
  placed(COPY_VERSION_COMMAND),
  placed(ABOUT_COMMAND),
];

const AboutDialog = lazyPart(() =>
  import("./help-support-dialogs").then((m) => ({ default: m.AboutDialog })),
);
const ReportDialog = lazyPart(() =>
  import("./help-support-dialogs").then((m) => ({ default: m.ReportDialog })),
);

/** The About and Report dialogs, one at a time. */
export function HelpSupportDialogs() {
  const store = useScoped(OPEN);
  const open = useSyncExternalStore(store.subscribe, store.get, store.get);
  const close = () => store.set(null);
  if (open === null) return null;
  return (
    <Deferred onFailed={close}>
      {open === "about" ? (
        <AboutDialog close={close} />
      ) : (
        <ReportDialog close={close} />
      )}
    </Deferred>
  );
}

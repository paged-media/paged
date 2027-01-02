// Data Merge (campaign Wave 5; engine ADR 1350). The merge is the engine's:
// `doc.dataMerge({ records }, options)` on paged's object model (`host.model`,
// one `paged.*` run) reads the record TEMPLATE off its page, lays the records
// out with paged.data's planner (InDesign's Single / Multiple Record layout,
// verified against the recordings in conformance/indesign-merge), writes the
// pages, frames, text, formatting, images and labels as ONE batch (one undo
// step) and measures every merged text for overset. The command line
// (`paged data merge`), scripts and the servers merge through the same
// function (`paged-merge`), so there is one implementation.
//
// What stays here: handing the engine the query's records (data-js's
// `merge_records`) and the session's choices (the template page, the image
// placeholders, the labels and the mutations that clear an earlier run of the
// merge), and turning the engine's report into this bundle's `MergeResult`.
// The measure of placed text (data ADR 564: `storyFont`, `storyFaces`,
// `measureWords`) is the issues lane's, beside it.

// An application whose documents are data templates (editor ADR 1265, 1266;
// data ADR 574): the document kind, the panel with its four steps, the views
// in the centre and the commands. In a publication none of it stands but the
// commands, which decline.

import type { BundleHost } from "@paged-media/plugin-api";
import { contributePanel } from "@paged-media/plugin-sdk";
import { defineMessages, t } from "@paged-media/strings";

import type { DataSourceSession } from "../session";
import type { WorkflowStepId } from "../workflow";
import { WORKSPACE_PANEL_ID } from "../workspace";
import { makePagesView } from "./pages-view";
import { makeStart } from "./start";
import { makeStepsPanel, stepOf } from "./steps-panel";
import { createStudio, PAGES_VIEW, START_VIEW, type Studio } from "./studio";
import { contributeTemplateKind, keepsTemplates } from "./template-kind";

const M = defineMessages("data.application", {
  panel: "Data",
  startView: "The data of the template",
  pagesView: "Pages made of the template",
  replaceData: "Replace the data…",
  showTemplate: "Show the template",
  generatePages: "Generate the pages",
  savePages: "Save the pages as a project…",
  exportPagesPdf: "Export the pages as PDF…",
});

const COMMANDS = {
  replaceData: (studio: Studio) => studio.chooseFile(),
  showTemplate: (studio: Studio) => studio.go("bindings"),
  generatePages: (studio: Studio) => studio.generate(),
  savePages: (studio: Studio) => studio.savePages(),
  exportPagesPdf: (studio: Studio) => studio.exportPdf(),
} as const;

/** The application's commands. In a publication they are there and decline,
 *  as those of the other applications do. */
export function contributeDataCommands(
  host: BundleHost,
  studio: Studio | null,
): void {
  for (const name of Object.keys(COMMANDS) as (keyof typeof COMMANDS)[])
    host.contribute.command({
      id: `media.paged.data.command.${name}`,
      title: t(M[name]),
      category: "Data",
      when: () => studio?.get().open ?? false,
      handler: async () => void (studio && (await COMMANDS[name](studio))),
    });
}

export interface DataApplication {
  studio: Studio;
  /** Show the step of the panel that holds `step` of the workflow. */
  showStep(step: WorkflowStepId): void;
  dispose(): void;
}

/** Null where the editor keeps publications. */
export function contributeDataApplication(
  host: BundleHost,
  session: DataSourceSession,
  today: number,
): DataApplication | null {
  if (!keepsTemplates(host)) return null;
  const studio = createStudio(host, session, {
    today,
    show(view) {
      if (host.supports("shell.views@1")) host.shell.showView(view);
    },
  });
  const { Start, StartView } = makeStart(host, studio);
  const kind = contributeTemplateKind(host, { studio, start: Start });
  if (!kind.active) {
    kind.dispose();
    studio.dispose();
    return null;
  }
  contributePanel(host, {
    id: WORKSPACE_PANEL_ID,
    title: t(M.panel),
    icon: "ui-flow",
    component: makeStepsPanel(host, session, studio),
    defaultDock: "left",
  });
  if (host.supports("shell.views@1")) {
    host.contribute.view({
      id: START_VIEW,
      title: t(M.startView),
      render: StartView,
    });
    host.contribute.view({
      id: PAGES_VIEW,
      title: t(M.pagesView),
      render: makePagesView(studio),
    });
  }
  return {
    studio,
    showStep(step) {
      studio.go(stepOf(step));
      host.shell.openPanel(WORKSPACE_PANEL_ID);
    },
    dispose() {
      kind.dispose();
      studio.dispose();
    },
  };
}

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

import { useCallback, useEffect, useEffectEvent } from "react";
import {
  bindLocationCamera,
  useCamera,
  useCanvasClient,
  useContentSelection,
  useDocument,
  useEditorScope,
  useRegistries,
  useSelection,
  useEditContextStack,
  useOptionalTableSelection,
  type Arrival,
  moduleDocumentOf,
  prettyKey,
  caretKeysAreSystem,
  textIsDocument,
} from "@paged-media/shell";
import type { Camera } from "@paged-media/client";
import { problemsOf } from "../../panels/review/problems-store";
import { usePublicationIssuesSource } from "../../issues/publication-issues";
import { useLayoutChecks } from "../../issues/layout-check";
import { useActiveCheckJobSync } from "../../panels/output/job-check";
import { useDesignConstraintsSource } from "../../constraints/source";
import { useAutomaticCheckpoints } from "../../checkpoints/checkpoints";
import { usePublicationContractSource } from "../../contract/source";
import {
  useRememberLastDocument,
  useReopenLastDocument,
} from "../../document/session-continuity";
import { useCameraTween } from "../../ui/useAnimatedCamera";
import { usePathEditMode } from "../../ui/usePathEditMode";
import { frameHoldingCaret, useTextEditing } from "../../ui/useTextEditing";
import { useEditorInstance } from "../instance";
import { useDocumentReports } from "./use-document-reports";
import { useOutputWatch } from "../../panels/output/export-center/sources";
import { useHostWiring } from "./use-host-wiring";
import { useJournalWiring } from "./use-journal-wiring";
import { useActivePage } from "./use-active-page";
import { useCaretInView } from "./use-caret-in-view";
import { useTextReveal } from "./use-text-reveal";
import { usePageGoTo } from "./use-page-go-to";
import { usePageNavigator } from "./use-page-navigator";
import { registerCanvasCommands } from "../register-commands";
import { HostControls } from "../../control-bar/host-controls";
import { registerSearchProviders } from "../../search/register";

/**
 * Canvas-app integration: legacy keyboard + camera + text-editing
 * hooks that read from the shell contexts but key off canvas
 * specifics (page rect math, IDML mutation API). Mounted inside
 * PagedShell as a side-effect-only child: it draws nothing of its own.
 */
export function CanvasAppIntegration() {
  const instance = useEditorInstance();
  const client = useCanvasClient();
  const { camera, setCamera, viewportSize, peekViewportSize, navigation } =
    useCamera();
  const { handle, sourceName } = useDocument();
  const {
    contentSelection,
    setContentSelection,
    contentSelectionRef,
    setTypingStyle,
  } = useContentSelection();
  const registries = useRegistries();
  const { pages } = instance.services;
  const scope = useEditorScope();
  const problemsSink = problemsOf(scope);

  useDocumentReports(instance, client);
  // The brief's 21.03 and 21.08 — the documents opened through a module's
  // importer (the Export center's Source group) and the recent output jobs.
  useOutputWatch();
  // Editor ADR 1223 — the publication's issues, gathered for the markers,
  // the page overview and Publication health.
  usePublicationIssuesSource();
  // The check results (Direct Layout plan §3): the layout check after
  // every change, and the PDF check's job kept the active output job.
  useLayoutChecks();
  useActiveCheckJobSync();
  // Editor ADR 1233 — the design constraints, evaluated as the document
  // changes; what does not hold joins those issues.
  useDesignConstraintsSource();
  // Editor ADR 1234 — a checkpoint after every export.
  useAutomaticCheckpoints();
  // Editor ADR 1236 — the publication contract, assessed as the document
  // changes: the header's readiness and its unmet requirements as issues.
  usePublicationContractSource();
  // UX audit F-06 — the document open last comes back at the next start
  // (unless the recovery journal offers unsaved work first).
  useRememberLastDocument();
  useReopenLastDocument();

  useHostWiring(instance, registries, client);
  useJournalWiring(instance, registries, client, handle);
  // ADR-012 Tier 1 — the MENU path of the undo routing (the controller
  // owns the keyboard chords): while a modal context declares undo
  // ownership, Edit/Undo + Edit/Redo drive ITS op-log, not the document
  // stack. An effect event so the command closures (registered once per
  // effect run) always see the live stack without re-registering per
  // enter/exit.
  const editContextStack = useEditContextStack();
  const currentEditContext = useEffectEvent(() => editContextStack);
  // `paged.object.*` reads the LIVE element selection, for the same
  // reason the edit-context stack is: the command effect must not
  // re-register on every click.
  const selection = useSelection();
  const currentSelection = useEffectEvent(() => selection);
  // `paged.text.*` reads the LIVE content selection the same way.
  // The caret the last key left, which a render may not have seen yet.
  const currentContentSelection = useEffectEvent(
    () => contentSelectionRef.current,
  );
  // Direct Layout MN-3 — the table commands read the LIVE cell selection.
  const tableSelection = useOptionalTableSelection();
  const currentTableSelection = useEffectEvent(() => tableSelection);

  // `cameraDestination`: where the camera is heading while a tween runs
  // (the page keys and the fits step from there).
  const { animateTo: animateCamera, destination: cameraDestination } =
    useCameraTween(camera, setCamera);
  // An explicit navigation (a fit, a page key, a jump to a page, a story
  // or a revealed range): the place it leaves becomes the Back entry
  // (UXI-CAM-016, editor ADR "Navigation history and one current page").
  // eslint-disable-next-line no-restricted-syntax -- keeps an effect dependency stable (ADR 229)
  const navigateCamera = useCallback(
    (target: Camera, arrival?: Arrival) =>
      animateCamera(target, { record: true, arrival }),
    [animateCamera],
  );
  // The location trail's returns animate as every navigation does.
  useEffect(
    () =>
      bindLocationCamera(instance.scope, {
        animate: (target) => animateCamera(target),
        destination: cameraDestination,
      }),
    [instance.scope, animateCamera, cameraDestination],
  );
  // Back and Forward places belong to one document: a new one starts
  // with none, and each open one keeps its own.
  const historyDocId = handle?.docId ?? null;
  useEffect(() => {
    navigation.belongTo(historyDocId);
  }, [navigation, historyDocId]);
  useTextEditing({
    client,
    selection: contentSelection,
    currentSelection: () => contentSelectionRef.current,
    setSelection: setContentSelection,
    // useTextEditing calls these through the latest render's context.
    // An application's own document has its own keys (`KindHistoryKeys`).
    undoOwnedByContext: () =>
      !!editContextStack?.activeContribution?.onUndo ||
      moduleDocumentOf(instance.scope) !== null,
    // ED-1 — Escape out of the text is InDesign's: the frame that held
    // the caret becomes the selection and the Selection tool is in hand,
    // so the next key is a shortcut again rather than more text.
    staysInText: (at) =>
      textIsDocument(instance.scope) &&
      !at.cell &&
      !registries.subContexts.current(),
    holdTypingStyle: setTypingStyle,
    enterEndsList: () => textIsDocument(instance.scope),
    macCaretKeys: () =>
      caretKeysAreSystem(instance.scope) && prettyKey("cmd+x").startsWith("⌘"),
    onLeaveText: (left) => {
      if (textIsDocument(instance.scope)) return;
      selection.setActiveTool("select");
      void (async () => {
        const frameId = await frameHoldingCaret(client, left);
        if (!frameId) return;
        const applied = await client.setElementSelection(
          [{ kind: "textFrame", id: frameId }],
          "replace",
        );
        selection.setElementSelection(applied);
        selection.setElementGeometry(await client.elementGeometry(applied));
      })().catch(() => {
        /* worker reload / disconnect — the caret is gone either way */
      });
    },
  });
  usePathEditMode();

  useActivePage({ client, handle, camera, viewportSize, pages });
  useTextReveal({
    client,
    handle,
    camera,
    viewportSize,
    pages,
    setContentSelection,
    navigateCamera,
  });
  useCaretInView({ handle, viewportSize, setCamera, cameraDestination });
  usePageGoTo({ client, peekViewportSize, handle, pages, navigateCamera });
  usePageNavigator({
    instance,
    handle,
    viewportSize,
    cameraDestination,
    navigateCamera,
  });

  // The camera and the viewport as they are when a command runs. The
  // commands read them here, not from the registering effect's closure:
  // an effect that depended on the camera would drop and register every
  // command, menu item and keybinding again on each pan and zoom step.
  const liveView = useEffectEvent(() => {
    const [vw, vh] = viewportSize;
    // Editor ADR 287 — the fits keep the view's rotation.
    return { camera, viewportSize, vw, vh, rot: camera.rotation ?? 0 };
  });

  // SDK Phase 4 — register canvas-app commands + menu items +
  // keybindings. The handlers read the camera and the viewport when they
  // run (`liveView`); the effect re-runs when the document, the client or
  // a registry changes. The registries' dedupe-by-id contract means
  // re-registration is safe (the dispose from the previous run drops the
  // stale handler before we add the new one).
  useEffect(
    () =>
      registerCanvasCommands({
        instance,
        scope,
        client,
        handle,
        sourceName,
        registries,
        problemsSink,
        navigation,
        animateCamera,
        cameraDestination,
        navigateCamera,
        liveView,
        currentEditContext,
        currentSelection,
        currentContentSelection,
        currentTableSelection,
      }),
    [
      registries,
      instance,
      instance.surfaces,
      scope,
      client,
      handle,
      sourceName,
      animateCamera,
      navigateCamera,
      cameraDestination,
      navigation,
      problemsSink,
    ],
  );

  // Direct Layout MN-2 — what the palette finds besides commands: the
  // inspector's fields, the styles, glyphs, help, and the old menu paths.
  useEffect(() => {
    const registration = registerSearchProviders(registries, () => client);
    return () => registration.dispose();
  }, [registries, client]);

  // Editor ADR 1254 — the host's controls of the Direct Layout bar, and
  // its shared style preview while a review is open (09.20).
  return <HostControls registries={registries} />;
}

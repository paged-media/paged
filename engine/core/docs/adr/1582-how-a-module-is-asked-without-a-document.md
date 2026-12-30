# ADR 1582 — How a module's objects and commands are answered by one model

- **Status:** Accepted 2026-12-30.
- **Scope:** new crate `paged-module-model`; `paged-host` (`modules/model.rs`),
  `@paged-media/helpers/module-model`. Extends ADR 1539, applies PM-0026. First users:
  `slide-model` (slide ADR 729) and `doc-model` (doc ADR 632).

## Context

ADR 1539 gives a host without JavaScript the modules' objects and commands. A module that keeps the
editor's own implementation beside it has two, which drift. The two hosts hold a document in
different ways: the application host has the engine in hand, the editor's bundle asks a worker for
every read, asynchronously. An implementation that takes a document cannot serve both.

## Decision

1. **A module's model is one function: what is asked, and what has been read so far, give the next
   step.** `Ask` is a property, a list, a write or a command. The answer is `Read` (these are still
   missing, ask again), `Write` (one batch of wire operations, the files to store before it, and what
   the command answers once it is applied), `Done` or `Refused` (a code of the plug-in host and a
   sentence). The model names what it reads where it uses it; there is no list to keep.
2. **What can be read is short and the engine's**: a collection, the module's label on the document,
   one of its files, the scene tree, geometry, a story's paragraphs, a selector, properties by
   address and path.
3. **Files travel beside the JSON.** A file read, the file a command brings and a file written are
   bytes in the wasm's `ModelCall`, never base64 in a request.
4. **One driver per host, for every module**: `Modeled` in `paged-host`, `ModuleModel` in
   `@paged-media/helpers/module-model` (its own entry, since it is the one helper that needs the
   SDK's code). Each reads, stores, applies the batch as one undo step and reads again. A
   module adds its commands that need more than its document (an export, say) beside it.
5. **What a write makes is named by the driver** (`Then`): the page, the item, whether anything
   changed, or a further command that is told what was made.

## Consequences

- A command that a module's model answers behaves alike on every surface, down to the sentence of a
  refusal.
- A step repeats the work of the steps before it. Models are asked two to four times per call and
  read little; one with a costly reading (a Word file's) keeps it by the content it is of.
- Selection, the caret and panels stay outside: a host passes what it knows of them as arguments.

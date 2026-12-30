# 1545: Web frames on every surface

- Status: Accepted 2026-12-30
- Extends: engine ADRs 1317 (one host), 1521 (what an import loses) and 1535 (other applications'
  files); applies PM-0026; the module's side is web ADRs 418 and 419

## Context

A web frame is a frame with HTML on its label. The editor laid the HTML out and showed it as a scene
layer, which no file holds. Every other surface drew the frame empty and warned about it.
`paged-node` loaded the editor's bundle, baked the frames, wrote the PDF and undid the bake.

## Decision

1. **The host draws them.** Before a page is rendered or exported, and before a check, a digest, an
   inspection or a sign-off reads the pages, `DocSession::show_web_frames` lays the HTML out
   (`web-file`) and hands the engine the layers under the module's name, as the editor's bundle does.
   So the command line, scripts, jobs, `/run`, MCP and a session give the same file.
2. **It is no edit.** Nothing is added to the undo history, the document is not modified, and a save
   writes what it read. The layers are made again only when a source, a frame's size, a value, a face
   or a file it uses is another one.
3. **Nothing is loaded from a network.** Pictures, stylesheets and faces come from the document's
   container, its placed pictures and its faces, then from the host's fonts. What a frame asks for and
   does not get, what does not fit, and HTML that cannot be read are notices of that frame
   (`Notice::WebFrame`), in place of the one warning that the frames are not drawn.
4. **The layout runs on a thread of its own** with a stack for deep markup. A page the layout engine
   fails on costs that frame and is said.
5. **`paged bake`, `frame.bake()` and `paged.bakeWebFrame` turn the content into page items**, in one
   undo step, by the planner the editor's command uses. The frame keeps its HTML. The document then
   carries the faces the new text names (ADR 1535); on load, faces that an editor's bake kept beside
   its sources are read too.
6. **`paged-node` draws none itself** for web frames any more. Content of other plug-ins is still
   reported as pending there.

## Consequences

- A digest of a document with web frames now covers what they show.
- The text of a drawn frame is outlines in a PDF or SVG, as it is in the editor's export: a module's
  face is not embedded (ADR 126). Bake the frame to get text.
- The viewer SDK does not link the layout engine and keeps its warning.
- The native binary links Blitz, Stylo, Taffy and Parley.

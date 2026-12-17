# Direct Layout — the design brief

"Paged 1.0 · Direct Layout", an illustrated design and implementation brief for the editor, its
modules and its embedded experiences. Adopted as the editor's normative design target by
[ADR 1247](../../adr/1247-direct-layout-is-adopted.md); the decisions on it are
[ADR 1248](../../adr/1248-direct-layout-decisions.md); the work is planned in
[`direct-layout-plan.md`](../../direct-layout-plan.md).

The brief was written against revision
[41efd74](https://github.com/paged-media/paged/tree/41efd746a602ed4b99b078126197eb816d9a477e).
Its source links point at that revision; a link names the audited implementation or a related
integration point and does not imply that the proposed feature has shipped.

| File                                                 | What it is                                                                                                                                                                                        |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`README.md`](README.md)                             | The brief, kept as delivered. Chapters 01–06 specify the experience, 07–31 document 388 studies, 32–34 cover the state matrix, the command migration and the configuration inventory              |
| [`catalogue.json`](catalogue.json)                   | The 388 studies as data: number, name, behaviour, acceptance test, source anchor, labels; for panels the observed problems (`audit`), the proposed home (`place`) and the registration id (`reg`) |
| [`acceptance-tests.csv`](acceptance-tests.csv)       | One acceptance case per study, all "Not run" as delivered                                                                                                                                         |
| [`tokens.css`](tokens.css)                           | Reference values for the semantic roles of chapter 04. The editor does not import it; the roles are mapped into `packages/shell/src/styles/theme.css`                                             |
| [`THIRD-PARTY-NOTICES.txt`](THIRD-PARTY-NOTICES.txt) | Notices for the typefaces and icon library the study images use                                                                                                                                   |

The study images (398 PNGs, ten full-workspace views and 388 paired light/dark studies) are kept
in the design archive, outside this repository. Each place the brief showed one now reads
`> Screen <file>.png (design archive): <description>`.

**Citing it.** A study is `DL-<number>` (`DL-07.01`), a stop-release test `DL-R01`…`DL-R10`, a
release check of chapter 33 `DL-RC1`…`DL-RC5`, a state of chapter 32 `DL-S-<state>` and a
configuration entry of chapter 34 `DL-C-<source id>`. Tests claim them in their titles; the
coverage report counts them ([ADR 1249](../../adr/1249-direct-layout-coverage.md)).

The examples, names, page counts, proof results and publication data in the brief are
illustrative. A screenshot cannot show composition, keyboard behaviour, permissions or a
successful export; an image never counts as a passed test.

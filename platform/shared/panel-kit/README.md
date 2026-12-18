# @paged-media/panel-kit

Internal, never published: the small controls every panel of the editor and
the built-in modules shares, one implementation each (docs/adr/PM-0002).

| Export                                       | What it is                                                                                                                                |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `color`, `status`, `font`                    | The panel tokens, each with one fallback: the light theme's value in the shell's `theme.css`.                                             |
| `ConfirmButton`, `useConfirm`                | A stable confirmation beside the button, Cancel focused, for an action that cannot be undone.                                             |
| `Checkbox`                                   | A checkbox over targets: Mixed in words, one press sets all on, "Show differences".                                                       |
| `FieldValueState`, `fieldStateText`          | A field's standing in words: inherited, local, bound, locked, unavailable, mixed with a count.                                            |
| `Disclosure`, `About`                        | A native `<details>` section, and the collapsed "About" note.                                                                             |
| `useDisclosure`                              | `aria-expanded` / `aria-controls` for a header a panel draws itself.                                                                      |
| `SectionValue`, `useSectionValues`           | A field's shown value; a closed section lists its fields' values in its heading's description.                                            |
| `FieldGrid`, `useContainerWidth`             | Fields side by side, stacked when a value would clip; an element's width, kept current.                                                   |
| `createDebouncer`, `useDebouncedValue`       | Trailing-edge debouncing, with injectable timers.                                                                                         |
| `StatusLine`, `Refusal`, `useActionFeedback` | The outcome of an action, shown in the panel.                                                                                             |
| `refusalText`, `humanize`                    | A refusal (log line, Error, engine error, its JSON) as one sentence; a token as words.                                                    |
| `IconButton`, `Segment`                      | A glyph button named in words; a toggle segment with `aria-pressed`.                                                                      |
| `VirtualTree`, `buildTreeRows`               | A windowed tree of parent-id nodes: `treeitem` rows, keys, several selected, the selection revealed, Escape to the host, an orphan group. |
| `CollectionFilter`, `collectionChoices`      | A linked collection's choices by identity: group paths where names collide, the current pinned.                                           |
| `LabelledBy`, `NamedAs`, `useFieldName`      | A row's label names its controls; `FieldLabel` focuses the control it names on a click.                                                   |
| `DraftTextarea`                              | A multi-line field that keeps its draft through composition and a failed save, with a retry.                                              |
| `FieldScope`                                 | Names a panel's fields' group; a label repeated in another open panel adds it to the name.                                                |
| `Tab`, `TabList`, `TabPanel`                 | A tab row with one tab stop, arrows, Home and End; views that keep their state while hidden.                                              |

```tsx
import { ConfirmButton, Refusal, useActionFeedback } from "@paged-media/panel-kit";

const { refusal, run } = useActionFeedback(host, reload, "draw panel");
<Refusal text={refusal} />
<ConfirmButton label="Delete" onConfirm={() => void run(() => remove(id))} />
```

A row names its controls:

```tsx
const id = useId();
<span id={id}>Size</span>
<LabelledBy id={id}>
  <NumberInput … /> {/* aria-labelledby={id}, through useFieldName */}
</LabelledBy>
```

The decision record is apps/editor ADR 233; the inventory and the numbers are in
docs/archive/migration/shared-foundations.md (C10).

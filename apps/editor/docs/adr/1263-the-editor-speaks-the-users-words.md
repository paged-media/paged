# ADR 1263: The editor speaks the user's words

- Status: Accepted (2026-12-29)
- Amends: ADR 254 (the words of a choice), ADR 1205 (what a drop says), ADR 1221 (Export PDF)

## Context

A look at every panel before v1 found the engine's own language in many places: colours as
`Swatch/None` or `Color/pdf_255_255_255`, properties as `frameGradientStrokeMode` and `pointSize`,
object types as `textFrame`, "JS — embedded Boa", and errors such as "Offset 20 in story Story/u0
is past its end". The colour field of a panel asked for a "swatch id". German panels showed
English choices, because an engine enum had English words only. Preflight listed the same row 97
times, and Output readiness showed a red cross beside "not required".

## Decision

1. **A colour is its name.** Panels use `SwatchField` (shell, `color/swatch-field.tsx`): the
   swatch's chip and name, and under it the one swatch chooser. `paintName` names a reference
   everywhere; `ColorPicker`, which took a typed id, is gone.
2. **A property has one word.** `panels/property-words.ts` names every property the engine
   reports, for the Inspector and for Why?. An effect's settings are named by the effect and the
   setting. A test asks for a word for each reported path.
3. **A choice has a translated word.** `enumMemberLabel` (panel-kit) reads the catalogue
   (`option.<member>`), in InDesign's words in both languages.
4. **An object type is `kindWord`**, whichever way its id spells it.
5. **The engine's language stays behind Details.** `isInternalText` (panel-kit) recognises an id,
   a printed value or a path of the engine's code. A message then says what did not happen, and
   keeps the reason for its Details.
6. **Equal rows are one row with a count** (Preflight's links), and a story without words is
   "Empty story", never the glyph that stands for a table.
7. **What a job does not need is no failure**: Output readiness marks it with a dot.
8. **A label is a name.** The unit stands in the field; a rule about the value stands in a note
   under the fields.

## Consequences

- A new engine property or enum member needs its word and its German text. The Inspector's test
  and the strings guard say so.
- Tests find a choice by the member's value or by these words.

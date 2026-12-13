# The lighting publication fixture

One small publication that the editor path and the headless path are both held to: a
product card bound to the Lighting rows of the bundled sample data, a supplier update
to those rows, and the result an approver signs off. Today's code is pinned against it
by characterisation tests; where today's behaviour is the defect the programme removes,
the correct behaviour is written down beside it as an expected failure, named by the
phase that fixes it.

## Files

- `rows-v1.csv`: the supplier's first delivery. Exactly the eight rows of the editor's
  bundled sample (`sampleCsv()` in `packages/data-bundle/src/drop-place.ts`), columns
  `sku,name,category,price`, four categories of two products each.
- `rows-v2.csv`: the supplier's update. `rows-v1.csv` with P-100's price 39.90 → 44.90,
  P-101's name "Floor lamp" → "Brass floor lamp with pleated linen shade", and one new
  Lighting row, `P-100A` "Clip-on reading lamp" 59.00, written above P-101. `P-100A`
  sorts before `P-101` (`ORDER BY sku`), so record 1 of the Lighting query is P-101 in v1
  and P-100A in v2: a record's position and its key no longer agree.
- `author.js`: a `paged.*` script that turns a blank document into the template (below).
- `author-cards.js`: a `paged.*` script that turns a blank document into a product card of Data
  Merge placeholders (a background, a title that grows to its text, a price) for Repeat with
  data, `paged data compose` (engine ADR 1385); it prints the card's group. Its own queries
  `lighting` and `catalogue` (every product) name `sku` as their key.
- `expect.json`: the intended results the later phases are held to, each marked with
  whether today's code already meets it.

## The template

```sh
paged new --size a5 --out blank.paged
paged script blank.paged author.js -o template.paged
```

One A5 page with one product card:

- an artwork rectangle with an embedded 8 × 8 PNG (made in the script; there is no
  image column to bind);
- the title frame, 140 pt wide and one 12 pt line tall, holding an instance of the text
  variable `paged:title`;
- the price frame below it, holding `paged:price`.

Each text frame's label (`x-paged:media.paged.data`, data ADR 559; read by the engine
since engine ADR 1014) binds its variable over the query `lighting` of the CSV source
`products`:

```sql
SELECT sku, name, category, price FROM products WHERE category = 'Lighting' ORDER BY sku
```

| Slot    | Binding id | Expression                |
| ------- | ---------- | ------------------------- |
| `title` | `title`    | `name`                    |
| `price` | `price`    | `CURRENCY(price, 2, "€")` |

Headless, the template is filled with
`paged data apply template.paged --source products=rows-v1.csv --record N -o card.paged`.

## The worked example

1. The designer places two Lighting products from the bundled sample: P-100 "Desk lamp"
   €39.90 and P-101 "Floor lamp" €89.00 (`rows-v1.csv`).
2. The supplier sends `rows-v2.csv`: P-100 now costs 44.90; P-101 is renamed "Brass floor
   lamp with pleated linen shade"; a new lamp, P-100A, appears between them.
3. The approved result:
   - P-100's price stays linked to the data and shows **€44.90**;
   - P-101's long name does not fit the narrow one-line title frame, so the approver
     overrides P-101's `title` slot with **"Brass floor lamp"**; the override belongs to
     the record whose key is `{ "sku": "P-101" }`, not to a position;
   - P-100A is reported as a new record; it is not placed, and nothing placed moves to it.

## What today's code does

The characterisation tests:

- headless: `engine/core/crates/paged-cli/tests/it/publication_fixture.rs`;
- editor module: `packages/data-bundle/test/publication-fixture-real-core.spec.ts`.

What they found:

- A record is a **position**. `paged data apply --record 1` and the editor's record
  drop (`placeRecord(…, 1)`, saved as `targets.record`) both store the number. After the
  update, record 1 is P-100A, so the card placed for P-101 shows "Clip-on reading lamp".
  Phase 1 makes the identity a key. Headless, it is one now (2026-12-12): `paged data
apply --key sku=P-101`, or `--record 1` over a query that declares `key: ["sku"]`,
  keeps the key in the bindings' labels, and a later apply without `--record` follows it
  to P-101; a key that is gone or names two records fails its binding instead of showing
  a neighbour. The editor follows the key too (2026-12-13, data ADR 568): its query
  panel suggests `sku` and declares it once the user confirms, a dropped record keeps its
  key, and Update follows it; a key that is gone or held twice keeps the card as it was and
  says why. Without a key a record number is still a position, on both surfaces.
- `paged data merge --records 2` (1-based, file order) and `paged data apply --record 1`
  (0-based, query order) name the same product here, because the Lighting rows lead the
  file in `sku` order. The two lanes count differently and read different orders.
- The price is formatted `€39.90` / `€44.90` by `CURRENCY(price, 2, "€")` under the
  default locale `en`. The DSL has no `en-IE` locale (its table is `en`, `de`, `en-GB`,
  `de-AT`, `de-CH`, `fr`, `it`, `es`, `nl`), so `expect.json`'s `en-IE` is not reachable
  yet; the symbol is named in the expression instead.
- `TODAY()` read the wall clock in `paged data apply`, and a `paged data batch` job without
  `today` evaluated it at 0, 1970-01-01. Both take the evaluation date as an input now
  (2026-12-12): `--date 2026-12-12` (`evaluationDate` in a script) and the job's `today`;
  without them both lanes take the day they run, and the apply report names the date.
  `--locale` formats in one of the data language's locales.
- The long name is written whole and oversets the title frame (`paged preflight` reports
  `text.overset`). An override today belongs to a binding (its sync status
  `overridden`), not to a record.
- A failed binding makes `paged data apply` exit non-zero, but `-o` is written anyway.
  This stays (owner decision); a later `--strict` will withhold the file.

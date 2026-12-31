# 1547: A large message has one compiled reader

- Status: Accepted 2026-12-31
- Applies: PM-0026 (one implementation per capability), ADR 187 (the wire describes itself)

## Context

serde compiles the reader of a type for every format it is read from, and rustc compiles a generic function
again in every crate that uses it. An operation (`Mutation`, 323 variants with the model's types inside)
is read from text, from a JSON value and from serde's own buffer, in the engine, in the scripts and in the
worker: its reader was in the engine's wasm six times, about 1 MB each time without the types inside it. Reading
and writing JSON was 21 of 50 MB of the code. With the drawing operations (ADR 1550 to 1561) the editor's wasm
passed its budget of 150 MB.

## Decision

1. **`paged_fmt::one_reader` reads a large type once.** `one_reader!(Mutation)` writes the type's `Deserialize`: the
   message is taken apart into a small tree, whatever it comes from, and one function of the type's own crate
   reads the tree. The type keeps its derive with `#[serde(remote = "Self")]`; its JSON, its TypeScript type and
   its schema are the same as before.
2. **In the tree, a list of whole numbers below 256 is a byte each**: a picture in an operation is a list of
   millions of numbers.
3. **What the document keeps as JSON text is read through a JSON value** (`one_reader::from_text`): the items an
   undo puts back, the labels of items. Scripts and captures read the model's types from a JSON value anyway, so
   they are no longer compiled for text as well. Opening a `.paged` file keeps its own reader, for speed.
4. **`flatten` is avoided around the model's types**: it sends everything inside through serde's buffer, which is
   one more reader of all of them.

## Consequences

- The engine's wasm is about 8 MB smaller (its code 50.1 → 41.8 MB) and the editor is below its budget with
  drawing in it. The optimizer still works for speed. Reading an operation costs half a microsecond more: a
  frame's move takes 0.7 µs instead of 0.2, a batch of 2000 of them 2.2 ms instead of 1.5.
- A type is worth it when it is large and read from more than one format. `scripts/perf/profile-wasm.sh` builds the
  engine with names; the reader's copies show as the same function with another `Deserializer`.
- The refusal of an operation that cannot be read says the same words as before, without a line and a column.
- A reader that asks for borrowed text (`<&str>::deserialize`) reads text and nothing else, so it fails on a tree and
  on a JSON value. The alignment of a paragraph had one: a deleted table whose cells had an alignment of their own
  could not be put back. Such a reader takes `Cow<str>`.

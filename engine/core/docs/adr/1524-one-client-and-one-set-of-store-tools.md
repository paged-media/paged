# ADR 1524 — One client of a paged.server, one set of store tools

- **Status:** Accepted 2026-12-29.
- **Scope:** `paged-repo` (`tools`), `paged-sync`, `paged library`, `paged mcp`, paged.server's
  `/mcp`, the editor's library. Applies PM-0026; extends ADR 180.

## Context

`paged mcp` and paged.server offer the same store tools (`describe_document`, `read_part`,
`history`, `diff`, `create_branch`, `commit_parts`), and each had its own version of what they
answer and of how parts are written. `paged-sync`, the native client of the server, was in the
server's workspace, where only its tests used it: `paged library` could not push or pull. The
editor has a client of its own in TypeScript, and nothing compared the two.

## Decision

1. `paged_repo::tools` builds what the store tools answer and stages the parts they write. A
   surface brings the objects and decides who may call. `paged_mcp::Outcome::part` shows a part.
   `Error::problem` is the one mapping of a refusal to an HTTP answer.
2. `paged-sync` is an engine crate. Its caller brings the HTTP agent, so the command line uses the
   engine's TLS set-up. The server's workspace keeps the integration tests, as
   `paged-server-tests`.
3. `paged library push`, `pull` and `clone` run it. A document remembers the server and the
   repository in its `meta.json`, in the shape the editor writes. The token is
   `$PAGED_SERVER_TOKEN` and travels over https, or over http to this machine.
4. A push never overwrites and a pull never merges: the kernel on each side decides, and accepts
   only a version that continues its own.
5. **One recorded exchange holds both clients.** `paged-sync/tests/protocol.json` is what the
   native client and a server in the test process say in nine steps. The editor's client replays it
   and must make the same requests, byte for byte.

## Consequences

- An unknown key in a `commit_parts` part is refused. The server ignored it before.
- `paged library` signs nobody in. A token comes from the server's own sign-in or token table.
- The Worker is tested against both clients in its opt-in lane, as before.

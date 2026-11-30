# @paged-media/paged-linux-arm64

The native `paged` command line for Linux on arm64 (statically linked, musl: any distribution, Alpine included): the Rust `paged` of the paged
engine (`engine/core/crates/paged-cli`), built for the Rust target
`aarch64-unknown-linux-musl`.

Do not install this package yourself: install
[`@paged-media/paged`](https://www.npmjs.com/package/@paged-media/paged), which lists one
package per platform as an optional dependency, at its own version, and runs the one npm
installed for your platform:

```sh
npm install @paged-media/paged
npx paged --help
```

`bin/paged` is the program. `THIRD-PARTY-NOTICES.md` lists the Rust crates it is built
from with their licence texts.

Why one package per platform:
[PM-0021](https://github.com/paged-media/paged/blob/main/docs/adr/PM-0021-the-native-paged-on-npm.md).

## Licence

`AGPL-3.0-only OR LicenseRef-PMEL`; see `LICENSE.md`.

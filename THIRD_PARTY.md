# Third-party components

The source-available platform uses [Elastic License 2.0 (ELv2)](LICENSE). The independently authored [JavaScript client](clients/sdk) has its own [Apache-2.0 license](clients/sdk/LICENSE). Dependencies retain their original licenses. Consult the license texts that accompany the exact files you build or redistribute.

## Web assets

[Web notices](apps/web/public/licenses.txt) are served at `/licenses.txt`. Run `pnpm run notices` from a locked installation to regenerate them. CI checks the generated file.

- Inter and Manrope are self-hosted through Fontsource. The notices retain both projects' attributions and the [SIL Open Font License 1.1](https://openfontlicense.org/open-font-license-official-text/).
- Lucide React includes the [Lucide and Feather notices](https://github.com/lucide-icons/lucide/blob/main/LICENSE).
- The notices include the React and Next.js runtimes, the Temporal polyfill, helper packages and the [Can I use](https://github.com/browserslist/caniuse-lite) data license. The pinned versions are in [pnpm-lock.yaml](pnpm-lock.yaml).
- The Claude and OpenAI marks come from [Simple Icons 13.21.0](https://github.com/simple-icons/simple-icons/tree/13.21.0) under [CC0](https://creativecommons.org/publicdomain/zero/1.0/). The trademarks belong to their respective owners.
- The LoroPost parrot, island art and simulated postcards are part of this source tree. See the [brand guidelines](TRADEMARK.md).

## Build and server dependencies

Run `pnpm licenses list --prod` on every target architecture. The platform-specific libvips package supplied with Sharp declares LGPL-3.0-or-later. Inspect the corresponding [Sharp distribution](https://github.com/lovell/sharp-libvips) for bundled libraries. The [MCP SDK](https://github.com/modelcontextprotocol/typescript-sdk), AWS SDK, PostgreSQL driver and other JavaScript dependencies have separate upstream notices. The web notices are a subset for browser assets.

The worker launches FFmpeg and FFprobe as separate executables. The Alpine worker checked for this preview reported FFmpeg 9.1 and GPL version 3 or later through `ffmpeg -L`. See the [FFmpeg distribution guidance](https://ffmpeg.org/legal.html). Check the actual binary, libraries, build flags and package sources again on every rebuild. The web image does not install these tools.

PostgreSQL and SeaweedFS are separate services pinned in [compose.yaml](compose.yaml). Refer to their [PostgreSQL license](https://www.postgresql.org/about/licence/) and [SeaweedFS license](https://github.com/seaweedfs/seaweedfs/blob/master/LICENSE). The base operating system, Node.js and container packages have additional notices.

## Before distributing images

1. Rebuild both targets from a clean checkout. Record each digest, source revision, operating system package list and platform. Keep the matching source and build instructions.
2. Run `pnpm licenses list --prod --json` locally for inspection. Its output includes absolute paths. Keep the raw file out of public artifacts.
3. Inspect the image contents separately. Run `apk info -vv` in each image and `ffmpeg -version`, `ffmpeg -buildconf` and `ffmpeg -L` in the worker. Check the licenses of bundled codecs, fonts and native libraries. Supply the applicable notices and corresponding source or other required materials with the distribution.
4. Include the [platform license](LICENSE) with copies, retain the applicable notices and prominently identify modified copies. Preserve the licenses of earlier revisions when redistributing them. You can point `SOURCE_URL` to the source of the deployed version. Keep private credentials outside the source tree.

The repository distributes source and build instructions. An inventory is a starting point for the distributor's own release review.

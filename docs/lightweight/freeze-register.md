# Frozen source and shared-tool register

The public frozen-source baseline is defined by `docs/lightweight/freeze-register.json` and checked by `server/tests/lightweight/freeze.test.ts`. Private data-root manifests, local paths, historical file counts and research-run evidence are retained in the private archive.

## Source normalization

The source checks normalize a leading byte-order mark and CRLF line endings to LF where specified. A lone carriage return or mixed newline form is not silently accepted. The frozen file set and the recorded source digests remain part of the regression contract.

## 共享工具的改动

The shared tools below are checked separately from the frozen source baseline. Their recorded SHA-256 values use UTF-8 text with a leading byte-order mark removed and CRLF normalized to LF. `tools/tests/shared-tools-approved.test.mjs` verifies the exact three paths and their digests. An approved source change must update this register together with its regression evidence.

| 文件 | 获准版本的换行归一 sha256 | 获准依据 |
| --- | --- | --- |
| `tools/live-api-relay.mjs` | ca6f8c432a976ad6ba07d4538e72544ee5abfe0217846b41744c5349ed055807 | Approved shared-tool source version. |
| `tools/live-relay-response.mjs` | 58dfef3ae573721a6d0b3bd679fd820e5f82ab267e5f5fe0555ab02514b2ae40 | Approved shared-tool source version. |
| `tools/manual-driver-guard.mjs` | 3824d43153432e5e78c86559f0fe36e54d356168494899eee0e10687c7d0d0ee | Approved shared-tool source version. |

The relay finish-reason sidecar remains opt-in. Its default-off completion behavior is checked by the existing relay regressions. This register makes no claim about a research run or provider qualification.

## 核对方式

Run the frozen-source and shared-tool tests against the source checkout. Private data-root preservation is checked separately against locally retained manifests. A data-preservation check must compare real file identities and bytes, and must not replace missing data with an empty baseline.

# sqltools-driver-dynamodb

## What this project is
An open-source VS Code extension that adds an Amazon DynamoDB driver to SQLTools (`mtxr.sqltools`). Queries are PartiQL, sent with the AWS SDK's `ExecuteStatement`. Sibling project: `~/Projects/vscode-sqltools-mcp`, whose release and error-report approach this repo follows.

## Decisions made so far
- **Name:** Marketplace display name "DynamoDB for SQLTools", extension ID `ant2012.sqltools-driver-dynamodb`, settings under `sqltoolsDynamodb.*`. Don't brand it as an official SQLTools or AWS product.
- **Two processes.** `src/extension.ts` runs in the VS Code extension host and registers the driver with SQLTools. `src/ls/` runs inside the SQLTools language server, a separate Node process with no `vscode` API. esbuild bundles them into `out/extension.js` and `out/ls/plugin.js`.
- **DynamoDB is schemaless:** the explorer shows only declared attributes (keys and index keys). Result columns are the union of the items' attributes, keys first, `null` where an item lacks one.
- **Error reports** go to Sentry with `fetch`, no Sentry SDK (`src/error-reports.ts`, shared with the MCP repo). The language server scrubs a failure and sends it to the extension in a notification; the extension sends it only in the Marketplace build, while VS Code telemetry allows errors and `sqltoolsDynamodb.errorReports` is on. Errors DynamoDB returns, credentials and network failures are expected and never reported (`isExpected` in `src/ls/report.ts`). Details: `docs/error-reports.md`.
- **Pull requests** are squash-merged only, and merged branches are deleted automatically. Branches are `feature/<topic>` or `fix/<topic>`. Releases: `docs/releasing.md`.
- **Repo:** github.com/ant2012/sqltools-driver-dynamodb, public. License: MIT. Named after the official SQLTools drivers (`sqltools-driver-mysql`…) because `sqltools-dynamodb-driver` is taken on the Marketplace by KhangHua's older driver (unmaintained, source repo deleted; a copy is at github.com/aheissenberger/sqltools-dynamodb-driver). The README and display name say it isn't an official SQLTools product.

## Structure
TypeScript 6.0, esbuild, ESLint, Vitest. Code in `src/`, tests in `test/` (never mixed).
- `npm run build`, `npm run typecheck`, `npm run lint`, `npm test` (unit tests, a fake DynamoDB client from `aws-sdk-client-mock` and a stand-in `vscode` module in `test/unit/fake-vscode.ts`), `npm run test:integration` (against DynamoDB Local), `npm run test:coverage`, `npm run package` (.vsix into `dist/`).
- CI: `.github/workflows/ci.yml`. Release: `.github/workflows/release.yml`, run by a `v*` tag.
- `scripts/make-icons.mjs` draws the placeholder icons in `icons/` and `media/icon.png`.

## Local DynamoDB
`dev/docker-compose.yml` (compose project `sqltools-driver-dynamodb-dev`) runs DynamoDB Local in memory on 127.0.0.1:8000. `npm run dev:up` starts it, `npm run seed:local` loads a sample `Movies` table, `npm run dev:down` stops it and drops the data. Connect with endpoint `http://localhost:8000` and any access key, for example `local` / `local`. `DYNAMODB_ENDPOINT` points the integration tests elsewhere. In non-login shells the docker CLI is at `~/.docker/bin/docker`.

## Working with the owner
- Keep answers short. Say yes or no when that's enough, without long explanations.
- Install every tool through Homebrew (see the global `~/AGENTS.md`).

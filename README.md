# SQLTools DynamoDB Driver

DynamoDB driver for [SQLTools](https://vscode-sqltools.mteixeira.dev/). Queries run as [PartiQL](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/ql-reference.html).

## Features

- Connect with the default AWS credential chain, a named profile, or access keys
- Custom endpoint for DynamoDB Local
- Explorer lists tables and their key and index attributes
- Run PartiQL statements (`SELECT`, `INSERT`, `UPDATE`, `DELETE`); several statements separated by `;`
- Nested maps, lists and sets show as JSON in the results grid
- Results are capped by the connection's "Max items per query" (default 100)

## Develop

```bash
npm install
npm run build
```

Open the folder in VS Code and press F5 (needs the SQLTools extension installed).

## Test

```bash
npm test                   # unit tests, no Docker needed
npm run dev:up             # DynamoDB Local for the integration tests
npm run test:integration
npm run test:coverage      # both, with a coverage report
```

- [test/unit/driver.test.ts](test/unit/driver.test.ts) covers queries, the shape of the results grid, and the explorer, using a fake DynamoDB client
- [test/unit/driver-lifecycle.test.ts](test/unit/driver-lifecycle.test.ts) covers table actions, value types, sign-in methods, and opening and closing the connection
- [test/unit/extension.test.ts](test/unit/extension.test.ts) covers how the extension registers with SQLTools
- [test/unit/manifest.test.ts](test/unit/manifest.test.ts) checks that `package.json` and the connection form schemas match the driver
- [test/integration/](test/integration/) runs the driver against DynamoDB Local (set `DYNAMODB_ENDPOINT` to use another endpoint)

Package a `.vsix`:

```bash
npm run package
```

Try it against DynamoDB Local:

```bash
npm run dev:up        # DynamoDB Local on :8000 (stop with npm run dev:down)
npm run seed:local    # sample "Movies" table
```

Then add a SQLTools connection with driver DynamoDB, endpoint `http://localhost:8000`, auth "Access key" with any dummy values.

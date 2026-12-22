# DynamoDB for SQLTools

Query Amazon DynamoDB with [PartiQL](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/ql-reference.html) and browse its tables in [SQLTools](https://marketplace.visualstudio.com/items?itemName=mtxr.sqltools).

Not affiliated with SQLTools or Amazon Web Services.

## Features

- **Connect** with the default AWS credential chain (environment, `~/.aws`, SSO, instance roles), a named profile, or access keys. Set an endpoint to use [DynamoDB Local](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/DynamoDBLocal.html).
- **Run PartiQL:** `SELECT`, `INSERT`, `UPDATE` and `DELETE`, several at once separated by `;`. Each query returns at most the connection's item limit (100 by default), and stops after 100 requests to DynamoDB so that a filter with few matches doesn't read a whole large table.
- **Readable results:** the table's partition and sort keys come first, nested maps, lists and sets show as JSON, binary as base64, and attributes an item doesn't have are empty. Numbers too long for JavaScript keep all their digits.
- **Explorer:** tables with their key and index attributes, Show Records, page by page, and Describe Table.

## Getting started

1. Install this extension. VS Code installs SQLTools with it.
2. In the SQLTools sidebar, choose **Add New Connection** → **DynamoDB**.
3. Enter the AWS region, pick how to sign in, and save.
4. Open a new SQL file on the connection and run, for example:

   ```sql
   SELECT * FROM "Movies" WHERE "year" = 2010;
   ```

Table and attribute names are quoted with double quotes, strings with single quotes.

## Error reports

When the extension fails unexpectedly, it sends an error report to the author's [Sentry](https://sentry.io) project, so problems get fixed even when nobody files an issue.

- **Sent:** the error type, its message with personal details removed, the stack trace, where it failed, and the versions of the extension, SQLTools, VS Code and the OS. Like any web service, Sentry sees the address the report comes from: it doesn't store it, but keeps the country and city it looks up from it.
- **Never sent:** PartiQL, items, table names, connection settings, profile names, access keys, file paths or IP addresses. Every value in the connection's settings is removed from the message, and so are quoted text, emails, URLs, addresses and paths.
- **Not reported:** expected outcomes, such as an error DynamoDB returned (access denied, missing table, invalid PartiQL), missing credentials or an unreachable endpoint.
- At most 20 reports per VS Code session, each distinct error once.

Reports follow VS Code's telemetry setting: setting `telemetry.telemetryLevel` to `off` or `crash` turns them off. To turn off only this extension's reports, set `sqltoolsDynamodb.errorReports` to `false`. Details: [docs/error-reports.md](docs/error-reports.md).

## Development

Needs Node 22 or later and Docker.

```bash
npm install
npm run build
```

Open the folder in VS Code and press F5 to start an Extension Development Host with the driver loaded.

Local DynamoDB with sample data:

```bash
npm run dev:up        # DynamoDB Local on :8000, from dev/docker-compose.yml
npm run seed:local    # sample "Movies" table
npm run dev:down      # stop it; the data is in memory and goes with it
```

Connect with endpoint `http://localhost:8000`, sign-in **Access key**, and any key, for example `local` / `local`.

### Test

```bash
npm run lint
npm test                   # unit tests, no Docker needed
npm run test:integration   # against DynamoDB Local (npm run dev:up first)
npm run test:coverage      # both, with a coverage report
```

Unit tests use a fake DynamoDB client and a stand-in for the `vscode` module. `DYNAMODB_ENDPOINT` points the integration tests at another endpoint.

### Install your build in VS Code

```bash
npm run package
code --install-extension dist/sqltools-driver-dynamodb-<version>.vsix
```

If `code` isn't on your PATH, run **Shell Command: Install 'code' command in PATH** from the Command Palette, or use **Extensions → … → Install from VSIX…**.

### Releases

Tagging `v<version>` on `main` publishes to the VS Code Marketplace and Open VSX and creates a GitHub Release. See [docs/releasing.md](docs/releasing.md).

## License

[MIT](LICENSE)

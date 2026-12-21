# Error reports

The extension reports its own failures to Sentry, so bugs get fixed even when nobody files an issue. It works like `vscode-sqltools-mcp` (its `docs/design.md` §7), with one difference: the driver runs in another process.

```mermaid
sequenceDiagram
  participant D as Driver (SQLTools language server)
  participant E as Extension (VS Code extension host)
  participant S as Sentry
  D->>D: failure, stop here if isExpected
  D->>D: scrub message with the connection's settings
  D->>E: notification sqltoolsDynamodb/errorReport
  E->>E: Marketplace build, telemetry allows errors, setting on, under the limit?
  E->>S: POST envelope (fire and forget)
```

- **What is reported:** an exception thrown while SQLTools calls the driver (opening a connection, testing it, running a query, browsing or searching tables, describing a table), while activating the extension, or while registering the driver with SQLTools.
- **What is not:** expected outcomes, decided by `isExpected` in `src/ls/report.ts`. That covers any error DynamoDB returned (it carries `$metadata`: access denied, missing table, invalid PartiQL, throttling, service errors). It also covers missing or rejected credentials (`CredentialsProviderError` and other provider errors), time-outs and cancelled requests, and network, TLS and bad-endpoint errors (`ECONNREFUSED`, `ENOTFOUND`, `ERR_INVALID_URL` and so on).
- **What a report holds:** error type, scrubbed message, stack frames (file base names only), where it failed (`where`: `query`, `getChildrenForItem`, `activate`, …), and the extension, SQLTools, VS Code and OS versions. `user.ip_address` is `null`, and there is no server name or user id. The Sentry project stores no IP addresses ("Prevent Storing of IP Addresses" and the data scrubber are on), but Sentry still records the country and city it looks up from the sender's address; a client can't turn that off.
- **Scrubbing** happens in the language server, which knows the connection: every string and number in its settings (region, endpoint, profile, access keys…) is replaced with `<conn>`, longest first; then quoted text, emails, URLs, IP addresses and file paths are replaced. The stack's first line, which repeats the unscrubbed message, is dropped. PartiQL and items are never put in a report.
- **When it sends:** only in the Marketplace build (`ExtensionMode.Production`), only while VS Code's `isErrorsEnabled` is true (`telemetry.telemetryLevel` is `all`, `error` or `crash`), and while `sqltoolsDynamodb.errorReports` is `true` (the default). Each distinct error (place, type, message, top frame) is sent once per session, at most 20 per session. An empty `SENTRY_DSN` in `src/error-reports.ts` turns reporting off.
- **How:** a POST of a Sentry envelope to the project's DSN with `fetch`, fire and forget. No Sentry SDK: it would hook into the extension host that all extensions share. The bundle isn't minified, so stack frames name real functions.

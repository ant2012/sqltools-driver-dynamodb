# Changelog

## 0.2.2

- New connection icons in SQLTools: the orange cylinder from the Marketplace icon, with a green dot when connected, replacing the blue placeholder circles.

## 0.2.1

First public release.

- DynamoDB connections in SQLTools: AWS region, an optional endpoint (for example DynamoDB Local), and sign-in through the default AWS credential chain, a named profile, or access keys.
- Run PartiQL statements, several at once separated by `;`. Results stop at the connection's item limit (100 by default). Nested maps, lists and sets show as JSON, missing attributes as empty cells, and the table's keys come first.
- The connection explorer lists tables with their key and index attributes, and offers Show Records and Describe Table.
- Error reports: when the extension fails unexpectedly, an anonymous report goes to the author's Sentry project. It never holds PartiQL, items or connection details. It follows VS Code's telemetry setting, and `sqltoolsDynamodb.errorReports` turns it off.

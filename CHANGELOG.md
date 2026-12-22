# Changelog

## 0.2.3

Needs VS Code 1.90 or later (was 1.80), because the AWS SDK needs Node 20.

- Show Records has pages. It used to stop at the first 100 items. The page size is the connection's "Show records default limit" (50 by default).
- Long numbers, such as 19-digit IDs, keep all their digits. They used to break the result or get rounded.
- Sets inside maps and lists show as lists, and binary shows as base64.
- Queries with a filter are much faster: they send far fewer requests to DynamoDB.
- A query stops after 100 requests to DynamoDB and says so, so that a filter with few matches doesn't read a whole large table.
- Semicolons, quotes and table names in comments no longer confuse a query, and text that is only a comment is skipped.
- Describe Table and the explorer show a table as it is now, not as it was when you connected.
- An attribute named `__proto__` no longer makes a query fail.

## 0.2.2

- New connection icons in SQLTools: the orange cylinder from the Marketplace icon, with a green dot when connected, replacing the blue placeholder circles.

## 0.2.1

First public release.

- DynamoDB connections in SQLTools: AWS region, an optional endpoint (for example DynamoDB Local), and sign-in through the default AWS credential chain, a named profile, or access keys.
- Run PartiQL statements, several at once separated by `;`. Results stop at the connection's item limit (100 by default). Nested maps, lists and sets show as JSON, missing attributes as empty cells, and the table's keys come first.
- The connection explorer lists tables with their key and index attributes, and offers Show Records and Describe Table.
- Error reports: when the extension fails unexpectedly, an anonymous report goes to the author's Sentry project. It never holds PartiQL, items or connection details. It follows VS Code's telemetry setting, and `sqltoolsDynamodb.errorReports` turns it off.

import { describe, it, beforeEach, afterEach } from 'vitest';
import assert from 'node:assert/strict';
import { mockClient } from 'aws-sdk-client-mock';
import { DynamoDBClient, ExecuteStatementCommand, DescribeTableCommand, ListTablesCommand } from '@aws-sdk/client-dynamodb';
import { marshall } from '@aws-sdk/util-dynamodb';
import { ContextValue, NSDatabase } from '@sqltools/types';
import { splitStatements } from '../../src/ls/driver';
import { makeDriver, messageText, resolveConfig } from '../helpers';

const ddb = mockClient(DynamoDBClient);

const moviesTable = {
  TableName: 'Movies',
  TableStatus: 'ACTIVE',
  ItemCount: 3,
  KeySchema: [
    { AttributeName: 'title', KeyType: 'RANGE' },
    { AttributeName: 'year', KeyType: 'HASH' },
  ],
  AttributeDefinitions: [
    { AttributeName: 'year', AttributeType: 'N' },
    { AttributeName: 'title', AttributeType: 'S' },
    { AttributeName: 'genre', AttributeType: 'S' },
  ],
  GlobalSecondaryIndexes: [{ IndexName: 'byGenre', KeySchema: [{ AttributeName: 'genre', KeyType: 'HASH' }] }],
} as const;

const items = (...rows: Record<string, unknown>[]) => rows.map((r) => marshall(r, { convertClassInstanceToMap: true }));

describe('query', () => {
  beforeEach(() => {
    ddb.reset();
    ddb.on(DescribeTableCommand, { TableName: 'Movies' }).resolves({ Table: moviesTable as never });
  });
  afterEach(() => ddb.reset());

  it('fills attributes an item lacks with null instead of leaving them undefined', async () => {
    ddb.on(ExecuteStatementCommand).resolves({
      Items: items({ year: 2010, title: 'Inception', info: { director: 'Nolan' } }, { year: 2014, title: 'Interstellar', rating: 8.7 }),
    });
    const [res] = await makeDriver().query('SELECT * FROM "Movies"', {});

    for (const row of res.results) {
      assert.deepEqual(Object.keys(row).sort(), [...res.cols].sort());
      for (const v of Object.values(row)) assert.notEqual(v, undefined);
    }
    assert.equal(res.results[0].rating, null);
    assert.equal(res.results[1].info, null);
  });

  it('puts the partition key, then the sort key, first', async () => {
    ddb.on(ExecuteStatementCommand).resolves({ Items: items({ rating: 8.8, title: 'Inception', info: 'x', year: 2010 }) });
    const [res] = await makeDriver().query('SELECT * FROM "Movies" WHERE "year" = 2010', {});
    assert.deepEqual(res.cols, ['year', 'title', 'rating', 'info']);
  });

  it('accepts an unquoted table name', async () => {
    ddb.on(ExecuteStatementCommand).resolves({ Items: items({ title: 'Inception', year: 2010 }) });
    const [res] = await makeDriver().query('select * from Movies', {});
    assert.deepEqual(res.cols, ['year', 'title']);
  });

  it('still returns results when the table cannot be described', async () => {
    ddb.on(DescribeTableCommand).rejects(new Error('AccessDenied'));
    ddb.on(ExecuteStatementCommand).resolves({ Items: items({ b: 1, a: 2 }) });
    const [res] = await makeDriver().query('SELECT * FROM "Other"', {});
    assert.equal(res.error, undefined);
    assert.deepEqual(res.cols, ['b', 'a']);
  });

  it('shows maps, lists and sets as JSON', async () => {
    ddb.on(ExecuteStatementCommand).resolves({
      Items: items({ year: 1, title: 't', info: { d: 'x' }, genres: ['A', 'B'], tags: new Set(['s']) }),
    });
    const [res] = await makeDriver().query('SELECT * FROM "Movies"', {});
    assert.equal(res.results[0].info, '{"d":"x"}');
    assert.equal(res.results[0].genres, '["A","B"]');
    assert.equal(res.results[0].tags, '["s"]');
  });

  it('follows NextToken and stops at the connection item limit', async () => {
    ddb.on(ExecuteStatementCommand)
      .resolvesOnce({ Items: items({ year: 1, title: 'a' }, { year: 2, title: 'b' }), NextToken: 't1' })
      .resolvesOnce({ Items: items({ year: 3, title: 'c' }), NextToken: 't2' });
    const [res] = await makeDriver({ pageLimit: 3 }).query('SELECT * FROM "Movies"', {});

    assert.equal(res.results.length, 3);
    const calls = ddb.commandCalls(ExecuteStatementCommand);
    assert.equal(calls.length, 2);
    assert.equal(calls[0].args[0].input.Limit, 3);
    assert.equal(calls[1].args[0].input.NextToken, 't1');
    assert.match(messageText(res.messages[0]), /limited to 3/);
  });

  it('does not shrink later requests, because DynamoDB counts items before filtering', async () => {
    ddb.on(ExecuteStatementCommand)
      .resolvesOnce({ Items: items({ year: 1, title: 'a' }), NextToken: 't1' })
      .resolvesOnce({ Items: items({ year: 2, title: 'b' }, { year: 3, title: 'c' }) });
    const [res] = await makeDriver({ pageLimit: 2 }).query('SELECT * FROM "Movies" WHERE hit = true', {});

    assert.equal(ddb.commandCalls(ExecuteStatementCommand)[1].args[0].input.Limit, undefined);
    assert.deepEqual(res.results.map((r) => r.title), ['a', 'b']);
    assert.match(messageText(res.messages[0]), /^2 item\(s\) \(limited to 2\)$/);
  });

  it('stops a filtered query after 100 requests and says so', async () => {
    let n = 0;
    ddb.on(ExecuteStatementCommand).callsFake(() => ({ Items: n++ ? [] : items({ year: 1, title: 'a' }), NextToken: n < 500 ? 't' : undefined }));
    const [res] = await makeDriver().query('SELECT * FROM "Movies" WHERE hit = true', {});
    assert.equal(n, 100);
    assert.equal(res.results.length, 1);
    assert.match(messageText(res.messages[0]), /^1 item\(s\) \(stopped after 100 requests, more may exist\)$/);
  });

  it('does not say stopped when the last allowed request finishes the query', async () => {
    let n = 0;
    ddb.on(ExecuteStatementCommand).callsFake(() => ({ Items: [], NextToken: ++n < 100 ? 't' : undefined }));
    const [res] = await makeDriver().query('SELECT * FROM "Movies" WHERE hit = true', {});
    assert.equal(n, 100);
    assert.match(messageText(res.messages[0]), /^0 item\(s\)$/);
  });

  it('keeps attributes named like object members', async () => {
    const odd = JSON.parse('{"__proto__":{"S":"p"},"m":{"M":{"__proto__":{"S":"q"}}},"toString":{"S":"t"}}');
    ddb.on(ExecuteStatementCommand).resolves({ Items: [odd, { constructor: { S: 'c' } } as never] });
    const [res] = await makeDriver().query('SELECT * FROM "Movies"', {});
    assert.deepEqual(res.cols, ['__proto__', 'm', 'toString', 'constructor']);
    const rows = JSON.parse(JSON.stringify(res.results)).map((r: object) => Object.entries(r));
    assert.deepEqual(rows, [
      [['__proto__', 'p'], ['m', '{"__proto__":"q"}'], ['toString', 't'], ['constructor', null]],
      [['__proto__', null], ['m', null], ['toString', null], ['constructor', 'c']],
    ]);
  });

  it('shows a value the SDK could not read instead of failing', async () => {
    // The SDK returns a top-level __proto__ attribute without its value.
    const item = Object.defineProperty({}, '__proto__', { value: undefined, enumerable: true });
    ddb.on(ExecuteStatementCommand).resolves({ Items: [item] });
    const [res] = await makeDriver().query('SELECT * FROM "Movies"', {});
    assert.equal(res.error, undefined);
    assert.deepEqual(Object.values(res.results[0]), ['(unreadable)']);
  });

  it.each([
    '-- FROM "Other"\nSELECT * FROM "Movies"',
    'SELECT /* FROM Other */ * FROM Movies',
    `SELECT 'FROM Other' FROM "Movies"`,
    `SELECT "a FROM Other" FROM "Movies" WHERE x = 'y FROM Other'`,
    'SELECT * FROM /* the */ "Movies"."byGenre"',
  ])('finds the table of %j', async (statement) => {
    ddb.on(ExecuteStatementCommand).resolves({ Items: items({ rating: 1, title: 't', year: 1 }) });
    const [res] = await makeDriver().query(statement, {});
    assert.deepEqual(ddb.commandCalls(DescribeTableCommand).map((c) => c.args[0].input.TableName), ['Movies']);
    assert.deepEqual(res.cols, ['year', 'title', 'rating']);
  });

  it('does not say limited when the items end exactly at the limit', async () => {
    ddb.on(ExecuteStatementCommand).resolves({ Items: items({ year: 1, title: 'a' }, { year: 2, title: 'b' }) });
    const [res] = await makeDriver({ pageLimit: 2 }).query('SELECT * FROM "Movies"', {});
    assert.match(messageText(res.messages[0]), /^2 item\(s\)$/);
  });

  it.each([
    ['5', 5],
    ['-0.0000001', -0.0000001],
    ['0.30000000000000004', 0.30000000000000004],
    ['9007199254740991', 9007199254740991],
    ['1234567890123456789', '1234567890123456789'],
    ['0.12345678901234567890123', '0.12345678901234567890123'],
    ['1e100', 1e100],
    ['123456789012345000000000', 1.23456789012345e23],
  ])('shows the number %s without losing digits', async (n, expected) => {
    ddb.on(ExecuteStatementCommand).resolves({ Items: [{ n: { N: n }, m: { M: { n: { N: n } } }, s: { NS: [n] } }] });
    const [res] = await makeDriver().query('SELECT * FROM "Movies"', {});
    assert.equal(res.error, undefined);
    // SQLTools sends results between processes as JSON.
    const [row] = JSON.parse(JSON.stringify(res.results));
    assert.equal(row.n, expected);
    assert.deepEqual(JSON.parse(row.m), { n: expected });
    assert.deepEqual(JSON.parse(row.s), [expected]);
  });

  it('shows sets as lists and binary as base64 at any depth', async () => {
    const bin = new Uint8Array([1, 2]);
    ddb.on(ExecuteStatementCommand).resolves({
      Items: [{ m: { M: { tags: { SS: ['a', 'b'] }, l: { L: [{ B: bin }, { NULL: true }] } } }, bs: { BS: [bin] } }],
    });
    const [res] = await makeDriver().query('SELECT * FROM "Movies"', {});
    assert.deepEqual(JSON.parse(res.results[0].m as string), { tags: ['a', 'b'], l: ['AQI=', null] });
    assert.equal(res.results[0].bs, '["AQI="]');
  });

  it('runs each statement and reports a failing one as an error result', async () => {
    ddb.on(ExecuteStatementCommand, { Statement: 'SELECT * FROM "Movies"' }).resolves({ Items: [] });
    ddb.on(ExecuteStatementCommand, { Statement: 'SELECT * FROM "Nope"' }).rejects(new Error('Requested resource not found'));
    const results = await makeDriver().query('SELECT * FROM "Movies"; SELECT * FROM "Nope";', { requestId: 'r1' } as never);

    assert.equal(results.length, 2);
    assert.equal(results[0].error, undefined);
    assert.equal(results[1].error, true);
    assert.match(messageText(results[1].messages[0]), /not found/);
    assert.equal(results[1].requestId, 'r1');
    assert.equal(results[1].connId, 'test-conn');
  });
});

describe('explorer', () => {
  beforeEach(() => ddb.reset());

  it('shows a Tables group under the connection', async () => {
    const children = await makeDriver().getChildrenForItem({ item: { type: ContextValue.CONNECTION } as never });
    assert.deepEqual(children.map((c) => [c.label, c.type, c.childType]), [['Tables', ContextValue.RESOURCE_GROUP, ContextValue.TABLE]]);
  });

  it('lists every table across ListTables pages', async () => {
    ddb.on(ListTablesCommand)
      .resolvesOnce({ TableNames: ['A', 'B'], LastEvaluatedTableName: 'B' })
      .resolvesOnce({ TableNames: ['C'] });
    const tables = await makeDriver().getChildrenForItem({ item: { type: ContextValue.RESOURCE_GROUP } as never });
    assert.deepEqual(tables.map((t) => t.label), ['A', 'B', 'C']);
    assert.ok(tables.every((t) => t.type === ContextValue.TABLE));
  });

  it('lists key and index attributes as columns', async () => {
    ddb.on(DescribeTableCommand).resolves({ Table: moviesTable as never });
    const cols = (await makeDriver().getChildrenForItem({ item: { type: ContextValue.TABLE, label: 'Movies' } as never })) as NSDatabase.IColumn[];
    assert.deepEqual(
      cols.map((c) => [c.label, c.detail, c.isPk]),
      [['year', 'N HASH', true], ['title', 'S RANGE', true], ['genre', 'S index:byGenre', false]],
    );
  });

  it('describes a table once and reuses it', async () => {
    ddb.on(DescribeTableCommand).resolves({ Table: moviesTable as never });
    const driver = makeDriver();
    await driver.getChildrenForItem({ item: { type: ContextValue.TABLE, label: 'Movies' } as never });
    await driver.searchItems(ContextValue.COLUMN, 'ye', { tables: [{ label: 'Movies' } as NSDatabase.ITable] });
    assert.equal(ddb.commandCalls(DescribeTableCommand).length, 1);
  });

  it('searches tables by name, ignoring case', async () => {
    ddb.on(ListTablesCommand).resolves({ TableNames: ['Movies', 'Users'] });
    const found = await makeDriver().searchItems(ContextValue.TABLE, 'mov');
    assert.deepEqual(found.map((t) => t.label), ['Movies']);
  });
});

describe('connection', () => {
  it('uses the access keys and endpoint from the connection', async () => {
    const client = await makeDriver({ endpoint: 'http://localhost:8000', accessKeyId: 'AK', secretAccessKey: 'SK' }).open();
    const creds = await resolveConfig(client, 'credentials');
    assert.equal(creds.accessKeyId, 'AK');
    assert.equal(creds.secretAccessKey, 'SK');
    const endpoint = await resolveConfig<{ hostname: string; port: number }>(client, 'endpoint');
    assert.equal(endpoint.hostname, 'localhost');
    assert.equal(endpoint.port, 8000);
  });

  it('testConnection fails when DynamoDB is unreachable or denies access', async () => {
    ddb.reset();
    ddb.on(ListTablesCommand).rejects(new Error('UnrecognizedClientException'));
    await assert.rejects(makeDriver().testConnection(), /UnrecognizedClientException/);
  });
});

describe('splitStatements', () => {
  it('splits on semicolons outside quotes and drops empty statements', () => {
    assert.deepEqual(splitStatements(`SELECT * FROM "a;b" WHERE x = 'c;d';\n\n;SELECT 1;`), [
      `SELECT * FROM "a;b" WHERE x = 'c;d'`,
      'SELECT 1',
    ]);
  });

  it('ignores semicolons and quotes in comments', () => {
    assert.deepEqual(splitStatements(`-- don't; stop\nSELECT 1; SELECT /* it's; "fine */ 2; SELECT 3 -- end;`), [
      `-- don't; stop\nSELECT 1`,
      `SELECT /* it's; "fine */ 2`,
      'SELECT 3 -- end;',
    ]);
  });

  it.each(['\n', '\r', '\r\n'])('ends a line comment at the line ending %j, as DynamoDB does', (eol) => {
    assert.deepEqual(splitStatements(`SELECT 1 -- note;${eol}; SELECT 2`), ['SELECT 1 -- note;', 'SELECT 2']);
  });

  it('does not take dashes or slashes in quotes for comments', () => {
    assert.deepEqual(splitStatements(`SELECT '--a'; SELECT "/*b"; SELECT 5 - 1`), [`SELECT '--a'`, `SELECT "/*b"`, 'SELECT 5 - 1']);
  });

  it('drops a statement that is only comments', () => {
    assert.deepEqual(splitStatements('SELECT 1; -- done\n/* bye; */'), ['SELECT 1']);
  });
});

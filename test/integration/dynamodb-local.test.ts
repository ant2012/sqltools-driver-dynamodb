// Runs against DynamoDB Local: npm run dev:up && npm run test:integration
import { describe, it, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert/strict';
import { DynamoDBClient, CreateTableCommand, DeleteTableCommand, waitUntilTableExists } from '@aws-sdk/client-dynamodb';
import { ContextValue } from '@sqltools/types';
import { makeDriver } from '../helpers';

const endpoint = process.env.DYNAMODB_ENDPOINT || 'http://localhost:8000';
const table = `it_movies_${Date.now()}`;
const admin = new DynamoDBClient({ region: 'us-east-1', endpoint, credentials: { accessKeyId: 'local', secretAccessKey: 'local' } });
const driver = makeDriver({ endpoint });

/** Runs statements that must succeed. */
async function run(statements: string) {
  const results = await driver.query(statements, {});
  assert.ok(results.every((r) => !r.error), JSON.stringify(results.map((r) => r.messages)));
  return results;
}

// Every test can run alone: the two movies are there from the start, and a test deletes what it adds.
describe('DynamoDB Local', () => {
  beforeAll(async () => {
    await admin.send(new CreateTableCommand({
      TableName: table,
      AttributeDefinitions: [{ AttributeName: 'year', AttributeType: 'N' }, { AttributeName: 'title', AttributeType: 'S' }],
      KeySchema: [{ AttributeName: 'year', KeyType: 'HASH' }, { AttributeName: 'title', KeyType: 'RANGE' }],
      BillingMode: 'PAY_PER_REQUEST',
    }));
    await waitUntilTableExists({ client: admin, maxWaitTime: 30 }, { TableName: table });
    await run(
      `INSERT INTO "${table}" VALUE {'year': 2010, 'title': 'Inception', 'info': {'director': 'Nolan'}};
       INSERT INTO "${table}" VALUE {'year': 2014, 'title': 'Interstellar', 'rating': 8.7}`,
    );
  });

  afterAll(async () => {
    await driver.close();
    await admin.send(new DeleteTableCommand({ TableName: table }));
    admin.destroy();
  });

  it('connects', async () => {
    await driver.testConnection();
  });

  it('selects sparse items', async () => {
    const [res] = await driver.query(`SELECT * FROM "${table}"`, {});
    assert.equal(res.error, undefined);
    assert.deepEqual(res.cols.slice(0, 2), ['year', 'title']);
    assert.deepEqual(res.cols.slice(2).sort(), ['info', 'rating']);
    const byTitle = Object.fromEntries(res.results.map((r) => [r.title, r]));
    assert.equal(byTitle.Inception.rating, null);
    assert.equal(byTitle.Inception.info, '{"director":"Nolan"}');
    assert.equal(byTitle.Interstellar.info, null);
  });

  it('filters by key', async () => {
    const [res] = await driver.query(`SELECT title FROM "${table}" WHERE "year" = 2014`, {});
    assert.deepEqual(res.results, [{ title: 'Interstellar' }]);
  });

  it('pages through Show Records', async () => {
    const [all] = await driver.query(`SELECT * FROM "${table}"`, {});
    assert.equal(all.results.length, 2);
    const seen: unknown[] = [];
    for (let page = 0; page < all.results.length; page++) {
      const [res] = await driver.showRecords({ label: table } as never, { limit: 1, page });
      assert.equal(res.error, undefined);
      assert.equal(res.total, Math.min(page + 2, all.results.length));
      seen.push(...res.results.map((r) => r.title));
    }
    assert.deepEqual(seen, all.results.map((r) => r.title));
  });

  it('inserts, reads back and deletes long numbers and nested sets', async () => {
    const [, read, , gone] = await run(
      `INSERT INTO "${table}" VALUE {'year': 1900, 'title': 'Values', 'big': 1234567890123456789, 'info': {'tags': <<'a', 'b'>>}};
       SELECT big, info FROM "${table}" WHERE "year" = 1900;
       DELETE FROM "${table}" WHERE "year" = 1900 AND "title" = 'Values';
       SELECT * FROM "${table}" WHERE "year" = 1900`,
    );
    assert.deepEqual(JSON.parse(JSON.stringify(read.results)), [{ big: '1234567890123456789', info: '{"tags":["a","b"]}' }]);
    assert.deepEqual(gone.results, []);
  });

  it('reads attributes named like object members', async () => {
    const [, read] = await run(
      `INSERT INTO "${table}" VALUE {'year': 1901, 'title': 'Names', '__proto__': 'lost by the SDK', 'toString': 't', 'info': {'__proto__': 'p'}};
       SELECT * FROM "${table}" WHERE "year" = 1901;
       DELETE FROM "${table}" WHERE "year" = 1901 AND "title" = 'Names'`,
    );
    const row = Object.fromEntries(Object.entries(read.results[0]).map(([k, v]) => [`_${k}`, v]));
    assert.deepEqual(row, { _year: 1901, _title: 'Names', ___proto__: '(unreadable)', _toString: 't', _info: '{"__proto__":"p"}' });
  });

  it('runs statements with comments', async () => {
    const results = await driver.query(
      `-- don't split; here\nSELECT title FROM "${table}" WHERE "year" = 2014; SELECT title /* nor; here */ FROM "${table}" WHERE "year" = 2010; -- done`,
      {},
    );
    assert.deepEqual(results.map((r) => r.results), [[{ title: 'Interstellar' }], [{ title: 'Inception' }]]);
  });

  it('reports a bad statement as an error result', async () => {
    const [res] = await driver.query('SELECT * FROM "does_not_exist"', {});
    assert.equal(res.error, true);
  });

  it('shows the table and its keys in the explorer', async () => {
    const tables = await driver.getChildrenForItem({ item: { type: ContextValue.RESOURCE_GROUP } as never });
    assert.ok(tables.some((t) => t.label === table));
    const cols = await driver.getChildrenForItem({ item: { type: ContextValue.TABLE, label: table } as never });
    assert.deepEqual(cols.map((c) => c.label), ['year', 'title']);
  });
});

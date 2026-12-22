import { describe, it, beforeEach, afterEach } from 'vitest';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mockClient } from 'aws-sdk-client-mock';
import { DynamoDBClient, ExecuteStatementCommand, DescribeTableCommand, ListTablesCommand } from '@aws-sdk/client-dynamodb';
import { marshall } from '@aws-sdk/util-dynamodb';
import { ContextValue, NSDatabase } from '@sqltools/types';
import { makeDriver, messageText, resolveConfig } from '../helpers';

const ddb = mockClient(DynamoDBClient);
const moviesTable = {
  TableName: 'Movies',
  TableStatus: 'ACTIVE',
  ItemCount: 3,
  KeySchema: [{ AttributeName: 'year', KeyType: 'HASH' }, { AttributeName: 'title', KeyType: 'RANGE' }],
  AttributeDefinitions: [
    { AttributeName: 'year', AttributeType: 'N' },
    { AttributeName: 'title', AttributeType: 'S' },
    { AttributeName: 'lang', AttributeType: 'S' },
  ],
  LocalSecondaryIndexes: [{ IndexName: 'byLang', KeySchema: [{ AttributeName: 'year', KeyType: 'HASH' }, { AttributeName: 'lang', KeyType: 'RANGE' }] }],
};

beforeEach(() => {
  ddb.reset();
  ddb.on(DescribeTableCommand, { TableName: 'Movies' }).resolves({ Table: moviesTable as never });
});
afterEach(() => ddb.reset());

describe('table actions', () => {
  it('showRecords selects every item from the table', async () => {
    ddb.on(ExecuteStatementCommand).resolves({ Items: [marshall({ year: 1, title: 'a' })] });
    const [res] = await makeDriver().showRecords({ label: 'Movies' } as never, { limit: 50 });
    assert.equal(ddb.commandCalls(ExecuteStatementCommand)[0].args[0].input.Statement, 'SELECT * FROM "Movies"');
    assert.deepEqual(res.results, [{ year: 1, title: 'a' }]);
  });

  it('describeTable lists declared attributes with their key role', async () => {
    const [res] = await makeDriver().describeTable({ label: 'Movies' } as never, {});
    assert.deepEqual(res.cols, ['attribute', 'type', 'key']);
    assert.deepEqual(res.results, [
      { attribute: 'year', type: 'N', key: 'HASH' },
      { attribute: 'title', type: 'S', key: 'RANGE' },
      { attribute: 'lang', type: 'S', key: 'index:byLang' },
    ]);
    assert.match(messageText(res.messages[0]), /Status: ACTIVE, items: 3/);
  });

  it('describeTable and the explorer show the table as it is now', async () => {
    const driver = makeDriver();
    const expand = () => driver.getChildrenForItem({ item: { type: ContextValue.TABLE, label: 'Movies' } as never });
    await driver.describeTable({ label: 'Movies' } as never, {});
    ddb.on(DescribeTableCommand, { TableName: 'Movies' }).resolves({
      Table: { ...moviesTable, TableStatus: 'UPDATING', AttributeDefinitions: moviesTable.AttributeDefinitions.slice(0, 2) } as never,
    });
    assert.deepEqual((await expand()).map((c) => c.label), ['year', 'title']);
    const [res] = await driver.describeTable({ label: 'Movies' } as never, {});
    assert.match(messageText(res.messages[0]), /Status: UPDATING/);

    ddb.on(DescribeTableCommand, { TableName: 'Movies' }).rejects(new Error('not found'));
    await assert.rejects(driver.describeTable({ label: 'Movies' } as never, {}), /not found/);
    await assert.rejects(expand(), /not found/);
  });

  it('describeTable shows an empty result for a table with no declared attributes', async () => {
    ddb.on(DescribeTableCommand, { TableName: 'Bare' }).resolves({ Table: { TableName: 'Bare' } });
    const [res] = await makeDriver().describeTable({ label: 'Bare' } as never, {});
    assert.deepEqual(res.results, []);
    assert.deepEqual(res.cols, []);
  });
});

describe('values', () => {
  it('keeps scalars and null as they are, and shows binary as base64', async () => {
    const bin = new Uint8Array([1, 2]);
    ddb.on(ExecuteStatementCommand).resolves({ Items: [marshall({ year: 1, title: 't', ok: true, nothing: null, bin })] });
    const [res] = await makeDriver().query('SELECT * FROM "Movies"', {});
    const row = res.results[0];
    assert.equal(row.ok, true);
    assert.equal(row.nothing, null);
    assert.equal(row.bin, 'AQI=');
  });

  it('returns no rows and no columns for a statement that yields no items', async () => {
    ddb.on(ExecuteStatementCommand).resolves({});
    const [res] = await makeDriver().query(`UPDATE "Movies" SET rating = 9 WHERE "year" = 1 AND "title" = 't'`, {});
    assert.deepEqual(res.results, []);
    assert.deepEqual(res.cols, []);
    assert.match(messageText(res.messages[0]), /^0 item\(s\)$/);
  });

  it('reports a non-Error rejection as text', async () => {
    ddb.on(ExecuteStatementCommand).rejects('plain failure' as never);
    const [res] = await makeDriver().query('SELECT * FROM "Movies"', {});
    assert.equal(res.error, true);
    assert.match(messageText(res.messages[0]), /plain failure/);
  });

  it('runs nothing for an empty editor', async () => {
    const results = await makeDriver().query('  ;  \n', {});
    assert.deepEqual(results, []);
    assert.equal(ddb.commandCalls(ExecuteStatementCommand).length, 0);
  });

  it('defaults to 100 items per query', async () => {
    ddb.on(ExecuteStatementCommand).resolves({ Items: [] });
    await makeDriver().query('SELECT * FROM "Movies"', {});
    assert.equal(ddb.commandCalls(ExecuteStatementCommand)[0].args[0].input.Limit, 100);
  });
});

describe('explorer edge cases', () => {
  it('shows the Tables group for a connected connection too', async () => {
    const children = await makeDriver().getChildrenForItem({ item: { type: ContextValue.CONNECTED_CONNECTION } as never });
    assert.deepEqual(children.map((c) => c.label), ['Tables']);
  });

  it('returns no children for item types DynamoDB does not have', async () => {
    assert.deepEqual(await makeDriver().getChildrenForItem({ item: { type: ContextValue.FUNCTION } as never }), []);
  });

  it('lists no tables when the account has none', async () => {
    ddb.on(ListTablesCommand).resolves({});
    assert.deepEqual(await makeDriver().getChildrenForItem({ item: { type: ContextValue.RESOURCE_GROUP } as never }), []);
  });

  it('searches columns across the given tables', async () => {
    const found = await makeDriver().searchItems(ContextValue.COLUMN, 'LA', { tables: [{ label: 'Movies' } as NSDatabase.ITable] });
    assert.deepEqual(found.map((c) => c.label), ['lang']);
  });

  it('searches with no text or tables', async () => {
    ddb.on(ListTablesCommand).resolves({ TableNames: ['A'] });
    const driver = makeDriver();
    assert.deepEqual((await driver.searchItems(ContextValue.TABLE, undefined as never)).map((t) => t.label), ['A']);
    assert.deepEqual(await driver.searchItems(ContextValue.COLUMN, ''), []);
    assert.deepEqual(await driver.searchItems(ContextValue.FUNCTION, 'x'), []);
  });

  it('has no static completions', async () => {
    assert.deepEqual(await makeDriver().getStaticCompletions(), {});
  });
});

describe('connection lifecycle', () => {
  it('reuses one client until closed, then makes a new one', async () => {
    const driver = makeDriver();
    const first = await driver.open();
    assert.equal(await driver.open(), first);
    await driver.close();
    const second = await driver.open();
    assert.notEqual(second, first);
  });

  it('forgets described tables on close', async () => {
    const driver = makeDriver();
    const tables = [{ label: 'Movies' } as NSDatabase.ITable];
    await driver.searchItems(ContextValue.COLUMN, '', { tables });
    await driver.close();
    await driver.searchItems(ContextValue.COLUMN, '', { tables });
    assert.equal(ddb.commandCalls(DescribeTableCommand).length, 2);
  });

  it('close does nothing when never opened', async () => {
    await makeDriver().close();
  });

  it('testConnection lists tables', async () => {
    ddb.on(ListTablesCommand).resolves({ TableNames: [] });
    await makeDriver().testConnection();
    assert.equal(ddb.commandCalls(ListTablesCommand)[0].args[0].input.Limit, 1);
  });
});

describe('authentication', () => {
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
  });

  it('passes the session token with access keys', async () => {
    const client = await makeDriver({ sessionToken: 'TOKEN' }).open();
    assert.equal((await resolveConfig(client, 'credentials')).sessionToken, 'TOKEN');
  });

  it('reads the named profile', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ddb-'));
    writeFileSync(join(dir, 'credentials'), '[dev]\naws_access_key_id = PROFILE_AK\naws_secret_access_key = PROFILE_SK\n');
    writeFileSync(join(dir, 'config'), '');
    process.env.AWS_SHARED_CREDENTIALS_FILE = join(dir, 'credentials');
    process.env.AWS_CONFIG_FILE = join(dir, 'config');
    const client = await makeDriver({ authMethod: 'Profile', profile: 'dev' }).open();
    assert.equal((await resolveConfig(client, 'credentials')).accessKeyId, 'PROFILE_AK');
  });

  it('falls back to the "default" profile when none is named', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ddb-'));
    writeFileSync(join(dir, 'credentials'), '[default]\naws_access_key_id = DEFAULT_AK\naws_secret_access_key = SK\n');
    writeFileSync(join(dir, 'config'), '');
    process.env.AWS_SHARED_CREDENTIALS_FILE = join(dir, 'credentials');
    process.env.AWS_CONFIG_FILE = join(dir, 'config');
    delete process.env.AWS_PROFILE;
    const client = await makeDriver({ authMethod: 'Profile', profile: '' }).open();
    assert.equal((await resolveConfig(client, 'credentials')).accessKeyId, 'DEFAULT_AK');
  });

  it('uses the default credential chain', async () => {
    process.env.AWS_ACCESS_KEY_ID = 'ENV_AK';
    process.env.AWS_SECRET_ACCESS_KEY = 'ENV_SK';
    const client = await makeDriver({ authMethod: 'Default credential chain', accessKeyId: undefined, secretAccessKey: undefined }).open();
    assert.equal((await resolveConfig(client, 'credentials')).accessKeyId, 'ENV_AK');
  });

  it('uses the region and AWS endpoint when no endpoint is set', async () => {
    const client = await makeDriver({ region: 'eu-west-1' }).open();
    assert.equal(await resolveConfig<string>(client, 'region'), 'eu-west-1');
    const ep = await (client.config as unknown as { endpointProvider: (p: object) => Promise<{ url: URL }> }).endpointProvider({ Region: 'eu-west-1' });
    assert.equal(ep.url.hostname, 'dynamodb.eu-west-1.amazonaws.com');
  });
});

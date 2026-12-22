import { describe, it, beforeEach, afterEach } from 'vitest';
import assert from 'node:assert/strict';
import { mockClient } from 'aws-sdk-client-mock';
import { DynamoDBClient, ExecuteStatementCommand, DescribeTableCommand } from '@aws-sdk/client-dynamodb';
import { marshall } from '@aws-sdk/util-dynamodb';
import { makeDriver, messageText } from '../helpers';

const ddb = mockClient(DynamoDBClient);
const table = { label: 'Movies' } as never;
const calls = () => ddb.commandCalls(ExecuteStatementCommand).map((c) => c.args[0].input);

/** A table of `count` items. Like DynamoDB, it returns a token whenever a request stops at its limit, even after the last item. */
function fakeTable(count: number, maxPerRequest = Infinity) {
  ddb.on(ExecuteStatementCommand).callsFake(({ NextToken, Limit }) => {
    const start = Number(NextToken ?? 0);
    const size = Math.min(Limit, maxPerRequest);
    const ids = Array.from({ length: Math.max(0, Math.min(size, count - start)) }, (_, i) => start + i);
    return { Items: ids.map((id) => marshall({ id })), NextToken: start + size <= count ? String(start + size) : undefined };
  });
}

const ids = (res: { results: unknown[] }) => (res.results as { id: number }[]).map((r) => r.id);

beforeEach(() => {
  ddb.reset();
  ddb.on(DescribeTableCommand).resolves({ Table: { TableName: 'Movies', KeySchema: [{ AttributeName: 'id', KeyType: 'HASH' }] } });
});
afterEach(() => ddb.reset());

describe('showRecords paging', () => {
  it('returns the requested page with the fields SQLTools needs to page', async () => {
    fakeTable(5);
    const driver = makeDriver();
    const [first] = await driver.showRecords(table, { limit: 2, page: 0 });
    assert.deepEqual(ids(first), [0, 1]);
    assert.deepEqual([first.page, first.pageSize, first.total], [0, 2, 3]);
    assert.equal(first.queryType, 'showRecords');
    assert.equal(first.queryParams, table);
    assert.match(messageText(first.messages[0]), /^2 item\(s\) \(more available\)$/);

    const [second] = await driver.showRecords(table, { limit: 2, page: 1 });
    assert.deepEqual(ids(second), [2, 3]);
    assert.equal(second.total, 5);

    const [last] = await driver.showRecords(table, { limit: 2, page: 2 });
    assert.deepEqual(ids(last), [4]);
    assert.deepEqual([last.page, last.total], [2, 5]);
    assert.match(messageText(last.messages[0]), /^1 item\(s\)$/);
  });

  it('uses the limit from SQLTools, not the connection item limit', async () => {
    fakeTable(10);
    const [res] = await makeDriver({ pageLimit: 3 }).showRecords(table, { limit: 5 });
    assert.equal(res.results.length, 5);
  });

  it('offers no further page when the items end exactly at the page size', async () => {
    fakeTable(2);
    const [res] = await makeDriver().showRecords(table, { limit: 2 });
    assert.equal(res.total, 2);
  });

  it('fills a page from several responses', async () => {
    fakeTable(5, 1);
    const [res] = await makeDriver().showRecords(table, { limit: 3 });
    assert.deepEqual(ids(res), [0, 1, 2]);
  });

  it('continues from the saved position instead of reading earlier pages again', async () => {
    fakeTable(6);
    const driver = makeDriver();
    await driver.showRecords(table, { limit: 2, page: 0 });
    ddb.resetHistory();
    await driver.showRecords(table, { limit: 2, page: 1 });
    assert.equal(calls()[0].NextToken, '2');
  });

  it('reaches a page it has no saved position for', async () => {
    fakeTable(6);
    const driver = makeDriver();
    await driver.showRecords(table, { limit: 2, page: 0 });
    await driver.close();
    const [res] = await driver.showRecords(table, { limit: 2, page: 2 });
    assert.deepEqual(ids(res), [4, 5]);
  });

  it('shows the last page when the requested one no longer exists', async () => {
    fakeTable(3);
    const [res] = await makeDriver().showRecords(table, { limit: 2, page: 5 });
    assert.deepEqual(ids(res), [2]);
    assert.deepEqual([res.page, res.total], [1, 3]);
  });

  it('keeps the page when only the check for a next page fails', async () => {
    ddb.on(ExecuteStatementCommand).resolvesOnce({ Items: [marshall({ id: 0 }), marshall({ id: 1 })], NextToken: '2' }).rejects(new Error('throttled'));
    const [res] = await makeDriver().showRecords(table, { limit: 2 });
    assert.equal(res.error, undefined);
    assert.deepEqual(ids(res), [0, 1]);
    assert.equal(res.total, 3);
  });

  it('returns an error result, then starts over from the first page', async () => {
    fakeTable(6);
    const driver = makeDriver();
    await driver.showRecords(table, { limit: 2, page: 0 });
    ddb.on(ExecuteStatementCommand).rejects(new Error('token expired'));
    const [failed] = await driver.showRecords(table, { limit: 2, page: 1 });
    assert.equal(failed.error, true);
    assert.match(messageText(failed.messages[0]), /token expired/);
    // SQLTools re-runs a result from these fields.
    assert.deepEqual([failed.queryType, failed.queryParams, failed.page, failed.pageSize], ['showRecords', table, 1, 2]);

    fakeTable(6);
    ddb.resetHistory();
    const [res] = await driver.showRecords(table, { limit: 2, page: 1 });
    assert.equal(calls()[0].NextToken, undefined);
    assert.deepEqual(ids(res), [2, 3]);
  });
});

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mockClient } from 'aws-sdk-client-mock';
import { DynamoDBClient, ExecuteStatementCommand, DescribeTableCommand, ListTablesCommand, ResourceNotFoundException } from '@aws-sdk/client-dynamodb';
import { ContextValue, NSDatabase } from '@sqltools/types';
import { setReportSink } from '../../src/ls/report';
import type { ErrorReportPayload } from '../../src/error-reports';
import { makeDriver } from '../helpers';

const ddb = mockClient(DynamoDBClient);
let sent: ErrorReportPayload[];
const table = { label: 'Movies' } as NSDatabase.ITable;
const notFound = () => new ResourceNotFoundException({ message: 'Requested resource not found', $metadata: {} });

beforeEach(() => {
  ddb.reset();
  sent = [];
  setReportSink((p) => sent.push(p));
});
afterEach(() => setReportSink(undefined));

describe('driver error reports', () => {
  it('reports a bug in a query and still shows it as an error result', async () => {
    ddb.on(ExecuteStatementCommand).rejects(new TypeError('bug in query'));
    const [res] = await makeDriver().query('SELECT * FROM "Movies"', {});
    expect(res.error).toBe(true);
    expect(sent).toMatchObject([{ where: 'query', name: 'TypeError', message: 'bug in query' }]);
  });

  it('reports a bug in Show Records and still shows it as an error result', async () => {
    ddb.on(ExecuteStatementCommand).rejects(new TypeError('bug in paging'));
    const [res] = await makeDriver().showRecords(table, { limit: 50 });
    expect(res.error).toBe(true);
    expect(sent).toMatchObject([{ where: 'showRecords', name: 'TypeError', message: 'bug in paging' }]);
  });

  it('does not report an error DynamoDB returned for a query', async () => {
    ddb.on(ExecuteStatementCommand).rejects(notFound());
    const [res] = await makeDriver().query('SELECT * FROM "Nope"', {});
    expect(res.error).toBe(true);
    expect(sent).toEqual([]);
  });

  it('reports a bug while browsing, then passes it on to SQLTools', async () => {
    ddb.on(ListTablesCommand).rejects(new TypeError('bug in explorer'));
    await expect(makeDriver().getChildrenForItem({ item: { type: ContextValue.RESOURCE_GROUP } as never })).rejects.toThrow('bug in explorer');
    expect(sent).toMatchObject([{ where: 'getChildrenForItem' }]);
  });

  it('names the failing call', async () => {
    ddb.on(DescribeTableCommand).rejects(new TypeError('b'));
    ddb.on(ListTablesCommand).rejects(new TypeError('b'));
    const d = makeDriver();
    await expect(d.describeTable(table, {})).rejects.toThrow();
    await expect(d.searchItems(ContextValue.TABLE, 'x')).rejects.toThrow();
    await expect(d.testConnection()).rejects.toThrow();
    expect(sent.map((s) => s.where)).toEqual(['describeTable', 'searchItems', 'testConnection']);
  });

  it('reports a failure to create the client', async () => {
    const d = makeDriver();
    (d as unknown as { connect: () => Promise<never> }).connect = () => Promise.reject(new TypeError('bad config'));
    await expect(d.open()).rejects.toThrow('bad config');
    expect(sent).toMatchObject([{ where: 'open' }]);
  });

  it('does not report a missing table or refused connection', async () => {
    ddb.on(DescribeTableCommand).rejects(notFound());
    ddb.on(ListTablesCommand).rejects(Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }));
    const d = makeDriver();
    await expect(d.describeTable(table, {})).rejects.toThrow();
    await expect(d.testConnection()).rejects.toThrow();
    expect(sent).toEqual([]);
  });

  it('does not report when only the key lookup for column order fails', async () => {
    ddb.on(DescribeTableCommand).rejects(new TypeError('b'));
    ddb.on(ExecuteStatementCommand).resolves({ Items: [] });
    await makeDriver().query('SELECT * FROM "Movies"', {});
    expect(sent).toEqual([]);
  });
});

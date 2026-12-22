import AbstractDriver from '@sqltools/base-driver';
import { IConnectionDriver, IBaseQueries, IQueryOptions, MConnectionExplorer, NSDatabase, ContextValue } from '@sqltools/types';
import {
  AttributeValue,
  DynamoDBClient,
  DynamoDBClientConfig,
  ExecuteStatementCommand,
  ListTablesCommand,
  DescribeTableCommand,
  TableDescription,
} from '@aws-sdk/client-dynamodb';
import { fromIni } from '@aws-sdk/credential-providers';
import { randomUUID } from 'crypto';
import { reportError } from './report';

interface DriverOptions {
  region: string;
  endpoint?: string;
  authMethod: 'Default credential chain' | 'Profile' | 'Access key';
  profile?: string;
  accessKeyId?: string;
  secretAccessKey?: string;
  sessionToken?: string;
  pageLimit?: number;
}

const DEFAULT_PAGE_LIMIT = 100;

// A filter that matches little would otherwise read a whole table, which costs money. Each request reads up to 1 MB.
const MAX_REQUESTS_PER_QUERY = 100;

type Row = Record<string, unknown>;

export default class DynamoDBDriver extends AbstractDriver<DynamoDBClient, DriverOptions> implements IConnectionDriver {
  // DynamoDB has no SQL catalog, so the generic query builders are unused:
  // showRecords, describeTable and the explorer are implemented directly below.
  queries = {} as IBaseQueries;

  private tableCache = new Map<string, TableDescription>();

  // DynamoDB pages have no offsets, only a token that continues the previous page.
  // Keeps the token each Show Records page starts from, by table and page size.
  private pageStarts = new Map<string, (string | undefined)[]>();

  public async open() {
    return this.guard('open', () => this.connect());
  }

  private async connect() {
    if (this.connection) return this.connection;

    const c = this.credentials as unknown as DriverOptions;
    const config: DynamoDBClientConfig = { region: c.region };
    if (c.endpoint) config.endpoint = c.endpoint;
    if (c.authMethod === 'Profile') {
      config.credentials = fromIni({ profile: c.profile || 'default' });
    } else if (c.authMethod === 'Access key') {
      config.credentials = {
        accessKeyId: c.accessKeyId!,
        secretAccessKey: c.secretAccessKey!,
        sessionToken: c.sessionToken || undefined,
      };
    }

    this.connection = Promise.resolve(new DynamoDBClient(config));
    return this.connection;
  }

  public async close() {
    if (!this.connection) return;
    (await this.connection).destroy();
    this.connection = undefined as unknown as Promise<DynamoDBClient>;
    this.tableCache.clear();
    this.pageStarts.clear();
  }

  public async testConnection() {
    await this.guard('testConnection', async () => {
      const client = await this.connect();
      await client.send(new ListTablesCommand({ Limit: 1 }));
    });
  }

  public query: (typeof AbstractDriver)['prototype']['query'] = async (queries, opt = {}) => {
    const client = await this.open();
    const statements = splitStatements(String(queries));
    const limit = (this.credentials as unknown as DriverOptions).pageLimit || DEFAULT_PAGE_LIMIT;
    const results: NSDatabase.IResult[] = [];

    for (const statement of statements) {
      try {
        const { items, incomplete } = await this.fetchMatches(client, statement, limit);
        const messages = [this.prepareMessage(`${items.length} item(s)${incomplete ? ` (${incomplete})` : ''}`)];
        results.push(this.result(statement, opt, items, messages, await this.keyColumns(statement)));
      } catch (err) {
        reportError(err, 'query', this.credentials);
        results.push(this.failure(statement, opt, err));
      }
    }
    // The base class types results by the query's expected row type; ours are untyped rows.
    return results as never;
  };

  public async showRecords(table: NSDatabase.ITable, opt: IQueryOptions & { limit: number; page?: number }) {
    const { limit, page: requested = 0 } = opt;
    const client = await this.open();
    const statement = `SELECT * FROM "${table.label}"`;
    const key = JSON.stringify([table.label, limit]);
    const starts = (requested > 0 && this.pageStarts.get(key)) || [undefined];
    this.pageStarts.set(key, starts);

    // SQLTools pages and re-runs the result from these fields.
    const paging = { queryType: 'showRecords' as const, queryParams: table, pageSize: limit };

    try {
      const { items, page, more } = await this.readPage(client, statement, limit, starts, requested);
      const messages = [this.prepareMessage(`${items.length} item(s)${more ? ' (more available)' : ''}`)];
      // DynamoDB can't count items cheaply. One more than seen so far makes SQLTools offer the next page.
      const total = page * limit + items.length + (more ? 1 : 0);
      return [{ ...this.result(statement, opt, items, messages, await this.keyColumns(statement)), ...paging, page, total }];
    } catch (err) {
      this.pageStarts.delete(key);
      reportError(err, 'showRecords', this.credentials);
      return [{ ...this.failure(statement, opt, err), ...paging, page: requested }];
    }
  }

  public async describeTable(table: NSDatabase.ITable, opt: IQueryOptions) {
    return this.guard('describeTable', async () => {
      const desc = await this.describe(table.label, true);
      const rows = (desc.AttributeDefinitions || []).map((a) => ({
        attribute: a.AttributeName,
        type: a.AttributeType,
        key: keyRole(desc, a.AttributeName!),
      }));
      const status = this.prepareMessage(`Status: ${desc.TableStatus}, items: ${desc.ItemCount}`);
      return [this.result(`DESCRIBE "${table.label}"`, opt, rows, [status])];
    });
  }

  public async getChildrenForItem({ item }: { item: NSDatabase.SearchableItem; parent?: NSDatabase.SearchableItem }) {
    return this.guard('getChildrenForItem', async (): Promise<MConnectionExplorer.IChildItem[]> => {
      switch (item.type) {
        case ContextValue.CONNECTION:
        case ContextValue.CONNECTED_CONNECTION:
          return [
            { label: 'Tables', type: ContextValue.RESOURCE_GROUP, iconId: 'folder', childType: ContextValue.TABLE, schema: '', database: '' },
          ];
        case ContextValue.RESOURCE_GROUP:
          return this.listTables();
        case ContextValue.TABLE:
          return this.listColumns(item.label, true);
      }
      return [];
    });
  }

  public async searchItems(
    itemType: ContextValue,
    search: string,
    extra: { tables?: NSDatabase.ITable[] } = {},
  ): Promise<NSDatabase.SearchableItem[]> {
    return this.guard('searchItems', async () => {
      const s = (search || '').toLowerCase();
      if (itemType === ContextValue.TABLE) {
        return (await this.listTables()).filter((t) => t.label.toLowerCase().includes(s));
      }
      if (itemType === ContextValue.COLUMN) {
        const cols = await Promise.all((extra.tables || []).map((t) => this.listColumns(t.label)));
        return cols.flat().filter((c) => c.label.toLowerCase().includes(s));
      }
      return [];
    });
  }

  /** Runs a call from SQLTools, reporting an unexpected failure before passing it on. */
  private async guard<T>(where: string, run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (err) {
      reportError(err, where, this.credentials);
      throw err;
    }
  }

  public async getStaticCompletions() {
    return {};
  }

  private async listTables(): Promise<NSDatabase.ITable[]> {
    const client = await this.connect();
    const names: string[] = [];
    let start: string | undefined;
    do {
      const res = await client.send(new ListTablesCommand({ ExclusiveStartTableName: start }));
      names.push(...(res.TableNames || []));
      start = res.LastEvaluatedTableName;
    } while (start);

    return names.map((name) => ({
      label: name,
      type: ContextValue.TABLE,
      isView: false,
      schema: '',
      database: '',
      iconName: 'table',
      childType: ContextValue.COLUMN,
    }));
  }

  // DynamoDB is schemaless: only key and index attributes are declared.
  private async listColumns(tableName: string, fresh = false): Promise<NSDatabase.IColumn[]> {
    const desc = await this.describe(tableName, fresh);
    return (desc.AttributeDefinitions || []).map((a) => {
      const role = keyRole(desc, a.AttributeName!);
      return {
        label: a.AttributeName!,
        type: ContextValue.COLUMN,
        dataType: a.AttributeType!,
        detail: [a.AttributeType, role].filter(Boolean).join(' '),
        isNullable: !role.startsWith('HASH') && !role.startsWith('RANGE'),
        isPk: role.startsWith('HASH') || role.startsWith('RANGE'),
        iconName: role ? 'pk' : 'column',
        table: tableName,
        schema: '',
        database: '',
        childType: ContextValue.NO_CHILD,
      };
    });
  }

  /** `fresh` asks DynamoDB again, for what the user opens. Otherwise a table is described once per connection. */
  private async describe(tableName: string, fresh = false) {
    if (fresh) this.tableCache.delete(tableName);
    let desc = this.tableCache.get(tableName);
    if (!desc) {
      const client = await this.connect();
      desc = (await client.send(new DescribeTableCommand({ TableName: tableName }))).Table!;
      this.tableCache.set(tableName, desc);
    }
    return desc;
  }

  // Partition and sort key names of the statement's table, so they lead the result columns.
  private async keyColumns(statement: string): Promise<string[]> {
    const table = sourceTable(statement);
    if (!table) return [];
    try {
      const desc = await this.describe(table);
      return ['HASH', 'RANGE'].flatMap((t) => desc.KeySchema?.filter((k) => k.KeyType === t).map((k) => k.AttributeName!) || []);
    } catch {
      return [];
    }
  }

  /** Sends one request. `limit` is how many items DynamoDB reads, before it applies any filter. */
  private async execute(client: DynamoDBClient, statement: string, limit?: number, nextToken?: string) {
    const res = await client.send(new ExecuteStatementCommand({ Statement: statement, NextToken: nextToken, Limit: limit }));
    const items = (res.Items || []).map((i) => flatten(i));
    return { items, nextToken: res.NextToken };
  }

  /** Reads up to `limit` items of an unfiltered statement. The returned token continues right after the last one. */
  private async fetchItems(client: DynamoDBClient, statement: string, limit: number, nextToken?: string) {
    const items: Row[] = [];
    do {
      const res = await this.execute(client, statement, limit - items.length, nextToken);
      items.push(...res.items);
      nextToken = res.nextToken;
    } while (nextToken && items.length < limit);
    return { items, nextToken };
  }

  /** Reads up to `limit` items of any statement. `incomplete` says why there may be more. */
  private async fetchMatches(client: DynamoDBClient, statement: string, limit: number) {
    const { items, nextToken } = await this.execute(client, statement, limit);
    let token = nextToken;
    for (let requests = 1; token && items.length < limit; requests++) {
      if (requests === MAX_REQUESTS_PER_QUERY) return { items, incomplete: `stopped after ${requests} requests, more may exist` };
      // Too few items means a filter dropped some, so read full pages: a small limit would take many requests.
      const res = await this.execute(client, statement, undefined, token);
      items.push(...res.items);
      token = res.nextToken;
    }
    return { items: items.slice(0, limit), incomplete: items.length > limit || token ? `limited to ${limit}` : undefined };
  }

  /** Reads the requested page, or the last one if there are fewer, and records in `starts` where the next begins. */
  private async readPage(client: DynamoDBClient, statement: string, limit: number, starts: (string | undefined)[], requested: number) {
    // Continue from the nearest page with a known start, normally the requested one.
    for (let page = Math.min(requested, starts.length - 1); ; page++) {
      const { items, nextToken } = await this.fetchItems(client, statement, limit, starts[page]);
      const more = await this.hasMore(client, statement, nextToken);
      if (more) starts[page + 1] = nextToken;
      if (page === requested || !more) return { items, page, more };
    }
  }

  /** A token doesn't mean there are more items: DynamoDB also returns one after the last item. */
  private async hasMore(client: DynamoDBClient, statement: string, nextToken?: string): Promise<boolean> {
    if (!nextToken) return false;
    try {
      return (await this.fetchItems(client, statement, 1, nextToken)).items.length > 0;
    } catch {
      // Keep the page already read, and let the next one show the error if it lasts.
      return true;
    }
  }

  private failure(statement: string, opt: IQueryOptions, err: unknown): NSDatabase.IResult {
    return {
      ...this.result(statement, opt, [], [this.prepareMessage(err instanceof Error ? err.message : String(err))]),
      error: true,
      rawError: err instanceof Error ? err : new Error(String(err)),
    };
  }

  private result(
    query: string,
    opt: IQueryOptions,
    items: Row[],
    messages: NSDatabase.IResult['messages'],
    leadingCols: string[] = [],
  ): NSDatabase.IResult {
    const cols = Array.from(new Set([...leadingCols, ...items.flatMap((r) => Object.keys(r))])).filter((c) =>
      items.some((r) => Object.hasOwn(r, c)),
    );
    // Items are sparse: give every row every column, null where the item lacks the attribute.
    const rows = items.map((r) => Object.fromEntries(cols.map((c) => [c, Object.hasOwn(r, c) ? r[c] : null])));
    return {
      cols,
      connId: this.getId(),
      messages,
      results: rows,
      query,
      requestId: opt.requestId!,
      resultId: randomUUID(),
    };
  }
}

function keyRole(desc: TableDescription, attr: string): string {
  const primary = desc.KeySchema?.find((k) => k.AttributeName === attr)?.KeyType;
  if (primary) return primary;
  const idx = [...(desc.GlobalSecondaryIndexes || []), ...(desc.LocalSecondaryIndexes || [])].find((i) =>
    i.KeySchema?.some((k) => k.AttributeName === attr),
  );
  return idx ? `index:${idx.IndexName}` : '';
}

// Nested maps, lists and sets are shown as JSON in the results grid.
function flatten(item: Record<string, AttributeValue>): Row {
  return mapValues(item, (v) => {
    const p = toPlain(v);
    return p !== null && typeof p === 'object' ? JSON.stringify(p) : p;
  });
}

/** Unlike assigning properties, this keeps an attribute named `__proto__`. */
function mapValues<T>(map: Record<string, T>, fn: (v: T) => unknown): Row {
  return Object.fromEntries(Object.entries(map).map(([k, v]) => [k, fn(v)]));
}

/** A DynamoDB value as JSON can hold it: sets as lists, binary as base64. */
function toPlain(v: AttributeValue | undefined): unknown {
  // The SDK returns a top-level attribute named `__proto__` without its value.
  if (!v) return '(unreadable)';
  if (v.N !== undefined) return toNumber(v.N);
  if (v.B) return toBase64(v.B);
  if (v.M) return mapValues(v.M, toPlain);
  if (v.L) return v.L.map(toPlain);
  if (v.NS) return v.NS.map(toNumber);
  if (v.BS) return v.BS.map(toBase64);
  return v.S ?? v.BOOL ?? v.SS ?? null;
}

function toBase64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64');
}

/** DynamoDB numbers have up to 38 digits. One that a JavaScript number can't hold exactly stays text. */
function toNumber(text: string): number | string {
  const n = Number(text);
  const digits = text.replace(/e.*$/i, '').replace(/[-+.]/g, '').replace(/^0+|0+$/g, '');
  return digits.length <= 15 || String(n) === text ? n : text;
}

// A comment, a quoted string or name (closed or not), or any other single character.
const TOKENS = /--[^\r\n]*|\/\*[\s\S]*?(?:\*\/|$)|'[^']*'?|"[^"]*"?|[\s\S]/g;
const isComment = (token: string) => token.startsWith('--') || token.startsWith('/*');

/** The first table the statement reads from, ignoring comments and quoted text. */
function sourceTable(statement: string): string | undefined {
  const code = statement.replace(TOKENS, (t) => (isComment(t) ? ' ' : t.startsWith("'") ? "''" : t));
  // Matching quoted names too skips over any that contain FROM.
  for (const [, quoted, plain] of code.matchAll(/\bFROM\s+(?:"([^"]+)"|([\w.-]+))|"[^"]*"/gi)) {
    if (quoted || plain) return quoted || plain;
  }
  return undefined;
}

// Splits on semicolons outside quotes ('string', "identifier") and comments (-- and /* */).
export function splitStatements(text: string): string[] {
  const out: string[] = [];
  let cur = '';
  let hasCode = false;
  const end = () => {
    if (hasCode) out.push(cur.trim());
    cur = '';
    hasCode = false;
  };
  for (const [part] of text.matchAll(TOKENS)) {
    if (part === ';') {
      end();
      continue;
    }
    cur += part;
    if (part.trim() && !isComment(part)) hasCode = true;
  }
  end();
  return out;
}

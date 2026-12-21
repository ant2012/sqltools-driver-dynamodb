import AbstractDriver from '@sqltools/base-driver';
import { IConnectionDriver, IBaseQueries, IQueryOptions, MConnectionExplorer, NSDatabase, ContextValue } from '@sqltools/types';
import {
  DynamoDBClient,
  DynamoDBClientConfig,
  ExecuteStatementCommand,
  ListTablesCommand,
  DescribeTableCommand,
  TableDescription,
} from '@aws-sdk/client-dynamodb';
import { fromIni } from '@aws-sdk/credential-providers';
import { unmarshall } from '@aws-sdk/util-dynamodb';
import { randomUUID } from 'crypto';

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

export default class DynamoDBDriver extends AbstractDriver<DynamoDBClient, DriverOptions> implements IConnectionDriver {
  // DynamoDB has no SQL catalog, so the generic query builders are unused:
  // showRecords, describeTable and the explorer are implemented directly below.
  queries = {} as IBaseQueries;

  private tableCache = new Map<string, TableDescription>();

  public async open() {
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
    this.connection = null as any;
    this.tableCache.clear();
  }

  public async testConnection() {
    const client = await this.open();
    await client.send(new ListTablesCommand({ Limit: 1 }));
  }

  public query: (typeof AbstractDriver)['prototype']['query'] = async (queries, opt = {}) => {
    const client = await this.open();
    const statements = splitStatements(String(queries));
    const limit = (this.credentials as unknown as DriverOptions).pageLimit || DEFAULT_PAGE_LIMIT;
    const results: NSDatabase.IResult[] = [];

    for (const statement of statements) {
      try {
        const items: Record<string, any>[] = [];
        let nextToken: string | undefined;
        do {
          const res = await client.send(
            new ExecuteStatementCommand({ Statement: statement, NextToken: nextToken, Limit: limit - items.length }),
          );
          (res.Items || []).forEach((i) => items.push(flatten(unmarshall(i))));
          nextToken = res.NextToken;
        } while (nextToken && items.length < limit);

        const messages = [this.prepareMessage(`${items.length} item(s)${nextToken ? ` (limited to ${limit})` : ''}`)];
        results.push(this.result(statement, opt, items, messages, await this.keyColumns(statement)));
      } catch (err: any) {
        results.push({
          ...this.result(statement, opt, [], [this.prepareMessage(err.message || String(err))]),
          error: true,
          rawError: err,
        });
      }
    }
    return results as any;
  };

  public async showRecords(table: NSDatabase.ITable, opt: IQueryOptions & { limit: number; page?: number }) {
    return this.query(`SELECT * FROM "${table.label}"`, opt);
  }

  public async describeTable(table: NSDatabase.ITable, opt: IQueryOptions) {
    const desc = await this.describe(table.label);
    const rows = (desc.AttributeDefinitions || []).map((a) => ({
      attribute: a.AttributeName,
      type: a.AttributeType,
      key: keyRole(desc, a.AttributeName!),
    }));
    return [this.result(`DESCRIBE "${table.label}"`, opt, rows, [this.prepareMessage(`Status: ${desc.TableStatus}, items: ${desc.ItemCount}`)])];
  }

  public async getChildrenForItem({ item, parent }: { item: NSDatabase.SearchableItem; parent?: NSDatabase.SearchableItem }) {
    switch (item.type) {
      case ContextValue.CONNECTION:
      case ContextValue.CONNECTED_CONNECTION:
        return [
          { label: 'Tables', type: ContextValue.RESOURCE_GROUP, iconId: 'folder', childType: ContextValue.TABLE },
        ] as MConnectionExplorer.IChildItem[];
      case ContextValue.RESOURCE_GROUP:
        return this.listTables();
      case ContextValue.TABLE:
        return this.listColumns(item.label);
    }
    return [];
  }

  public async searchItems(itemType: ContextValue, search: string, extra: any = {}): Promise<NSDatabase.SearchableItem[]> {
    const s = (search || '').toLowerCase();
    if (itemType === ContextValue.TABLE) {
      return (await this.listTables()).filter((t) => t.label.toLowerCase().includes(s));
    }
    if (itemType === ContextValue.COLUMN) {
      const tables: NSDatabase.ITable[] = extra.tables || [];
      const cols = await Promise.all(tables.map((t) => this.listColumns(t.label)));
      return cols.flat().filter((c) => c.label.toLowerCase().includes(s));
    }
    return [];
  }

  public async getStaticCompletions() {
    return {};
  }

  private async listTables(): Promise<NSDatabase.ITable[]> {
    const client = await this.open();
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
  private async listColumns(tableName: string): Promise<NSDatabase.IColumn[]> {
    const desc = await this.describe(tableName);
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

  private async describe(tableName: string) {
    let desc = this.tableCache.get(tableName);
    if (!desc) {
      const client = await this.open();
      desc = (await client.send(new DescribeTableCommand({ TableName: tableName }))).Table!;
      this.tableCache.set(tableName, desc);
    }
    return desc;
  }

  // Partition and sort key names of the statement's table, so they lead the result columns.
  private async keyColumns(statement: string): Promise<string[]> {
    const table = statement.match(/\bFROM\s+(?:"([^"]+)"|([\w.-]+))/i);
    if (!table) return [];
    try {
      const desc = await this.describe(table[1] || table[2]);
      return ['HASH', 'RANGE'].flatMap((t) => desc.KeySchema?.filter((k) => k.KeyType === t).map((k) => k.AttributeName!) || []);
    } catch {
      return [];
    }
  }

  private result(
    query: string,
    opt: IQueryOptions,
    items: Record<string, any>[],
    messages: NSDatabase.IResult['messages'],
    leadingCols: string[] = [],
  ): NSDatabase.IResult {
    const cols = Array.from(new Set([...leadingCols, ...items.flatMap((r) => Object.keys(r))])).filter((c) =>
      items.some((r) => c in r),
    );
    // Items are sparse: give every row every column, null where the item lacks the attribute.
    const rows = items.map((r) => Object.fromEntries(cols.map((c) => [c, r[c] ?? null])));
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
function flatten(item: Record<string, any>) {
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(item)) {
    if (v instanceof Set) out[k] = JSON.stringify([...v]);
    else if (v !== null && typeof v === 'object' && !(v instanceof Uint8Array)) out[k] = JSON.stringify(v);
    else out[k] = v;
  }
  return out;
}

// Splits on semicolons outside quotes ('string', "identifier").
export function splitStatements(text: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quote: string | null = null;
  for (const ch of text) {
    if (quote) {
      if (ch === quote) quote = null;
    } else if (ch === "'" || ch === '"') {
      quote = ch;
    } else if (ch === ';') {
      if (cur.trim()) out.push(cur.trim());
      cur = '';
      continue;
    }
    cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

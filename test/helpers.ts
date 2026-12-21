import type { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import type { NSDatabase } from '@sqltools/types';
import DynamoDBDriver from '../src/ls/driver';

export function makeDriver(options: Record<string, unknown> = {}) {
  const credentials = {
    id: 'test-conn',
    name: 'test',
    driver: 'DynamoDB',
    region: 'us-east-1',
    authMethod: 'Access key',
    accessKeyId: 'local',
    secretAccessKey: 'local',
    ...options,
  };
  return new DynamoDBDriver(credentials as never, async () => []);
}

/** The text of a result message, which SQLTools allows to be a string or an object. */
export function messageText(message: NSDatabase.IResult['messages'][number]): string {
  return typeof message === 'string' ? message : message.message;
}

/** Resolves one of the client's config providers, such as credentials or region. */
export async function resolveConfig<T = Record<string, unknown>>(client: DynamoDBClient, key: 'credentials' | 'region' | 'endpoint'): Promise<T> {
  return (client.config[key] as unknown as () => Promise<T>)();
}

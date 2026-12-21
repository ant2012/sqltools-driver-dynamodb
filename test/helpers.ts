import DynamoDBDriver from '../src/ls/driver';

export function makeDriver(options: Record<string, any> = {}) {
  const credentials = { id: 'test-conn', name: 'test', driver: 'DynamoDB', region: 'us-east-1', authMethod: 'Access key', accessKeyId: 'local', secretAccessKey: 'local', ...options };
  return new DynamoDBDriver(credentials as any, async () => []);
}

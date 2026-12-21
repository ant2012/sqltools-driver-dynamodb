// Creates a sample "Movies" table with a few items in DynamoDB Local (http://localhost:8000).
import { DynamoDBClient, CreateTableCommand, waitUntilTableExists, ResourceInUseException } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, PutCommand } from '@aws-sdk/lib-dynamodb';

const client = new DynamoDBClient({
  region: 'us-east-1',
  endpoint: 'http://localhost:8000',
  credentials: { accessKeyId: 'local', secretAccessKey: 'local' },
});
const doc = DynamoDBDocumentClient.from(client);

try {
  await client.send(new CreateTableCommand({
    TableName: 'Movies',
    AttributeDefinitions: [{ AttributeName: 'year', AttributeType: 'N' }, { AttributeName: 'title', AttributeType: 'S' }],
    KeySchema: [{ AttributeName: 'year', KeyType: 'HASH' }, { AttributeName: 'title', KeyType: 'RANGE' }],
    BillingMode: 'PAY_PER_REQUEST',
  }));
  await waitUntilTableExists({ client, maxWaitTime: 30 }, { TableName: 'Movies' });
} catch (e) {
  if (!(e instanceof ResourceInUseException)) throw e;
}

const movies = [
  { year: 1999, title: 'The Matrix', rating: 8.7, genres: ['Action', 'Sci-Fi'] },
  { year: 2010, title: 'Inception', rating: 8.8, info: { director: 'Christopher Nolan' } },
  { year: 2014, title: 'Interstellar', rating: 8.7 },
];
for (const m of movies) await doc.send(new PutCommand({ TableName: 'Movies', Item: m }));
console.log(`Movies table ready with ${movies.length} items`);

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { vscode } from './fake-vscode';
import { activate, deactivate } from '../../src/extension';
import plugin from '../../src/ls/plugin';
import DynamoDBDriver from '../../src/ls/driver';
const pkg = require('../../package.json');

const ctx = { asAbsolutePath: (p: string) => `/ext/${p}` } as any;

function fakeSqlTools() {
  const plugins: any[] = [];
  let activated = false;
  vscode.extensions.getExtension = (id) =>
    id === 'mtxr.sqltools' ? { activate: async () => { activated = true; }, exports: { registerPlugin: (p: any) => plugins.push(p) } } : undefined;
  return { plugins, activated: () => activated };
}

describe('extension', () => {
  it('fails clearly when SQLTools is not installed', async () => {
    vscode.extensions.getExtension = () => undefined;
    await assert.rejects(activate(ctx), /SQLTools not installed/);
  });

  it('activates SQLTools and registers a driver plugin', async () => {
    const sqltools = fakeSqlTools();
    const api = await activate(ctx);

    assert.ok(sqltools.activated());
    assert.equal(sqltools.plugins.length, 1);
    assert.equal(sqltools.plugins[0].type, 'driver');
    assert.equal(sqltools.plugins[0].extensionId, `${pkg.publisher}.${pkg.name}`);
    assert.equal(api.driverName, 'DynamoDB Driver');
    assert.deepEqual(api.driverAliases, [{ displayName: 'DynamoDB', value: 'DynamoDB' }]);
  });

  it('saves and edits connections unchanged', async () => {
    fakeSqlTools();
    const api = await activate(ctx);
    const connInfo = { name: 'c', region: 'us-east-1' } as any;
    assert.equal(api.parseBeforeSaveConnection!({ connInfo }), connInfo);
    assert.equal(api.parseBeforeEditConnection!({ connInfo }), connInfo);
  });

  it('points SQLTools at the icons, schemas and language server plugin', async () => {
    const sqltools = fakeSqlTools();
    await activate(ctx);
    const resources = new Map<string, any>();
    const requests: any[] = [];
    await sqltools.plugins[0].register({
      resourcesMap: () => resources,
      client: { sendRequest: async (...args: any[]) => requests.push(args) },
    });

    assert.deepEqual(resources.get('driver/DynamoDB/icons'), {
      active: '/ext/icons/active.png',
      default: '/ext/icons/default.png',
      inactive: '/ext/icons/inactive.png',
    });
    assert.equal(resources.get('driver/DynamoDB/extension-id'), `${pkg.publisher}.${pkg.name}`);
    assert.equal(resources.get('driver/DynamoDB/connection-schema'), '/ext/connection.schema.json');
    assert.equal(resources.get('driver/DynamoDB/ui-schema'), '/ext/ui.schema.json');
    assert.deepEqual(requests, [['ls/RegisterPlugin', { path: '/ext/out/ls/plugin.js' }]]);
  });

  it('deactivates without error', () => {
    deactivate();
  });
});

describe('language server plugin', () => {
  it('registers the driver under its alias', () => {
    const drivers = new Map();
    plugin.register({ getContext: () => ({ drivers }) } as any);
    assert.equal(drivers.get('DynamoDB'), DynamoDBDriver);
  });
});

import { describe, it, beforeEach, vi } from 'vitest';
import assert from 'node:assert/strict';
import * as vscode from './fake-vscode';
import { activate, deactivate } from '../../src/extension';
import plugin from '../../src/ls/plugin';
import DynamoDBDriver from '../../src/ls/driver';
import { ERROR_REPORT_NOTIFICATION, type ErrorReportPayload } from '../../src/error-reports';

// A DSN for the tests; the shipped one may be empty, which turns reporting off.
vi.mock('../../src/error-reports', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  SENTRY_DSN: 'https://k@sentry.test/1',
}));
const SENTRY_URL = 'https://sentry.test/api/1/envelope/?sentry_key=k&sentry_version=7';
import { reportError, setReportSink } from '../../src/ls/report';

const EXTENSION_ID = 'ant2012.sqltools-driver-dynamodb';

function makeContext(mode: number = vscode.ExtensionMode.Production) {
  return {
    asAbsolutePath: (p: string) => `/ext/${p}`,
    extension: { id: EXTENSION_ID, packageJSON: { version: '0.2.0' } },
    extensionMode: mode,
    subscriptions: [] as unknown[],
  } as never;
}

type Handler = (payload: ErrorReportPayload) => void;

function fakeSqlTools() {
  const plugins: { register: (ext: unknown) => Promise<void>; type: string; extensionId: string }[] = [];
  let activated = false;
  vscode.extensions.getExtension = (id) =>
    id === 'mtxr.sqltools'
      ? ({
          packageJSON: { version: '0.28.6' },
          activate: async () => {
            activated = true;
          },
          exports: { registerPlugin: (p: never) => plugins.push(p) },
        } as never)
      : (undefined as never);
  return { plugins, activated: () => activated };
}

function fakeExtension() {
  const resources = new Map<string, unknown>();
  const requests: unknown[][] = [];
  const handlers = new Map<string, Handler>();
  return {
    resources,
    requests,
    handlers,
    ext: {
      resourcesMap: () => resources,
      client: {
        sendRequest: async (...args: unknown[]) => requests.push(args),
        onNotification: (method: string, h: Handler) => handlers.set(method, h),
      },
    },
  };
}

/** Activates and registers, with Sentry pointed at a fake fetch. */
async function setUp(mode?: number) {
  const fetch = vi.fn(async () => undefined);
  vi.spyOn(globalThis, 'fetch').mockImplementation(fetch as never);
  const sqltools = fakeSqlTools();
  await activate(makeContext(mode));
  const ext = fakeExtension();
  await sqltools.plugins[0].register(ext.ext);
  const send = (payload: ErrorReportPayload) => ext.handlers.get(ERROR_REPORT_NOTIFICATION)!(payload);
  return { fetch, send, sqltools, ext };
}

const payload: ErrorReportPayload = { where: 'query', name: 'TypeError', message: 'x is undefined', stack: '    at f (/ext/out/ls/plugin.js:1:2)' };

beforeEach(() => {
  vi.restoreAllMocks();
  vscode.state.errorsEnabled = true;
  vscode.state.settings = {};
});

describe('activation', () => {
  it('fails clearly when SQLTools is not installed', async () => {
    vscode.extensions.getExtension = () => undefined as never;
    await assert.rejects(activate(makeContext()), /SQLTools not installed/);
  });

  it('activates SQLTools and registers a driver plugin', async () => {
    const sqltools = fakeSqlTools();
    const api = await activate(makeContext());

    assert.ok(sqltools.activated());
    assert.equal(sqltools.plugins.length, 1);
    assert.equal(sqltools.plugins[0].type, 'driver');
    assert.equal(sqltools.plugins[0].extensionId, EXTENSION_ID);
    assert.equal(api.driverName, 'DynamoDB Driver');
    assert.deepEqual(api.driverAliases, [{ displayName: 'DynamoDB', value: 'DynamoDB' }]);
  });

  it('saves and edits connections unchanged', async () => {
    fakeSqlTools();
    const api = await activate(makeContext());
    const connInfo = { name: 'c', region: 'us-east-1' } as never;
    assert.equal(api.parseBeforeSaveConnection!({ connInfo }), connInfo);
    assert.equal(api.parseBeforeEditConnection!({ connInfo }), connInfo);
  });

  it('points SQLTools at the icons, schemas and language server plugin', async () => {
    const sqltools = fakeSqlTools();
    await activate(makeContext());
    const { ext, resources, requests } = fakeExtension();
    await sqltools.plugins[0].register(ext);

    assert.deepEqual(resources.get('driver/DynamoDB/icons'), {
      active: '/ext/icons/active.png',
      default: '/ext/icons/default.png',
      inactive: '/ext/icons/inactive.png',
    });
    assert.equal(resources.get('driver/DynamoDB/extension-id'), EXTENSION_ID);
    assert.equal(resources.get('driver/DynamoDB/connection-schema'), '/ext/connection.schema.json');
    assert.equal(resources.get('driver/DynamoDB/ui-schema'), '/ext/ui.schema.json');
    assert.deepEqual(requests, [['ls/RegisterPlugin', { path: '/ext/out/ls/plugin.js' }]]);
  });

  it('deactivates without error', () => {
    deactivate();
  });
});

describe('error reports from the language server', () => {
  it('sends a failure to Sentry with the versions', async () => {
    const { fetch, send } = await setUp();
    send(payload);

    assert.equal(fetch.mock.calls.length, 1);
    const [url, init] = fetch.mock.calls[0] as unknown as [string, { body: string }];
    assert.equal(url, SENTRY_URL);
    const event = JSON.parse(init.body.split('\n')[2]);
    assert.equal(event.release, 'sqltools-driver-dynamodb@0.2.0');
    assert.deepEqual(event.tags, { where: 'query', vscode: '1.150.0', sqltools: '0.28.6' });
    assert.equal(event.exception.values[0].type, 'TypeError');
    assert.equal(event.exception.values[0].value, 'x is undefined');
    assert.deepEqual(event.exception.values[0].stacktrace.frames, [{ function: 'f', filename: 'plugin.js', lineno: 1, colno: 2, in_app: false }]);
  });

  it('sends nothing while VS Code telemetry is off for errors', async () => {
    vscode.state.errorsEnabled = false;
    const { fetch, send } = await setUp();
    send(payload);
    assert.equal(fetch.mock.calls.length, 0);
  });

  it('sends nothing when sqltoolsDynamodb.errorReports is false', async () => {
    vscode.state.settings['sqltoolsDynamodb.errorReports'] = false;
    const { fetch, send } = await setUp();
    send(payload);
    assert.equal(fetch.mock.calls.length, 0);
  });

  it('sends nothing while debugging or testing the extension', async () => {
    for (const mode of [vscode.ExtensionMode.Development, vscode.ExtensionMode.Test]) {
      const { fetch, send } = await setUp(mode);
      send(payload);
      assert.equal(fetch.mock.calls.length, 0);
    }
  });

  it('reports a failed activation, then passes the error on', async () => {
    const fetch = vi.fn(async () => undefined);
    vi.spyOn(globalThis, 'fetch').mockImplementation(fetch as never);
    vscode.extensions.getExtension = () => ({ activate: async () => Promise.reject(new TypeError('boom')) }) as never;
    await assert.rejects(activate(makeContext()), /boom/);
    const event = JSON.parse((fetch.mock.calls[0] as unknown as [string, { body: string }])[1].body.split('\n')[2]);
    assert.equal(event.tags.where, 'activate');
  });

  it('reports a failed registration, then passes the error on', async () => {
    const fetch = vi.fn(async () => undefined);
    vi.spyOn(globalThis, 'fetch').mockImplementation(fetch as never);
    const sqltools = fakeSqlTools();
    await activate(makeContext());
    const { ext } = fakeExtension();
    ext.client.sendRequest = async () => Promise.reject(new Error('language server gone'));
    await assert.rejects(sqltools.plugins[0].register(ext), /language server gone/);
    const event = JSON.parse((fetch.mock.calls[0] as unknown as [string, { body: string }])[1].body.split('\n')[2]);
    assert.equal(event.tags.where, 'register');
  });
});

describe('language server plugin', () => {
  it('registers the driver under its alias and sends failures to the extension', () => {
    const drivers = new Map();
    const sent: unknown[][] = [];
    plugin.register({ getContext: () => ({ drivers }), sendNotification: (...args: unknown[]) => sent.push(args) } as never);
    assert.equal(drivers.get('DynamoDB'), DynamoDBDriver);

    reportError(new TypeError('bug'), 'query', {});
    assert.equal(sent.length, 1);
    assert.equal(sent[0][0], ERROR_REPORT_NOTIFICATION);
    assert.equal((sent[0][1] as ErrorReportPayload).name, 'TypeError');
    setReportSink(undefined);
  });
});

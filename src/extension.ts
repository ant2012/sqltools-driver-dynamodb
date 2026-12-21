import * as os from 'node:os';
import * as vscode from 'vscode';
import { IExtension, IExtensionPlugin, IDriverExtensionApi } from '@sqltools/types';
import { DRIVER_ALIASES } from './constants';
import { ERROR_REPORT_NOTIFICATION, ErrorReporter, SENTRY_DSN, fromPayload, parseDsn, type ErrorReportPayload } from './error-reports';

const SQLTOOLS_EXTENSION_ID = 'mtxr.sqltools';
const driverName = 'DynamoDB Driver';

/**
 * Error reports go to Sentry only from the installed extension (not tests or F5 debugging), only
 * while VS Code's telemetry level allows error reports and `sqltoolsDynamodb.errorReports` is on.
 */
function createReporter(ctx: vscode.ExtensionContext): ErrorReporter {
  // A logger only to read VS Code's telemetry settings, which it keeps up to date.
  const levels = vscode.env.createTelemetryLogger({ sendEventData: () => undefined, sendErrorData: () => undefined });
  ctx.subscriptions.push(levels);
  return new ErrorReporter(
    parseDsn(SENTRY_DSN),
    {
      extensionVersion: String(ctx.extension.packageJSON.version ?? '0.0.0'),
      vscodeVersion: vscode.version,
      sqltoolsVersion: vscode.extensions.getExtension(SQLTOOLS_EXTENSION_ID)?.packageJSON?.version,
      os: `${process.platform} ${os.release()}`,
    },
    () =>
      ctx.extensionMode === vscode.ExtensionMode.Production &&
      levels.isErrorsEnabled &&
      vscode.workspace.getConfiguration('sqltoolsDynamodb').get<boolean>('errorReports', true),
  );
}

export async function activate(ctx: vscode.ExtensionContext): Promise<IDriverExtensionApi> {
  const reporter = createReporter(ctx);
  try {
    return await start(ctx, reporter);
  } catch (e) {
    reporter.report(e, { where: 'activate' });
    throw e;
  }
}

async function start(ctx: vscode.ExtensionContext, reporter: ErrorReporter): Promise<IDriverExtensionApi> {
  const sqltools = vscode.extensions.getExtension<IExtension>(SQLTOOLS_EXTENSION_ID);
  if (!sqltools) throw new Error('SQLTools not installed');
  await sqltools.activate();

  const api = sqltools.exports;
  const extensionId = ctx.extension.id;

  const plugin: IExtensionPlugin = {
    extensionId,
    name: `${driverName} Plugin`,
    type: 'driver',
    async register(extension) {
      try {
        extension.resourcesMap().set(`driver/${DRIVER_ALIASES[0].value}/icons`, {
          active: ctx.asAbsolutePath('icons/active.png'),
          default: ctx.asAbsolutePath('icons/default.png'),
          inactive: ctx.asAbsolutePath('icons/inactive.png'),
        });
        DRIVER_ALIASES.forEach(({ value }) => {
          extension.resourcesMap().set(`driver/${value}/extension-id`, extensionId);
          extension.resourcesMap().set(`driver/${value}/connection-schema`, ctx.asAbsolutePath('connection.schema.json'));
          extension.resourcesMap().set(`driver/${value}/ui-schema`, ctx.asAbsolutePath('ui.schema.json'));
        });
        // The driver runs in the SQLTools language server and sends its failures here (src/ls/report.ts).
        extension.client.onNotification(ERROR_REPORT_NOTIFICATION, (payload: ErrorReportPayload) =>
          reporter.report(fromPayload(payload), { where: payload.where }),
        );
        await extension.client.sendRequest('ls/RegisterPlugin', { path: ctx.asAbsolutePath('out/ls/plugin.js') });
      } catch (e) {
        reporter.report(e, { where: 'register' });
        throw e;
      }
    },
  };
  api.registerPlugin(plugin);

  return {
    driverName,
    parseBeforeSaveConnection: ({ connInfo }) => connInfo,
    parseBeforeEditConnection: ({ connInfo }) => connInfo,
    driverAliases: DRIVER_ALIASES,
  };
}

export function deactivate() {}

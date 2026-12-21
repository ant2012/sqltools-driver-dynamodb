import * as vscode from 'vscode';
import { IExtension, IExtensionPlugin, IDriverExtensionApi } from '@sqltools/types';
import { DRIVER_ALIASES } from './constants';
const { publisher, name } = require('../package.json');

const driverName = 'DynamoDB Driver';

export async function activate(ctx: vscode.ExtensionContext): Promise<IDriverExtensionApi> {
  const sqltools = vscode.extensions.getExtension<IExtension>('mtxr.sqltools');
  if (!sqltools) throw new Error('SQLTools not installed');
  await sqltools.activate();

  const api = sqltools.exports;
  const extensionId = `${publisher}.${name}`;

  const plugin: IExtensionPlugin = {
    extensionId,
    name: `${driverName} Plugin`,
    type: 'driver',
    async register(extension) {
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
      await extension.client.sendRequest('ls/RegisterPlugin', { path: ctx.asAbsolutePath('out/ls/plugin.js') });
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

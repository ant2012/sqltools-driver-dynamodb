// Stands in for the 'vscode' module, which only exists inside VS Code.
import Module from 'node:module';

export const vscode = { extensions: { getExtension: (_id: string): any => undefined } };

const load = (Module as any)._load;
(Module as any)._load = function (request: string, ...rest: any[]) {
  return request === 'vscode' ? vscode : load.call(this, request, ...rest);
};

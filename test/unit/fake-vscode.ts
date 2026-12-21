// Stands in for the 'vscode' module, which only exists inside VS Code (aliased in vitest.config.mts).
// Tests change these fields to set up each case.

export const ExtensionMode = { Production: 1, Development: 2, Test: 3 } as const;

export const version = '1.150.0';

export const state = {
  errorsEnabled: true,
  settings: {} as Record<string, unknown>,
};

// Returns loosely typed fakes: each test supplies only the fields the code under test reads.
export const extensions: { getExtension: (id: string) => never } = {
  getExtension: () => undefined as never,
};

export const env = {
  createTelemetryLogger: () => ({
    get isErrorsEnabled() {
      return state.errorsEnabled;
    },
    dispose() {},
  }),
};

export const workspace = {
  getConfiguration: (section: string) => ({
    get: <T>(key: string, fallback: T): T => (`${section}.${key}` in state.settings ? (state.settings[`${section}.${key}`] as T) : fallback),
  }),
};

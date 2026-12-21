import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    // 'vscode' only exists inside VS Code; unit tests get a stand-in.
    alias: { vscode: fileURLToPath(new URL('./test/unit/fake-vscode.ts', import.meta.url)) },
  },
  test: {
    include: ['test/**/*.test.ts'],
    coverage: { include: ['src/**'], reporter: ['text'] },
  },
});

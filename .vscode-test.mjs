// Configuration for `npm run test:vscode` (@vscode/test-cli).
// Downloads a copy of VS Code, launches it with this extension loaded and
// runs the integration tests inside it. Your own VS Code and settings are not used.
import { defineConfig } from '@vscode/test-cli';

export default defineConfig({
  files: 'out/test/integration/**/*.test.js',
  version: 'stable',
  launchArgs: ['--disable-extensions'],
  mocha: {
    ui: 'tdd',
    timeout: 30000,
  },
});

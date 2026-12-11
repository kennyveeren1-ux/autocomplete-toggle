import * as vscode from 'vscode';
import { AutocompleteToggleController } from './controller';
import { ToggleEngine } from './core/engine';
import { MementoStateStore, SNAPSHOT_STATE_KEY, VsCodeSettingsBackend } from './vscodeAdapters';

/** Exposed for integration tests. */
export interface AutocompleteToggleApi {
  readonly engine: ToggleEngine;
}

export async function activate(context: vscode.ExtensionContext): Promise<AutocompleteToggleApi> {
  // The snapshot describes the user's settings.json. Settings Sync copies that file
  // between machines, so the snapshot syncs with it; otherwise another machine could
  // receive the OFF values with no record of what to restore.
  context.globalState.setKeysForSync([SNAPSHOT_STATE_KEY]);

  const engine = new ToggleEngine(new VsCodeSettingsBackend(), new MementoStateStore(context.globalState), () => {
    const config = vscode.workspace.getConfiguration('autocompleteToggle');
    return {
      includeParameterHints: config.get<boolean>('includeParameterHints', false),
      includeCopilot: config.get<boolean>('includeCopilot', true),
    };
  });

  const controller = new AutocompleteToggleController(engine);
  context.subscriptions.push(controller);
  await controller.initialize();

  return { engine };
}

/**
 * Nothing to do on deactivation. The OFF state lives in the user's settings and
 * globalState on purpose, so it survives reloads, restarts and other windows.
 * Settings are not restored here: deactivate runs every time a window closes,
 * and VS Code does not wait for async settings writes at shutdown.
 * Use "Toggle Autocomplete" to restore your settings before you uninstall.
 */
export function deactivate(): void {
  // Disposables registered in context.subscriptions are cleaned up by VS Code.
}

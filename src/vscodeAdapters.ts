import * as vscode from 'vscode';
import { ALL_MANAGED_KEYS, cloneJson } from './core/settings';
import { ScopedValues, SettingsBackend, Snapshot, StateStore } from './core/types';

/** globalState key holding the snapshot of the user's original settings. */
export const SNAPSHOT_STATE_KEY = 'autocompleteToggle.snapshot.v1';

/** Implements SettingsBackend with VS Code's public configuration API. */
export class VsCodeSettingsBackend implements SettingsBackend {
  async getLanguageIds(): Promise<readonly string[]> {
    const ids = new Set<string>(await vscode.languages.getLanguages());
    // Also include any language that has an override but is not currently registered
    // (e.g. a `[lang]` block left over from an uninstalled extension).
    const root = vscode.workspace.getConfiguration();
    for (const key of ALL_MANAGED_KEYS) {
      for (const id of root.inspect(key)?.languageIds ?? []) {
        ids.add(id);
      }
    }
    return [...ids].sort();
  }

  inspect(key: string, languageId?: string): ScopedValues {
    const folders = vscode.workspace.workspaceFolders ?? [];

    if (languageId === undefined) {
      const info = vscode.workspace.getConfiguration().inspect(key);
      return {
        defaultValue: info?.defaultValue,
        globalValue: info?.globalValue,
        workspaceValue: info?.workspaceValue,
        workspaceFolderValues: folders.map((folder) => ({
          folder: folder.name,
          value: vscode.workspace.getConfiguration(undefined, folder.uri).inspect(key)?.workspaceFolderValue,
        })),
      };
    }

    const info = vscode.workspace.getConfiguration(undefined, { languageId }).inspect(key);
    return {
      defaultValue: info?.defaultLanguageValue,
      globalValue: info?.globalLanguageValue,
      workspaceValue: info?.workspaceLanguageValue,
      workspaceFolderValues: folders.map((folder) => ({
        folder: folder.name,
        value: vscode.workspace.getConfiguration(undefined, { uri: folder.uri, languageId }).inspect(key)
          ?.workspaceFolderLanguageValue,
      })),
    };
  }

  async updateUserSetting(key: string, value: unknown, languageId?: string): Promise<void> {
    if (languageId === undefined) {
      await vscode.workspace.getConfiguration().update(key, value, vscode.ConfigurationTarget.Global);
    } else {
      // overrideInLanguage = true writes into the `[languageId]` block of the user settings.
      await vscode.workspace
        .getConfiguration(undefined, { languageId })
        .update(key, value, vscode.ConfigurationTarget.Global, true);
    }
  }
}

/** Stores the snapshot in the extension's globalState (shared by all windows of this VS Code profile). */
export class MementoStateStore implements StateStore {
  constructor(private readonly memento: vscode.Memento) {}

  load(): Snapshot | undefined {
    const value = this.memento.get<unknown>(SNAPSHOT_STATE_KEY);
    return isSnapshot(value) ? value : undefined;
  }

  async save(snapshot: Snapshot | undefined): Promise<void> {
    await this.memento.update(SNAPSHOT_STATE_KEY, snapshot === undefined ? undefined : cloneJson(snapshot));
  }
}

function isSnapshot(value: unknown): value is Snapshot {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const candidate = value as Partial<Snapshot>;
  return (
    candidate.version === 1 &&
    Array.isArray(candidate.entries) &&
    candidate.entries.every(
      (e) => typeof e === 'object' && e !== null && typeof e.key === 'string' && typeof e.hadUserValue === 'boolean',
    )
  );
}

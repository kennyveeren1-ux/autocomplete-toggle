import { cloneJson } from '../../core/settings';
import { ScopedValues, SettingsBackend, Snapshot, StateStore } from '../../core/types';

type Level = 'default' | 'global' | 'workspace';

/**
 * In-memory stand-in for VS Code's configuration system.
 * Values are keyed by level, then by `key` or `[lang]key`.
 */
export class FakeSettings implements SettingsBackend {
  readonly values: Record<Level, Map<string, unknown>> = {
    default: new Map(),
    global: new Map(),
    workspace: new Map(),
  };
  readonly folders = new Map<string, Map<string, unknown>>();
  languageIds: string[] = ['javascript', 'markdown', 'python', 'yaml'];
  writes: Array<{ key: string; languageId?: string; value: unknown }> = [];
  /** When set, updateUserSetting throws for this `key` / `[lang]key`. */
  failOn?: string;

  constructor() {
    // VS Code's built-in defaults for the managed settings.
    this.set('default', 'editor.quickSuggestions', { other: 'on', comments: 'off', strings: 'off' });
    this.set('default', 'editor.suggestOnTriggerCharacters', true);
    this.set('default', 'editor.wordBasedSuggestions', 'matchingDocuments');
    this.set('default', 'editor.inlineSuggest.enabled', true);
    this.set('default', 'editor.acceptSuggestionOnCommitCharacter', true);
    this.set('default', 'editor.tabCompletion', 'off');
    this.set('default', 'editor.parameterHints.enabled', true);
  }

  set(level: Level, key: string, value: unknown, languageId?: string): void {
    const id = FakeSettings.id(key, languageId);
    if (value === undefined) {
      this.values[level].delete(id);
    } else {
      this.values[level].set(id, cloneJson(value));
    }
  }

  get(level: Level, key: string, languageId?: string): unknown {
    return this.values[level].get(FakeSettings.id(key, languageId));
  }

  setFolder(folder: string, key: string, value: unknown, languageId?: string): void {
    if (!this.folders.has(folder)) {
      this.folders.set(folder, new Map());
    }
    this.folders.get(folder)!.set(FakeSettings.id(key, languageId), cloneJson(value));
  }

  async getLanguageIds(): Promise<readonly string[]> {
    return this.languageIds;
  }

  inspect(key: string, languageId?: string): ScopedValues {
    const id = FakeSettings.id(key, languageId);
    return {
      defaultValue: cloneJson(this.values.default.get(id)),
      globalValue: cloneJson(this.values.global.get(id)),
      workspaceValue: cloneJson(this.values.workspace.get(id)),
      workspaceFolderValues: [...this.folders.entries()].map(([folder, map]) => ({
        folder,
        value: cloneJson(map.get(id)),
      })),
    };
  }

  async updateUserSetting(key: string, value: unknown, languageId?: string): Promise<void> {
    if (this.failOn === FakeSettings.id(key, languageId)) {
      throw new Error(`simulated write failure for ${this.failOn}`);
    }
    this.writes.push({ key, ...(languageId ? { languageId } : {}), value });
    this.set('global', key, value, languageId);
  }

  /** Copy of all user-level values, for before/after comparisons. */
  userSettings(): Record<string, unknown> {
    return Object.fromEntries([...this.values.global.entries()].map(([k, v]) => [k, cloneJson(v)]));
  }

  static id(key: string, languageId?: string): string {
    return languageId ? `[${languageId}]${key}` : key;
  }
}

/** In-memory globalState; JSON round-trips like the real Memento does. */
export class FakeStore implements StateStore {
  private raw: string | undefined;

  load(): Snapshot | undefined {
    return this.raw === undefined ? undefined : (JSON.parse(this.raw) as Snapshot);
  }

  async save(snapshot: Snapshot | undefined): Promise<void> {
    this.raw = snapshot === undefined ? undefined : JSON.stringify(snapshot);
  }
}

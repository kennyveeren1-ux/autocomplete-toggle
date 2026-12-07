/**
 * Core types shared by the toggle engine and its adapters.
 *
 * Nothing in `src/core` imports the `vscode` module. That keeps the toggle
 * logic unit-testable in plain Node.js; the VS Code-specific implementation
 * of these interfaces lives in `src/vscodeAdapters.ts`.
 */

/** Values of one setting at each configuration level VS Code exposes via `inspect()`. */
export interface ScopedValues {
  /** VS Code's built-in default (or an extension-contributed default). */
  readonly defaultValue?: unknown;
  /** Value in the user's settings.json (`ConfigurationTarget.Global`). */
  readonly globalValue?: unknown;
  /** Value in the workspace settings (.vscode/settings.json or .code-workspace). */
  readonly workspaceValue?: unknown;
  /** Values in each workspace folder's settings (multi-root workspaces). */
  readonly workspaceFolderValues: ReadonlyArray<{ readonly folder: string; readonly value: unknown }>;
}

/** Abstraction over VS Code's configuration API. */
export interface SettingsBackend {
  /** Language ids that may carry language-specific (`[languageId]`) values. */
  getLanguageIds(): Promise<readonly string[]>;
  /**
   * Inspect a setting. Without `languageId` the non-language values are returned;
   * with `languageId` the language-specific values (`[languageId]` blocks) are returned.
   */
  inspect(key: string, languageId?: string): ScopedValues;
  /**
   * Write a value to the user's settings (never to workspace settings).
   * `undefined` removes the key so VS Code falls back to its default.
   */
  updateUserSetting(key: string, value: unknown, languageId?: string): Promise<void>;
}

/** One user-level setting the extension changed, and what it was before. */
export interface SnapshotEntry {
  readonly key: string;
  /** Set when the change was made inside a `[languageId]` block. */
  readonly languageId?: string;
  /** False when the setting was not present in user settings (VS Code default was in use). */
  readonly hadUserValue: boolean;
  /** The user's original value. Only meaningful when `hadUserValue` is true. */
  readonly originalValue?: unknown;
  /** The value the extension wrote. Used to detect manual changes while OFF. */
  readonly appliedValue: unknown;
}

export interface Snapshot {
  readonly version: 1;
  readonly createdAt: string;
  readonly entries: readonly SnapshotEntry[];
}

/** Persists the snapshot across restarts and windows. */
export interface StateStore {
  load(): Snapshot | undefined;
  save(snapshot: Snapshot | undefined): Promise<void>;
}

/**
 * A workspace-level value that still turns a suggestion feature on. Workspace
 * settings take precedence over user settings, and the extension does not
 * edit workspace files, so these are reported rather than changed.
 */
export interface Conflict {
  readonly key: string;
  readonly languageId?: string;
  readonly scope: 'workspace' | 'workspaceFolder';
  readonly folder?: string;
  readonly value: unknown;
}

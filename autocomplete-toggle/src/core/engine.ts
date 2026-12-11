import {
  cloneJson,
  deepEqual,
  getManagedSettings,
  ManagedSetting,
  ManagedSettingsOptions,
  offValueFor,
  STATE_SETTING,
  TURN_ON_SETTINGS,
} from './settings';
import { Conflict, SettingsBackend, Snapshot, SnapshotEntry, StateStore, ToggleMode } from './types';

export type AutocompleteState = 'on' | 'off';

export type DisableResult =
  | { readonly kind: 'disabled'; readonly changed: readonly SnapshotEntry[]; readonly conflicts: readonly Conflict[] }
  | { readonly kind: 'alreadyDisabled'; readonly conflicts: readonly Conflict[] };

export type TurnOnResult =
  | { readonly kind: 'turnedOn'; readonly changed: readonly SnapshotEntry[]; readonly conflicts: readonly Conflict[] }
  | { readonly kind: 'alreadyOn' };

export interface RestoreResult {
  readonly kind: 'restored';
  /** What the extension had done before; after restoring, the state is the opposite. */
  readonly undid: ToggleMode;
  /** Entries whose original value was put back. */
  readonly restored: readonly SnapshotEntry[];
  /** Entries the user changed by hand in the meantime; their change was kept. */
  readonly keptUserChanges: readonly SnapshotEntry[];
  /** Entries that could not be written; they stay in the snapshot so a retry can finish the job. */
  readonly failed: readonly { readonly entry: SnapshotEntry; readonly error: unknown }[];
}

export type ToggleResult = DisableResult | TurnOnResult | RestoreResult;

/** Thrown when changing settings fails; any partial changes have been rolled back. */
export class DisableFailedError extends Error {
  constructor(
    readonly cause: unknown,
    readonly rollbackFailures: readonly SnapshotEntry[],
  ) {
    super(`Could not update user settings: ${describeError(cause)}`);
    this.name = 'DisableFailedError';
  }
}

export function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function describeEntry(entry: Pick<SnapshotEntry, 'key' | 'languageId'>): string {
  return entry.languageId ? `[${entry.languageId}] ${entry.key}` : entry.key;
}

/** State the user sees after a toggle result. */
export function stateAfter(result: ToggleResult): AutocompleteState {
  switch (result.kind) {
    case 'disabled':
    case 'alreadyDisabled':
      return 'off';
    case 'turnedOn':
    case 'alreadyOn':
      return 'on';
    case 'restored':
      return result.undid === 'off' ? 'on' : 'off';
  }
}

/**
 * The toggle state machine.
 *
 * The state the user sees is:
 *  - with a stored snapshot: what the extension applied (OFF, or ON);
 *  - without one: what the user's own settings do, judged by `editor.quickSuggestions`
 *    (suggestions while typing) for the current file's language.
 *
 * Toggling therefore always flips the visible state:
 *  - own settings ON  → turn OFF (save snapshot, write OFF values)
 *  - own settings OFF → turn ON  (save snapshot, write ON values), e.g. a fresh install
 *    where autocomplete was already off
 *  - snapshot present → restore the user's own settings exactly
 *
 * Every change records each user-level value it is about to change and saves that
 * snapshot BEFORE writing anything. Restoring puts back an entry only if the setting
 * still holds the value this extension wrote, so:
 *  - Manual edits made in the meantime are never overwritten.
 *  - An interrupted run (crash, reload) is safe: entries that were never written, or were
 *    already restored, no longer match `appliedValue`, so they are left untouched.
 */
export class ToggleEngine {
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly backend: SettingsBackend,
    private readonly store: StateStore,
    private readonly getOptions: () => ManagedSettingsOptions,
  ) {}

  /** The ON/OFF state shown to the user, for a file of `languageId` (or in general). */
  getState(languageId?: string): AutocompleteState {
    const snapshot = this.store.load();
    if (snapshot) {
      return snapshot.mode === 'on' ? 'on' : 'off';
    }
    return this.ownSettingsAreOff(languageId) ? 'off' : 'on';
  }

  /** True when autocomplete is OFF. */
  isDisabled(languageId?: string): boolean {
    return this.getState(languageId) === 'off';
  }

  getSnapshot(): Snapshot | undefined {
    return this.store.load();
  }

  /** Flip the state. `languageId` is the current file's language. */
  toggle(languageId?: string): Promise<ToggleResult> {
    return this.serialize(async () => {
      if (this.store.load()) {
        return this.restoreNow();
      }
      return this.ownSettingsAreOff(languageId) ? this.turnOnNow(languageId) : this.disableNow(languageId);
    });
  }

  /** Make sure autocomplete is OFF. */
  disable(languageId?: string): Promise<DisableResult | RestoreResult> {
    return this.serialize(async () => {
      const snapshot = this.store.load();
      if (snapshot) {
        return snapshot.mode === 'on' ? this.restoreNow() : { kind: 'alreadyDisabled', conflicts: await this.findConflicts('off') };
      }
      return this.ownSettingsAreOff(languageId)
        ? { kind: 'alreadyDisabled', conflicts: await this.findConflicts('off') }
        : this.disableNow(languageId);
    });
  }

  /** Make sure autocomplete is ON. */
  enable(languageId?: string): Promise<TurnOnResult | RestoreResult> {
    return this.serialize(async () => {
      const snapshot = this.store.load();
      if (snapshot) {
        return snapshot.mode === 'on' ? { kind: 'alreadyOn' } : this.restoreNow();
      }
      return this.ownSettingsAreOff(languageId) ? this.turnOnNow(languageId) : { kind: 'alreadyOn' };
    });
  }

  /**
   * Called when the extension activates (startup, reload, new window).
   * A stored snapshot is kept as-is, so the state survives restarts and other windows.
   * With `disableOnStartup`, autocomplete is turned off if it is currently on.
   */
  async onActivate(options: { readonly disableOnStartup: boolean }): Promise<DisableResult | RestoreResult | undefined> {
    if (options.disableOnStartup && this.getState() === 'on') {
      return this.disable();
    }
    return undefined;
  }

  /**
   * Workspace-level values that work against `mode` in the current workspace: values that keep
   * suggestions on while the extension has them OFF, or off while it has them ON. Workspace
   * settings outrank user settings, and the extension never edits workspace files.
   */
  async findConflicts(mode: ToggleMode = this.getState()): Promise<Conflict[]> {
    const settings = mode === 'off' ? getManagedSettings(this.getOptions()) : TURN_ON_SETTINGS;
    const conflicts = (setting: ManagedSetting, value: unknown) =>
      mode === 'off' ? !setting.isOff(value) : setting.isOff(value);
    const languageIds = await this.backend.getLanguageIds();
    const out: Conflict[] = [];

    for (const setting of settings) {
      collectConflicts(out, setting, this.backend.inspect(setting.key), undefined, conflicts);
      for (const languageId of languageIds) {
        collectConflicts(out, setting, this.backend.inspect(setting.key, languageId), languageId, conflicts);
      }
    }
    return out;
  }

  /**
   * Which user-level values must change to turn autocomplete off. Nothing is written.
   * `currentLanguageId` (the open file's language) is always checked, even if VS Code
   * does not list it among its registered languages.
   */
  planDisable(currentLanguageId?: string): Promise<SnapshotEntry[]> {
    return this.plan(
      getManagedSettings(this.getOptions()),
      (s, v) => !s.isOff(v),
      (s, v) => offValueFor(s, v),
      currentLanguageId,
    );
  }

  /** Which user-level values must change to turn autocomplete on. Nothing is written. */
  planTurnOn(currentLanguageId?: string): Promise<SnapshotEntry[]> {
    return this.plan(TURN_ON_SETTINGS, (s, v) => s.isOff(v), (s) => s.onValue, currentLanguageId);
  }

  // ---------------------------------------------------------------------------

  /** True when the user's own settings have suggestions-while-typing off for this language. */
  private ownSettingsAreOff(languageId?: string): boolean {
    const base = this.backend.inspect(STATE_SETTING.key);
    let value = firstDefined(base.workspaceValue, base.globalValue, base.defaultValue);
    if (languageId !== undefined) {
      // Any language-specific value outranks the plain setting.
      const lang = this.backend.inspect(STATE_SETTING.key, languageId);
      const langValue = firstDefined(lang.workspaceValue, lang.globalValue, lang.defaultValue);
      if (langValue !== undefined) {
        value = langValue;
      }
    }
    return STATE_SETTING.isOff(value);
  }

  private async plan(
    settings: readonly ManagedSetting[],
    needsChange: (setting: ManagedSetting, value: unknown) => boolean,
    newValue: (setting: ManagedSetting, current: unknown) => unknown,
    currentLanguageId: string | undefined,
  ): Promise<SnapshotEntry[]> {
    const languageIds = new Set(await this.backend.getLanguageIds());
    if (currentLanguageId !== undefined) {
      languageIds.add(currentLanguageId);
    }
    const entries: SnapshotEntry[] = [];

    for (const setting of settings) {
      // 1. The plain (non-language) user setting.
      const base = this.backend.inspect(setting.key);
      if (base.defaultValue === undefined) {
        // Not a registered setting in this VS Code (e.g. Copilot not installed).
        // VS Code refuses to write unregistered settings, so skip it.
        continue;
      }
      const effectiveUserValue = base.globalValue !== undefined ? base.globalValue : base.defaultValue;
      if (needsChange(setting, effectiveUserValue)) {
        entries.push(makeEntry(setting.key, undefined, base.globalValue, newValue(setting, effectiveUserValue)));
      }

      // 2. Language-specific values. VS Code ranks a language-specific DEFAULT (often
      //    contributed by a language extension) above the plain user setting, so those
      //    languages need their own `[languageId]` user override.
      for (const languageId of languageIds) {
        const lang = this.backend.inspect(setting.key, languageId);
        if (lang.globalValue !== undefined) {
          if (needsChange(setting, lang.globalValue)) {
            entries.push(makeEntry(setting.key, languageId, lang.globalValue, newValue(setting, lang.globalValue)));
          }
        } else if (lang.defaultValue !== undefined && needsChange(setting, lang.defaultValue)) {
          entries.push(makeEntry(setting.key, languageId, undefined, newValue(setting, lang.defaultValue)));
        }
      }
    }
    return entries;
  }

  private async disableNow(languageId?: string): Promise<DisableResult> {
    const entries = await this.planDisable(languageId);
    // Another window sharing this state may have acted while we were planning.
    // Never overwrite its snapshot: it holds the true original values.
    if (this.store.load()) {
      return { kind: 'alreadyDisabled', conflicts: await this.findConflicts('off') };
    }
    await this.apply('off', entries);
    return { kind: 'disabled', changed: entries, conflicts: await this.findConflicts('off') };
  }

  private async turnOnNow(languageId?: string): Promise<TurnOnResult> {
    const entries = await this.planTurnOn(languageId);
    if (this.store.load()) {
      return { kind: 'alreadyOn' };
    }
    await this.apply('on', entries);
    return { kind: 'turnedOn', changed: entries, conflicts: await this.findConflicts('on') };
  }

  /** Save the snapshot first (so originals survive a crash), then write; roll back on failure. */
  private async apply(mode: ToggleMode, entries: readonly SnapshotEntry[]): Promise<void> {
    // An empty snapshot is still saved: it records the state when there was nothing to change.
    await this.store.save({ version: 1, mode, createdAt: new Date().toISOString(), entries: [...entries] });

    const written: SnapshotEntry[] = [];
    try {
      for (const entry of entries) {
        await this.backend.updateUserSetting(entry.key, cloneJson(entry.appliedValue), entry.languageId);
        written.push(entry);
      }
    } catch (error) {
      const rollbackFailures = await this.rollback(written);
      await this.store.save(rollbackFailures.length > 0 ? { ...this.store.load()!, entries: rollbackFailures } : undefined);
      throw new DisableFailedError(error, rollbackFailures);
    }
  }

  private async restoreNow(): Promise<RestoreResult> {
    const snapshot = this.store.load()!;
    const restored: SnapshotEntry[] = [];
    const keptUserChanges: SnapshotEntry[] = [];
    const failed: { entry: SnapshotEntry; error: unknown }[] = [];

    for (const entry of snapshot.entries) {
      const current = this.backend.inspect(entry.key, entry.languageId).globalValue;
      if (!deepEqual(current, entry.appliedValue)) {
        // The user (or another tool) changed this setting in the meantime.
        keptUserChanges.push(entry);
        continue;
      }
      try {
        await this.backend.updateUserSetting(entry.key, originalOf(entry), entry.languageId);
        restored.push(entry);
      } catch (error) {
        failed.push({ entry, error });
      }
    }

    await this.store.save(failed.length > 0 ? { ...snapshot, entries: failed.map((f) => f.entry) } : undefined);
    return { kind: 'restored', undid: snapshot.mode ?? 'off', restored, keptUserChanges, failed };
  }

  private async rollback(written: readonly SnapshotEntry[]): Promise<SnapshotEntry[]> {
    const failures: SnapshotEntry[] = [];
    for (const entry of [...written].reverse()) {
      try {
        await this.backend.updateUserSetting(entry.key, originalOf(entry), entry.languageId);
      } catch {
        failures.push(entry);
      }
    }
    return failures;
  }

  /** Run operations one at a time so rapid key presses cannot interleave writes. */
  private serialize<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.queue.then(operation, operation);
    this.queue = result.catch(() => undefined);
    return result;
  }
}

function firstDefined(...values: unknown[]): unknown {
  return values.find((v) => v !== undefined);
}

function makeEntry(key: string, languageId: string | undefined, userValue: unknown, appliedValue: unknown): SnapshotEntry {
  const hadUserValue = userValue !== undefined;
  return {
    key,
    ...(languageId !== undefined ? { languageId } : {}),
    hadUserValue,
    ...(hadUserValue ? { originalValue: cloneJson(userValue) } : {}),
    appliedValue: cloneJson(appliedValue),
  };
}

/** The value to write back: the original, or `undefined` to remove the key again. */
function originalOf(entry: SnapshotEntry): unknown {
  return entry.hadUserValue ? cloneJson(entry.originalValue) : undefined;
}

function collectConflicts(
  out: Conflict[],
  setting: ManagedSetting,
  values: ReturnType<SettingsBackend['inspect']>,
  languageId: string | undefined,
  isConflict: (setting: ManagedSetting, value: unknown) => boolean,
): void {
  const lang = languageId !== undefined ? { languageId } : {};
  if (values.workspaceValue !== undefined && isConflict(setting, values.workspaceValue)) {
    out.push({ key: setting.key, ...lang, scope: 'workspace', value: values.workspaceValue });
  }
  for (const { folder, value } of values.workspaceFolderValues) {
    if (value !== undefined && isConflict(setting, value)) {
      out.push({ key: setting.key, ...lang, scope: 'workspaceFolder', folder, value });
    }
  }
}

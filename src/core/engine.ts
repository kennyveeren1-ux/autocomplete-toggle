import { cloneJson, deepEqual, getManagedSettings, ManagedSetting, ManagedSettingsOptions, offValueFor } from './settings';
import { Conflict, SettingsBackend, Snapshot, SnapshotEntry, StateStore } from './types';

export type DisableResult =
  | { readonly kind: 'disabled'; readonly changed: readonly SnapshotEntry[]; readonly conflicts: readonly Conflict[] }
  | { readonly kind: 'alreadyDisabled'; readonly conflicts: readonly Conflict[] };

export type EnableResult =
  | { readonly kind: 'notDisabled' }
  | {
      readonly kind: 'enabled';
      /** Entries whose original value was put back. */
      readonly restored: readonly SnapshotEntry[];
      /** Entries the user changed by hand while OFF; their change was kept. */
      readonly keptUserChanges: readonly SnapshotEntry[];
      /** Entries that could not be written; they stay in the snapshot so a retry can finish the job. */
      readonly failed: readonly { readonly entry: SnapshotEntry; readonly error: unknown }[];
    };

/** Thrown when turning autocomplete off fails; any partial changes have been rolled back. */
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

/**
 * The toggle state machine.
 *
 * State lives entirely in the stored snapshot: a snapshot exists ⇔ autocomplete is OFF.
 * Turning OFF records each user-level value it is about to change and saves that
 * snapshot BEFORE writing anything. Turning ON restores an entry only if the setting
 * still holds the value this extension wrote. Two consequences:
 *  - Manual edits made while OFF are never overwritten.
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

  isDisabled(): boolean {
    return this.store.load() !== undefined;
  }

  getSnapshot(): Snapshot | undefined {
    return this.store.load();
  }

  toggle(): Promise<DisableResult | EnableResult> {
    return this.serialize(async () => (this.isDisabled() ? this.enableNow() : this.disableNow()));
  }

  /**
   * Called when the extension activates (startup, reload, new window).
   * A stored snapshot is kept as-is, so an OFF state survives restarts and other windows.
   * With `disableOnStartup`, autocomplete is turned off if it is currently on.
   */
  async onActivate(options: { readonly disableOnStartup: boolean }): Promise<DisableResult | undefined> {
    if (options.disableOnStartup && !this.isDisabled()) {
      return this.disable();
    }
    return undefined;
  }

  disable(): Promise<DisableResult> {
    return this.serialize(() => this.disableNow());
  }

  enable(): Promise<EnableResult> {
    return this.serialize(() => this.enableNow());
  }

  /** Workspace-level values that keep suggestions on in the current workspace. */
  async findConflicts(): Promise<Conflict[]> {
    const settings = getManagedSettings(this.getOptions());
    const languageIds = await this.backend.getLanguageIds();
    const conflicts: Conflict[] = [];

    for (const setting of settings) {
      collectConflicts(conflicts, setting, this.backend.inspect(setting.key), undefined);
      for (const languageId of languageIds) {
        collectConflicts(conflicts, setting, this.backend.inspect(setting.key, languageId), languageId);
      }
    }
    return conflicts;
  }

  /** Work out which user-level values must change to turn autocomplete off. Nothing is written. */
  async planDisable(): Promise<SnapshotEntry[]> {
    const settings = getManagedSettings(this.getOptions());
    const languageIds = await this.backend.getLanguageIds();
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
      if (!setting.isOff(effectiveUserValue)) {
        entries.push(makeEntry(setting, undefined, base.globalValue, effectiveUserValue));
      }

      // 2. Language-specific values. VS Code ranks a language-specific DEFAULT (often
      //    contributed by a language extension) above the plain user setting, so those
      //    languages need their own `[languageId]` user override.
      for (const languageId of languageIds) {
        const lang = this.backend.inspect(setting.key, languageId);
        if (lang.globalValue !== undefined) {
          if (!setting.isOff(lang.globalValue)) {
            entries.push(makeEntry(setting, languageId, lang.globalValue, lang.globalValue));
          }
        } else if (lang.defaultValue !== undefined && !setting.isOff(lang.defaultValue)) {
          entries.push(makeEntry(setting, languageId, undefined, lang.defaultValue));
        }
      }
    }
    return entries;
  }

  private async disableNow(): Promise<DisableResult> {
    if (this.isDisabled()) {
      return { kind: 'alreadyDisabled', conflicts: await this.findConflicts() };
    }

    const entries = await this.planDisable();
    // Another window sharing this state (e.g. several windows restored at startup with
    // disableOnStartup) may have turned autocomplete off while we were planning.
    // Never overwrite its snapshot: it holds the true original values.
    if (this.isDisabled()) {
      return { kind: 'alreadyDisabled', conflicts: await this.findConflicts() };
    }
    // Save the snapshot first so the original values survive a crash mid-write.
    // An empty snapshot is still saved: it records the OFF state when there was nothing to change.
    await this.store.save({ version: 1, createdAt: new Date().toISOString(), entries });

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

    return { kind: 'disabled', changed: entries, conflicts: await this.findConflicts() };
  }

  private async enableNow(): Promise<EnableResult> {
    const snapshot = this.store.load();
    if (!snapshot) {
      return { kind: 'notDisabled' };
    }

    const restored: SnapshotEntry[] = [];
    const keptUserChanges: SnapshotEntry[] = [];
    const failed: { entry: SnapshotEntry; error: unknown }[] = [];

    for (const entry of snapshot.entries) {
      const current = this.backend.inspect(entry.key, entry.languageId).globalValue;
      if (!deepEqual(current, entry.appliedValue)) {
        // The user (or another tool) changed this setting while autocomplete was OFF.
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
    return { kind: 'enabled', restored, keptUserChanges, failed };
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

function makeEntry(
  setting: ManagedSetting,
  languageId: string | undefined,
  userValue: unknown,
  effectiveValue: unknown,
): SnapshotEntry {
  const hadUserValue = userValue !== undefined;
  return {
    key: setting.key,
    ...(languageId !== undefined ? { languageId } : {}),
    hadUserValue,
    ...(hadUserValue ? { originalValue: cloneJson(userValue) } : {}),
    appliedValue: cloneJson(offValueFor(setting, effectiveValue)),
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
): void {
  const lang = languageId !== undefined ? { languageId } : {};
  if (values.workspaceValue !== undefined && !setting.isOff(values.workspaceValue)) {
    out.push({ key: setting.key, ...lang, scope: 'workspace', value: values.workspaceValue });
  }
  for (const { folder, value } of values.workspaceFolderValues) {
    if (value !== undefined && !setting.isOff(value)) {
      out.push({ key: setting.key, ...lang, scope: 'workspaceFolder', folder, value });
    }
  }
}

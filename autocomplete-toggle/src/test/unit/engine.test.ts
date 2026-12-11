import { strict as assert } from 'node:assert';
import { beforeEach, describe, it } from 'node:test';
import { DisableFailedError, ToggleEngine } from '../../core/engine';
import { CORE_SETTINGS, getManagedSettings } from '../../core/settings';
import { FakeSettings, FakeStore } from './fakes';

const QS = 'editor.quickSuggestions';
const TRIGGER = 'editor.suggestOnTriggerCharacters';
const WORDS = 'editor.wordBasedSuggestions';
const INLINE = 'editor.inlineSuggest.enabled';
const COMMIT = 'editor.acceptSuggestionOnCommitCharacter';
const TAB = 'editor.tabCompletion';
const HINTS = 'editor.parameterHints.enabled';

let settings: FakeSettings;
let store: FakeStore;
let options: { includeParameterHints: boolean; includeCopilot: boolean };
let engine: ToggleEngine;

function newEngine(): ToggleEngine {
  return new ToggleEngine(settings, store, () => options);
}

/** True if every managed setting is effectively off for plain files and for `languageId`. */
function effectivelyOff(languageId?: string): boolean {
  return getManagedSettings(options).every((s) => {
    const base = settings.inspect(s.key);
    let value = base.workspaceValue ?? base.globalValue ?? base.defaultValue;
    if (languageId) {
      const lang = settings.inspect(s.key, languageId);
      value = lang.workspaceValue ?? lang.globalValue ?? lang.defaultValue ?? value;
    }
    return s.isOff(value);
  });
}

beforeEach(() => {
  settings = new FakeSettings();
  store = new FakeStore();
  options = { includeParameterHints: false, includeCopilot: false };
  engine = newEngine();
});

describe('ON → OFF', () => {
  it('turns every managed feature off in user settings', async () => {
    const result = await engine.disable();
    assert.equal(result.kind, 'disabled');
    assert.equal(engine.isDisabled(), true);
    assert.deepEqual(settings.get('global', QS), { other: 'off', comments: 'off', strings: 'off' });
    assert.equal(settings.get('global', TRIGGER), false);
    assert.equal(settings.get('global', WORDS), 'off');
    assert.equal(settings.get('global', INLINE), false);
    assert.equal(settings.get('global', COMMIT), false);
    assert.ok(effectivelyOff());
  });

  it('does not write settings that are already off (no unnecessary changes)', async () => {
    // editor.tabCompletion defaults to "off" and the user already disabled inline suggestions.
    settings.set('global', INLINE, false);
    await engine.disable();
    const written = settings.writes.map((w) => w.key);
    assert.ok(!written.includes(TAB));
    assert.ok(!written.includes(INLINE));
  });

  it('turns off tab completion when the user had enabled it', async () => {
    settings.set('global', TAB, 'on');
    await engine.disable();
    assert.equal(settings.get('global', TAB), 'off');
  });

  it('only touches parameter hints when opted in', async () => {
    await engine.disable();
    assert.equal(settings.get('global', HINTS), undefined);
    await engine.enable();

    options = { includeParameterHints: true, includeCopilot: false };
    await engine.disable();
    assert.equal(settings.get('global', HINTS), false);
  });

  it('overrides language-specific defaults that would win over the user setting', async () => {
    // e.g. a YAML extension contributes "[yaml]": { "editor.quickSuggestions": { "strings": "on", ... } }
    settings.set('default', QS, { other: 'on', comments: 'off', strings: 'on' }, 'yaml');
    await engine.disable();
    assert.deepEqual(settings.get('global', QS, 'yaml'), { other: 'off', comments: 'off', strings: 'off' });
    assert.ok(effectivelyOff('yaml'));
    // Languages without overrides get no [lang] block.
    assert.equal(settings.get('global', QS, 'python'), undefined);
  });

  it('overrides the user\'s own language-specific values', async () => {
    settings.set('global', INLINE, true, 'python');
    await engine.disable();
    assert.equal(settings.get('global', INLINE, 'python'), false);
    assert.ok(effectivelyOff('python'));
  });

  it('never writes workspace settings, but reports them as conflicts', async () => {
    settings.set('workspace', QS, true);
    settings.setFolder('api', INLINE, true);
    settings.set('workspace', TRIGGER, true, 'python');
    const result = await engine.disable();
    assert.equal(result.kind, 'disabled');
    assert.equal(settings.get('workspace', QS), true, 'workspace value untouched');
    assert.deepEqual(
      result.conflicts.map((c) => [c.key, c.scope, c.languageId ?? '', c.folder ?? '']).sort(),
      [
        [QS, 'workspace', '', ''],
        [INLINE, 'workspaceFolder', '', 'api'],
        [TRIGGER, 'workspace', 'python', ''],
      ].sort(),
    );
  });

  it('workspace values that are already off are not conflicts', async () => {
    settings.set('workspace', INLINE, false);
    const result = await engine.disable();
    assert.equal(result.kind === 'disabled' && result.conflicts.length, 0);
  });
});

describe('OFF → ON', () => {
  it('returns to ON and removes the snapshot', async () => {
    await engine.disable();
    const result = await engine.enable();
    assert.equal(result.kind, 'restored');
    assert.equal(engine.isDisabled(), false);
    assert.equal(store.load(), undefined);
  });

  it('reports notDisabled when already on', async () => {
    assert.equal((await engine.enable()).kind, 'alreadyOn');
  });
});

describe('restoring original settings', () => {
  it('restores customised values exactly', async () => {
    settings.set('global', QS, { other: 'inline', comments: 'on', strings: 'off' });
    settings.set('global', TRIGGER, true);
    settings.set('global', WORDS, 'allDocuments');
    settings.set('global', INLINE, true);
    settings.set('global', TAB, 'onlySnippets');
    settings.set('global', 'editor.fontSize', 15); // unrelated setting
    settings.set('global', INLINE, true, 'markdown');
    const before = settings.userSettings();

    await engine.disable();
    assert.notDeepEqual(settings.userSettings(), before);
    await engine.enable();
    assert.deepEqual(settings.userSettings(), before);
  });

  it('removes keys that were not set, so VS Code defaults apply again', async () => {
    settings.set('default', QS, { other: 'on', comments: 'off', strings: 'on' }, 'yaml');
    assert.deepEqual(settings.userSettings(), {});

    await engine.disable();
    assert.ok(Object.keys(settings.userSettings()).length > 0);
    await engine.enable();
    assert.deepEqual(settings.userSettings(), {}, 'no leftover keys in user settings');
  });

  it('keeps a user-set value equal to the default (explicit, not undefined)', async () => {
    settings.set('global', TRIGGER, true); // explicitly set to the default value
    await engine.disable();
    await engine.enable();
    assert.equal(settings.get('global', TRIGGER), true);
    assert.ok(settings.values.global.has(TRIGGER));
  });

  it('survives the snapshot being JSON round-tripped (restart)', async () => {
    settings.set('global', QS, { other: 'on', comments: 'on', strings: 'on' });
    await engine.disable();
    const restarted = newEngine(); // new engine, same persisted store
    assert.equal(restarted.isDisabled(), true);
    await restarted.enable();
    assert.deepEqual(settings.get('global', QS), { other: 'on', comments: 'on', strings: 'on' });
  });
});

describe('repeated toggling', () => {
  it('alternates state and always ends where it started', async () => {
    settings.set('global', WORDS, 'currentDocument');
    const before = settings.userSettings();
    for (let i = 0; i < 10; i++) {
      const result = await engine.toggle();
      assert.equal(result.kind, i % 2 === 0 ? 'disabled' : 'restored');
    }
    assert.equal(engine.isDisabled(), false);
    assert.deepEqual(settings.userSettings(), before);
  });

  it('serialises concurrent toggles (rapid key presses)', async () => {
    const before = settings.userSettings();
    const results = await Promise.all([engine.toggle(), engine.toggle(), engine.toggle(), engine.toggle()]);
    assert.deepEqual(
      results.map((r) => r.kind),
      ['disabled', 'restored', 'disabled', 'restored'],
    );
    assert.deepEqual(settings.userSettings(), before);
  });

  it('disable twice is harmless and does not overwrite the snapshot', async () => {
    settings.set('global', INLINE, true);
    await engine.disable();
    const second = await engine.disable();
    assert.equal(second.kind, 'alreadyDisabled');
    await engine.enable();
    assert.equal(settings.get('global', INLINE), true);
  });
});

describe('settings changed by the user while OFF', () => {
  it('keeps the user\'s manual change instead of restoring the old value', async () => {
    settings.set('global', INLINE, true);
    settings.set('global', TRIGGER, true);
    await engine.disable();

    // User turns inline suggestions back on by hand while the toggle is OFF.
    settings.set('global', INLINE, true);
    const result = await engine.enable();

    assert.equal(result.kind, 'restored');
    if (result.kind !== 'restored') return;
    assert.deepEqual(result.keptUserChanges.map((e) => e.key), [INLINE]);
    assert.equal(settings.get('global', INLINE), true);
    assert.equal(settings.get('global', TRIGGER), true, 'other settings still restored');
  });

  it('keeps a manual change to a different value', async () => {
    settings.set('global', WORDS, 'allDocuments');
    await engine.disable();
    settings.set('global', WORDS, 'currentDocument');
    await engine.enable();
    assert.equal(settings.get('global', WORDS), 'currentDocument');
  });

  it('respects the user deleting the key while OFF', async () => {
    settings.set('global', WORDS, 'allDocuments');
    await engine.disable();
    settings.set('global', WORDS, undefined);
    await engine.enable();
    assert.equal(settings.get('global', WORDS), undefined);
  });

  it('a manual change back to the exact OFF value is treated as unchanged', async () => {
    settings.set('global', INLINE, true);
    await engine.disable();
    settings.set('global', INLINE, true);
    settings.set('global', INLINE, false);
    await engine.enable();
    assert.equal(settings.get('global', INLINE), true);
  });
});

describe('failures and interrupted runs', () => {
  it('rolls back partial changes if a write fails while turning off', async () => {
    settings.set('global', QS, { other: 'on', comments: 'on', strings: 'on' });
    const before = settings.userSettings();
    settings.failOn = WORDS;

    await assert.rejects(engine.disable(), DisableFailedError);
    assert.equal(engine.isDisabled(), false);
    assert.deepEqual(settings.userSettings(), before);
  });

  it('keeps unrestored entries if a write fails while turning on, so a retry completes', async () => {
    settings.set('global', INLINE, true);
    const before = settings.userSettings();
    await engine.disable();

    settings.failOn = INLINE;
    const first = await engine.enable();
    assert.equal(first.kind === 'restored' && first.failed.length, 1);
    assert.equal(engine.isDisabled(), true, 'still OFF until everything is restored');

    settings.failOn = undefined;
    await engine.enable();
    assert.equal(engine.isDisabled(), false);
    assert.deepEqual(settings.userSettings(), before);
  });

  it('recovers when a crash interrupted turning off (snapshot saved, writes incomplete)', async () => {
    settings.set('global', WORDS, 'allDocuments');
    const before = settings.userSettings();
    // Simulate: plan + snapshot saved, then only the first write happened before a crash.
    const entries = await engine.planDisable();
    await store.save({ version: 1, createdAt: new Date().toISOString(), entries });
    await settings.updateUserSetting(entries[0].key, entries[0].appliedValue, entries[0].languageId);

    const afterRestart = newEngine();
    assert.equal(afterRestart.isDisabled(), true);
    await afterRestart.enable();
    assert.deepEqual(settings.userSettings(), before);
  });
});

describe('activation / deactivation', () => {
  it('does nothing on activation by default', async () => {
    assert.equal(await engine.onActivate({ disableOnStartup: false }), undefined);
    assert.equal(engine.isDisabled(), false);
    assert.equal(settings.writes.length, 0);
  });

  it('turns autocomplete off on activation when disableOnStartup is set', async () => {
    const result = await engine.onActivate({ disableOnStartup: true });
    assert.equal(result?.kind, 'disabled');
    assert.equal(engine.isDisabled(), true);
  });

  it('keeps an existing OFF state across deactivate + reactivate without re-snapshotting', async () => {
    settings.set('global', INLINE, true);
    await engine.disable();
    const writesBefore = settings.writes.length;

    // Window reload / VS Code restart: the old engine is dropped, a new one is created.
    const reactivated = newEngine();
    assert.equal(await reactivated.onActivate({ disableOnStartup: true }), undefined);
    assert.equal(reactivated.isDisabled(), true);
    assert.equal(settings.writes.length, writesBefore, 'no extra writes on activation');

    await reactivated.enable();
    assert.equal(settings.get('global', INLINE), true, 'original value from before the restart');
  });

  it('does not overwrite a snapshot another window saved while this one was planning', async () => {
    settings.set('global', INLINE, true);
    const windowA = newEngine();
    const windowB = newEngine();
    // Window B starts planning; window A finishes turning off during B's async language lookup.
    const originalGetLanguageIds = settings.getLanguageIds.bind(settings);
    let raced = false;
    settings.getLanguageIds = async () => {
      if (!raced) {
        raced = true;
        settings.getLanguageIds = originalGetLanguageIds;
        await windowA.disable();
      }
      return originalGetLanguageIds();
    };
    const resultB = await windowB.disable();
    assert.equal(resultB.kind, 'alreadyDisabled');
    await windowB.enable();
    assert.equal(settings.get('global', INLINE), true, 'original value preserved');
  });

  it('a second window sees the state set by the first (shared store)', async () => {
    const windowA = engine;
    const windowB = newEngine();
    await windowA.disable();
    assert.equal(windowB.isDisabled(), true);
    await windowB.enable();
    assert.equal(windowA.isDisabled(), false);
    assert.deepEqual(settings.userSettings(), {});
  });
});

describe('edge cases', () => {
  it('treats settings that are already off as OFF (no snapshot needed)', async () => {
    for (const s of CORE_SETTINGS) settings.set('global', s.key, s.offValue);
    assert.equal(engine.getState(), 'off');
    const result = await engine.disable();
    assert.equal(result.kind, 'alreadyDisabled');
    assert.equal(settings.writes.length, 0);
  });

  it('handles legacy boolean values', async () => {
    settings.set('global', QS, true);
    settings.set('global', WORDS, true);
    await engine.disable();
    assert.ok(effectivelyOff());
    await engine.enable();
    assert.equal(settings.get('global', QS), true);
    assert.equal(settings.get('global', WORDS), true);
  });
});

describe('GitHub Copilot settings (includeCopilot)', () => {
  const COPILOT = 'github.copilot.enable';
  const NES = 'github.copilot.nextEditSuggestions.enabled';
  const COPILOT_DEFAULT = { '*': true, plaintext: false, markdown: false, scminput: false };

  function installCopilot(): void {
    settings.set('default', COPILOT, COPILOT_DEFAULT);
    settings.set('default', NES, true);
  }

  it('turns off Copilot ghost text and next edit suggestions, then removes the overrides', async () => {
    installCopilot();
    options = { includeParameterHints: false, includeCopilot: true };
    await engine.disable();
    assert.deepEqual(settings.get('global', COPILOT), { '*': false, plaintext: false, markdown: false, scminput: false });
    assert.equal(settings.get('global', NES), false);
    await engine.enable();
    assert.deepEqual(settings.userSettings(), {});
  });

  it('switches off per-language Copilot entries too, and restores them exactly', async () => {
    installCopilot();
    settings.set('global', COPILOT, { '*': true, python: true, markdown: true });
    options = { includeParameterHints: false, includeCopilot: true };
    await engine.disable();
    assert.deepEqual(settings.get('global', COPILOT), { '*': false, python: false, markdown: false });
    await engine.enable();
    assert.deepEqual(settings.get('global', COPILOT), { '*': true, python: true, markdown: true });
  });

  it('does nothing when Copilot is not installed (setting not registered)', async () => {
    options = { includeParameterHints: false, includeCopilot: true };
    const result = await engine.disable();
    assert.equal(result.kind, 'disabled');
    assert.ok(!settings.writes.some((w) => w.key.startsWith('github.copilot')));
  });

  it('leaves Copilot alone when includeCopilot is false', async () => {
    installCopilot();
    await engine.disable();
    assert.ok(!settings.writes.some((w) => w.key.startsWith('github.copilot')));
  });

  it('keeps a Copilot change the user made while OFF', async () => {
    installCopilot();
    options = { includeParameterHints: false, includeCopilot: true };
    await engine.disable();
    settings.set('global', NES, true);
    await engine.enable();
    assert.equal(settings.get('global', NES), true);
  });
});

describe('autocomplete already off in the user\'s own settings (e.g. a fresh install)', () => {
  function ownSettingsOff(): void {
    settings.set('global', QS, false);
    settings.set('global', TRIGGER, false);
    settings.set('global', WORDS, 'off');
    settings.set('global', INLINE, false);
  }

  it('shows OFF before anything is toggled', () => {
    ownSettingsOff();
    assert.equal(engine.getState(), 'off');
  });

  it('first toggle turns autocomplete ON, second toggle puts the original OFF settings back exactly', async () => {
    ownSettingsOff();
    const before = settings.userSettings();

    const first = await engine.toggle();
    assert.equal(first.kind, 'turnedOn');
    assert.equal(engine.getState(), 'on');
    assert.deepEqual(settings.get('global', QS), { other: 'on', comments: 'off', strings: 'off' });
    assert.equal(settings.get('global', TRIGGER), true);
    assert.equal(settings.get('global', WORDS), 'matchingDocuments');
    assert.equal(settings.get('global', INLINE), true);

    const second = await engine.toggle();
    assert.equal(second.kind, 'restored');
    assert.equal(engine.getState(), 'off');
    assert.deepEqual(settings.userSettings(), before);
  });

  it('keeps alternating ON/OFF on repeated presses', async () => {
    ownSettingsOff();
    const before = settings.userSettings();
    const states: string[] = [];
    for (let i = 0; i < 6; i++) {
      await engine.toggle();
      states.push(engine.getState());
    }
    assert.deepEqual(states, ['on', 'off', 'on', 'off', 'on', 'off']);
    assert.deepEqual(settings.userSettings(), before);
  });

  it('only turns on what is off; never touches accept/tab-completion settings', async () => {
    settings.set('global', QS, false);
    settings.set('global', COMMIT, false);
    settings.set('global', TAB, 'off');
    await engine.toggle();
    assert.equal(settings.get('global', COMMIT), false);
    assert.equal(settings.get('global', TAB), 'off');
    assert.ok(!settings.writes.some((w) => w.key === TRIGGER), 'trigger characters were already on');
  });

  it('a file type whose default is off (e.g. Markdown) shows OFF and can be turned ON', async () => {
    settings.set('default', QS, { other: 'off', comments: 'off', strings: 'off' }, 'markdown');
    settings.set('default', WORDS, 'off', 'markdown');
    assert.equal(engine.getState('javascript'), 'on');
    assert.equal(engine.getState('markdown'), 'off');

    const first = await engine.toggle('markdown');
    assert.equal(first.kind, 'turnedOn');
    assert.deepEqual(settings.get('global', QS, 'markdown'), { other: 'on', comments: 'off', strings: 'off' });
    assert.equal(settings.get('global', WORDS, 'markdown'), 'matchingDocuments');
    assert.equal(engine.getState('markdown'), 'on');

    await engine.toggle('markdown');
    assert.equal(engine.getState('markdown'), 'off');
    assert.deepEqual(settings.userSettings(), {}, 'no leftover [markdown] overrides');
  });

  it('turns ON the current file\'s language even if VS Code does not list it', async () => {
    settings.set('default', QS, { other: 'off', comments: 'off', strings: 'off' }, 'mylang');
    assert.ok(!settings.languageIds.includes('mylang'));
    await engine.toggle('mylang');
    assert.equal(engine.getState('mylang'), 'on');
    assert.deepEqual(settings.get('global', QS, 'mylang'), { other: 'on', comments: 'off', strings: 'off' });
  });

  it('enable()/disable() commands work from the OFF-by-default state', async () => {
    ownSettingsOff();
    const before = settings.userSettings();
    assert.equal((await engine.disable()).kind, 'alreadyDisabled');
    assert.equal((await engine.enable()).kind, 'turnedOn');
    assert.equal((await engine.enable()).kind, 'alreadyOn');
    const off = await engine.disable();
    assert.equal(off.kind === 'restored' && off.undid, 'on');
    assert.deepEqual(settings.userSettings(), before);
  });

  it('keeps a manual change made while turned ON', async () => {
    ownSettingsOff();
    await engine.toggle();
    settings.set('global', INLINE, false); // user turns ghost text back off by hand
    await engine.toggle();
    assert.equal(settings.get('global', INLINE), false);
    assert.equal(settings.get('global', QS), false, 'others restored to the original off values');
  });

  it('reports workspace settings that keep suggestions off while turned ON', async () => {
    settings.set('workspace', QS, false);
    const result = await engine.toggle();
    assert.equal(result.kind, 'turnedOn');
    assert.deepEqual(result.kind === 'turnedOn' && result.conflicts.map((c) => c.key), [QS]);
  });

  it('a snapshot saved by version 1.1 (no mode) still restores as OFF → ON', async () => {
    settings.set('global', INLINE, true);
    await store.save({
      version: 1,
      createdAt: '2026-12-01T00:00:00.000Z',
      entries: [{ key: INLINE, hadUserValue: true, originalValue: true, appliedValue: false }],
    });
    settings.set('global', INLINE, false);
    assert.equal(engine.getState(), 'off');
    const result = await engine.toggle();
    assert.equal(result.kind === 'restored' && result.undid, 'off');
    assert.equal(settings.get('global', INLINE), true);
    assert.equal(engine.getState(), 'on');
  });

  it('disableOnStartup returns a turned-ON state to the user\'s own OFF settings', async () => {
    ownSettingsOff();
    const before = settings.userSettings();
    await engine.toggle();
    const reactivated = newEngine();
    await reactivated.onActivate({ disableOnStartup: true });
    assert.equal(reactivated.getState(), 'off');
    assert.deepEqual(settings.userSettings(), before);
  });
});

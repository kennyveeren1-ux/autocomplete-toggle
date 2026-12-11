import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { COPILOT_SETTINGS, CORE_SETTINGS, deepEqual, getManagedSettings, offValueFor, PARAMETER_HINTS_SETTING } from '../../core/settings';

const byKey = (key: string) => CORE_SETTINGS.find((s) => s.key === key)!;

describe('managed settings', () => {
  it('every off value is recognised as off', () => {
    for (const setting of [...CORE_SETTINGS, PARAMETER_HINTS_SETTING]) {
      assert.equal(setting.isOff(setting.offValue), true, setting.key);
    }
  });

  it('undefined is never treated as off', () => {
    for (const setting of [...CORE_SETTINGS, PARAMETER_HINTS_SETTING]) {
      assert.equal(setting.isOff(undefined), false, setting.key);
    }
  });

  it('editor.quickSuggestions handles object, boolean and partial forms', () => {
    const qs = byKey('editor.quickSuggestions');
    assert.equal(qs.isOff(false), true);
    assert.equal(qs.isOff(true), false);
    assert.equal(qs.isOff({ other: 'on', comments: 'off', strings: 'off' }), false);
    assert.equal(qs.isOff({ other: 'inline', comments: 'off', strings: 'off' }), false);
    assert.equal(qs.isOff({ other: false, comments: false, strings: false }), true);
    // Omitted sub-keys fall back to VS Code defaults: comments/strings off, other on.
    assert.equal(qs.isOff({ other: 'off' }), true);
    assert.equal(qs.isOff({ strings: 'off' }), false);
  });

  it('editor.wordBasedSuggestions accepts the modern enum and the legacy boolean', () => {
    const wb = byKey('editor.wordBasedSuggestions');
    assert.equal(wb.isOff('off'), true);
    assert.equal(wb.isOff(false), true);
    assert.equal(wb.isOff('currentDocument'), false);
    assert.equal(wb.isOff(true), false);
  });

  it('parameter hints are only managed when opted in', () => {
    assert.ok(!getManagedSettings({ includeParameterHints: false, includeCopilot: false }).includes(PARAMETER_HINTS_SETTING));
    assert.ok(getManagedSettings({ includeParameterHints: true, includeCopilot: false }).includes(PARAMETER_HINTS_SETTING));
  });

  it('github.copilot.enable is only off when every entry is false', () => {
    const copilot = COPILOT_SETTINGS[0];
    assert.equal(copilot.isOff({ '*': false }), true);
    assert.equal(copilot.isOff({ '*': false, python: true }), false);
    assert.equal(copilot.isOff({ '*': true, markdown: false }), false);
    assert.deepEqual(offValueFor(copilot, { '*': true, python: true }), { '*': false, python: false });
    assert.equal(copilot.isOff(offValueFor(copilot, { '*': true, python: true })), true);
  });

  it('deepEqual ignores key order and compares structurally', () => {
    assert.ok(deepEqual({ a: 1, b: { c: [1, 2] } }, { b: { c: [1, 2] }, a: 1 }));
    assert.ok(!deepEqual({ a: 1 }, { a: 2 }));
    assert.ok(!deepEqual({ a: 1 }, { a: 1, b: 2 }));
    assert.ok(!deepEqual([1, 2], [2, 1]));
    assert.ok(!deepEqual(false, undefined));
    assert.ok(deepEqual(undefined, undefined));
  });
});

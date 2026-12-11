/**
 * Integration tests. They run inside a real (downloaded) VS Code instance via
 * `npm run test:vscode`, using a throwaway user-data directory.
 */
import * as assert from 'assert';
import * as vscode from 'vscode';
import type { AutocompleteToggleApi } from '../../extension';

const EXTENSION_ID = 'Kenny2512.autocomplete-toggle';
const MANAGED = [
  'editor.quickSuggestions',
  'editor.suggestOnTriggerCharacters',
  'editor.wordBasedSuggestions',
  'editor.inlineSuggest.enabled',
  'editor.acceptSuggestionOnCommitCharacter',
  'editor.tabCompletion',
];

const userValue = (key: string) => vscode.workspace.getConfiguration().inspect(key)?.globalValue;
const setUser = (key: string, value: unknown) =>
  vscode.workspace.getConfiguration().update(key, value, vscode.ConfigurationTarget.Global);

suite('Autocomplete Toggle (in VS Code)', () => {
  let api: AutocompleteToggleApi;

  suiteSetup(async () => {
    const extension = vscode.extensions.getExtension<AutocompleteToggleApi>(EXTENSION_ID);
    assert.ok(extension, `extension ${EXTENSION_ID} not found — did the publisher id change?`);
    api = await extension.activate();
  });

  setup(async () => {
    // Undo whatever the previous test left switched, then start from VS Code defaults.
    if (api.engine.getSnapshot()) {
      await api.engine.toggle();
    }
    for (const key of MANAGED) {
      await setUser(key, undefined);
    }
  });

  suiteTeardown(async () => {
    if (api.engine.getSnapshot()) {
      await api.engine.toggle();
    }
  });

  test('activates and registers its commands', async () => {
    const commands = await vscode.commands.getCommands(true);
    for (const id of ['toggle', 'turnOff', 'turnOn', 'showDetails']) {
      assert.ok(commands.includes(`autocompleteToggle.${id}`), id);
    }
  });

  test('toggle turns suggestions off, then restores defaults', async () => {
    await vscode.commands.executeCommand('autocompleteToggle.toggle');
    assert.strictEqual(api.engine.isDisabled(), true);
    assert.deepStrictEqual(userValue('editor.quickSuggestions'), { other: 'off', comments: 'off', strings: 'off' });
    assert.strictEqual(userValue('editor.suggestOnTriggerCharacters'), false);
    assert.strictEqual(userValue('editor.inlineSuggest.enabled'), false);
    assert.strictEqual(userValue('editor.wordBasedSuggestions'), 'off');

    await vscode.commands.executeCommand('autocompleteToggle.toggle');
    assert.strictEqual(api.engine.isDisabled(), false);
    for (const key of MANAGED) {
      assert.strictEqual(userValue(key), undefined, `${key} should be removed again`);
    }
  });

  test('restores customised user values exactly', async () => {
    await setUser('editor.quickSuggestions', { other: 'inline', comments: 'on', strings: 'off' });
    await setUser('editor.wordBasedSuggestions', 'allDocuments');

    await vscode.commands.executeCommand('autocompleteToggle.toggle');
    await vscode.commands.executeCommand('autocompleteToggle.toggle');

    assert.deepStrictEqual(userValue('editor.quickSuggestions'), { other: 'inline', comments: 'on', strings: 'off' });
    assert.strictEqual(userValue('editor.wordBasedSuggestions'), 'allDocuments');
  });

  test('keeps a setting the user changed while OFF', async () => {
    await vscode.commands.executeCommand('autocompleteToggle.turnOff');
    await setUser('editor.inlineSuggest.enabled', true);
    await vscode.commands.executeCommand('autocompleteToggle.turnOn');
    assert.strictEqual(userValue('editor.inlineSuggest.enabled'), true);
    assert.strictEqual(userValue('editor.suggestOnTriggerCharacters'), undefined);
  });

  test('language-specific user values are overridden and restored', async () => {
    const md = vscode.workspace.getConfiguration(undefined, { languageId: 'markdown' });
    await md.update('editor.inlineSuggest.enabled', true, vscode.ConfigurationTarget.Global, true);

    await vscode.commands.executeCommand('autocompleteToggle.turnOff');
    const off = vscode.workspace.getConfiguration(undefined, { languageId: 'markdown' }).inspect('editor.inlineSuggest.enabled');
    assert.strictEqual(off?.globalLanguageValue, false);

    await vscode.commands.executeCommand('autocompleteToggle.turnOn');
    const on = vscode.workspace.getConfiguration(undefined, { languageId: 'markdown' }).inspect('editor.inlineSuggest.enabled');
    assert.strictEqual(on?.globalLanguageValue, true);

    await vscode.workspace
      .getConfiguration(undefined, { languageId: 'markdown' })
      .update('editor.inlineSuggest.enabled', undefined, vscode.ConfigurationTarget.Global, true);
  });

  test('when the user\'s own settings have autocomplete off, toggle turns it ON and back', async () => {
    await setUser('editor.quickSuggestions', false);
    await setUser('editor.suggestOnTriggerCharacters', false);
    assert.strictEqual(api.engine.isDisabled(), true);

    await vscode.commands.executeCommand('autocompleteToggle.toggle');
    assert.strictEqual(api.engine.isDisabled(), false);
    assert.strictEqual(userValue('editor.suggestOnTriggerCharacters'), true);

    await vscode.commands.executeCommand('autocompleteToggle.toggle');
    assert.strictEqual(api.engine.isDisabled(), true);
    assert.strictEqual(userValue('editor.quickSuggestions'), false);
    assert.strictEqual(userValue('editor.suggestOnTriggerCharacters'), false);
  });
});

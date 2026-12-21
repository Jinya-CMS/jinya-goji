import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import english from '../../static/designer/lang/en.json' with { type: 'json' };
import german from '../../static/designer/lang/de.json' with { type: 'json' };
import { collectDesignerLocalizationReferences, scanLocalizationInvocations } from './localization-references.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

test('finds literal and safe finite localize keys regardless of property order and formatting', () => {
  const source = `
    const prefix = 'labels';
    localize({ values: data, key: 'alert-dismiss' });
    localize({
      key: prefix + (enabled ? '.first' : '.second'),
      values: data,
    });
    localize({ key: 'two.path' });
    // localize({ key: 'comment.only' });
    const sample = "localize({ key: 'string.only' })";
    api.localize({ key: 'member.call' });
  `;

  const invocations = scanLocalizationInvocations(source, 'fixture.js');
  assert.equal(invocations.length, 3);
  assert.deepEqual(invocations.map(({ keys }) => keys), [
    ['alert.dismiss'],
    ['labels.first', 'labels.second'],
    ['two.path'],
  ]);
  assert.ok(invocations.every(({ hasKeyProperty }) => hasKeyProperty));
});

test('records unresolved template keys and their statically known prefix', () => {
  const invocations = scanLocalizationInvocations(
    'localize({ key: `countries.${country}` }); localize({ key: `prefix.${type}` });',
    'dynamic.js',
  );

  assert.equal(invocations.length, 2);
  assert.deepEqual(invocations.map(({ keys, prefix }) => ({ keys, prefix })), [
    { keys: [], prefix: 'countries.' },
    { keys: [], prefix: 'prefix.' },
  ]);
  assert.ok(invocations.every(({ location }) => location.startsWith('dynamic.js:')));
});

test('inventories project localize calls and checks known dynamic families against both dictionaries', async () => {
  const inventory = await collectDesignerLocalizationReferences(root, [english, german]);

  assert.ok(inventory.invocationCount > 300);
  assert.ok(inventory.dynamicInvocations.length > 0);
  assert.ok(inventory.dynamicInvocations.every(({ hasKeyProperty, expression, location }) => hasKeyProperty && expression && location));
  assert.ok(inventory.references.some(({ key, source }) => key.startsWith('countries.') && source.startsWith('computed key family')));
  assert.ok(inventory.references.some(({ key, source }) => key.startsWith('languages.') && source.startsWith('computed key family')));
  assert.ok(inventory.references.some(({ key }) => key === 'folder_picker.pick'));
});

test('English dictionary covers every referenced key and every German key', async () => {
  const inventory = await collectDesignerLocalizationReferences(root, [english, german]);
  const referencedKeys = [...new Set(inventory.references.map(({ key }) => key))];
  const missingReferences = referencedKeys.filter((key) => typeof english[key] !== 'string' || !english[key].trim()).sort();
  const missingGermanKeys = Object.keys(german).filter((key) => typeof english[key] !== 'string' || !english[key].trim()).sort();

  assert.deepEqual(missingReferences, []);
  assert.deepEqual(missingGermanKeys, []);
});
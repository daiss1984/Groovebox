import { test } from 'node:test';
import { deepEqual, equal } from 'node:assert/strict';
import { defaultShortcuts, normalizeShortcuts, shortcutActions, shortcutFromEvent, shortcutLabel } from '../public/keyboard-shortcuts.js';

const key = (code, modifiers = {}) => ({ code, ctrl: false, alt: false, shift: false, meta: false, ...modifiers });

test('preserves existing default controls and explicit unbinding across serialized preferences', () => {
  deepEqual(normalizeShortcuts(), defaultShortcuts);
  equal(shortcutActions.length, 9);
  const preferences = normalizeShortcuts({ playPause: null, next: key('KeyN', { alt: true }), unknown: key('KeyA') });
  equal(preferences.playPause, null);
  deepEqual(preferences.next, key('KeyN', { alt: true }));
  deepEqual(preferences.seekBackward, key('ArrowLeft'));
  equal(Object.hasOwn(preferences, 'unknown'), false);
  deepEqual(normalizeShortcuts(JSON.parse(JSON.stringify(preferences))), preferences);
});

test('rejects browser and OS shortcuts even in restored preferences', () => {
  for (const code of 'QWRLTNPCVXAZFKSO'.split('').map(letter => 'Key' + letter)) {
    for (const modifier of ['ctrl', 'meta']) {
      equal(normalizeShortcuts({ next: key(code, { [modifier]: true }) }).next, null);
      equal(normalizeShortcuts({ next: key(code, { [modifier]: true, shift: true }) }).next, null);
    }
  }
  for (const value of [key('F4', { alt: true }), key('Delete', { ctrl: true, alt: true }),
    key('Space', { meta: true }), key('Space', { ctrl: true }), key('F5'), key('F11'), key('Tab'), key('Escape'), key('Enter')]) {
    equal(normalizeShortcuts({ next: value }).next, null);
  }
});

test('resolves duplicate bindings deterministically without aliasing saved or default objects', () => {
  const shared = key('KeyB', { alt: true });
  const preferences = normalizeShortcuts({ previous: shared, next: shared, queue: key('Space') });
  deepEqual(preferences.previous, shared);
  equal(preferences.next, null);
  equal(preferences.queue, null);
  shared.code = 'KeyM';
  equal(preferences.previous.code, 'KeyB');
  preferences.playPause.code = 'KeyJ';
  equal(normalizeShortcuts().playPause.code, 'Space');
});

test('ignores malformed values and IME composition while leaving repeat handling to each action', () => {
  for (const value of [[], 'Space', {}, { code: 'KeyA', ctrl: 'false' }, { code: 'bad' }, { code: 'ShiftLeft' }]) {
    equal(normalizeShortcuts({ next: value }).next, null);
  }
  const event = { code: 'KeyJ', key: 'j', ctrlKey: false, altKey: true, shiftKey: false, metaKey: false };
  deepEqual(shortcutFromEvent(event), key('KeyJ', { alt: true }));
  deepEqual(shortcutFromEvent({ ...event, repeat: true }), key('KeyJ', { alt: true }));
  for (const overrides of [{ isComposing: true }, { key: 'Dead' }, { key: 'Process' },
    { code: 'ShiftLeft' }, { getModifierState: () => true }]) equal(shortcutFromEvent({ ...event, ...overrides }), null);
});

test('labels the exact physical key and modifiers, including the space key', () => {
  equal(shortcutLabel(key('KeyJ', { ctrl: true, shift: true })), 'Ctrl + Shift + J');
  equal(shortcutLabel(key('Space')), 'Space');
  equal(shortcutLabel(key('ArrowLeft', { alt: true })), 'Alt + ←');
  equal(shortcutLabel(null), '');
  equal(shortcutLabel(key('KeyQ', { meta: true })), '');
});

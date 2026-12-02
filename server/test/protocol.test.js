import test from 'node:test';
import assert from 'node:assert/strict';
import { ackError, ackOk, validateAuthor, validateText } from '../src/protocol.js';

test('accepte et normalise author', () => {
  assert.deepEqual(validateAuthor('  Alice  '), { ok: true, value: 'Alice' });
});

test('refuse author absent, vide, trop long ou contrôle', () => {
  assert.equal(validateAuthor(undefined).ok, false);
  assert.equal(validateAuthor('   ').error.code, 'INVALID_AUTHOR');
  assert.equal(validateAuthor('a'.repeat(33)).error.code, 'INVALID_AUTHOR');
  assert.equal(validateAuthor('Ali\nce').error.code, 'INVALID_AUTHOR');
});

test('accepte author de 32 points de code', () => {
  const result = validateAuthor('é'.repeat(32));
  assert.equal(result.ok, true);
  assert.equal(result.value, 'é'.repeat(32));
});

test('accepte et normalise text', () => {
  assert.deepEqual(validateText('  Bonjour  '), { ok: true, value: 'Bonjour' });
});

test('refuse text absent, vide ou contrôle', () => {
  assert.equal(validateText(undefined).error.code, 'INVALID_TEXT');
  assert.equal(validateText('   ').error.code, 'INVALID_TEXT');
  assert.equal(validateText('Bonjour\u0000').error.code, 'INVALID_TEXT');
  assert.equal(validateText('Bonjour\rLigne').error.code, 'INVALID_TEXT');
});

test('refuse text trop long', () => {
  assert.equal(validateText('a'.repeat(2001)).error.code, 'TEXT_TOO_LONG');
});

test('accepte text de 2000 points de code et retours ligne/tab', () => {
  assert.equal(validateText('é'.repeat(2000)).ok, true);
  assert.deepEqual(validateText('Ligne 1\nLigne 2\tok'), { ok: true, value: 'Ligne 1\nLigne 2\tok' });
});

test('helpers ack', () => {
  assert.deepEqual(ackOk({ room: 'general' }), { ok: true, room: 'general' });
  assert.deepEqual(ackError('UNKNOWN_ROOM', 'Salon inconnu.'), {
    ok: false,
    error: { code: 'UNKNOWN_ROOM', message: 'Salon inconnu.' },
  });
});

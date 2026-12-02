import { MAX_AUTHOR_CODE_POINTS, MAX_TEXT_CODE_POINTS } from './config.js';

const AUTHOR_CONTROL_CHARS = /[\u0000-\u001f\u007f]/;
const TEXT_CONTROL_CHARS = /[\u0000-\u0008\u000b-\u001f\u007f]/;

function codePointLength(value) {
  return [...value].length;
}

function ok(value) {
  return { ok: true, value };
}

function fail(code, message) {
  return { ok: false, error: { code, message } };
}

export function validateAuthor(raw) {
  if (typeof raw !== 'string') {
    return fail('INVALID_AUTHOR', 'Le champ "author" est obligatoire.');
  }
  const author = raw.trim();
  if (author.length === 0) {
    return fail('INVALID_AUTHOR', 'Le champ "author" ne peut pas être vide.');
  }
  if (codePointLength(author) > MAX_AUTHOR_CODE_POINTS) {
    return fail('INVALID_AUTHOR', `Le champ "author" dépasse ${MAX_AUTHOR_CODE_POINTS} caractères.`);
  }
  if (AUTHOR_CONTROL_CHARS.test(author)) {
    return fail('INVALID_AUTHOR', 'Le champ "author" contient un caractère de contrôle interdit.');
  }
  return ok(author);
}

export function validateText(raw) {
  if (typeof raw !== 'string') {
    return fail('INVALID_TEXT', 'Le champ "text" est obligatoire.');
  }
  const text = raw.trim();
  if (text.length === 0) {
    return fail('INVALID_TEXT', 'Le champ "text" ne peut pas être vide.');
  }
  if (codePointLength(text) > MAX_TEXT_CODE_POINTS) {
    return fail('TEXT_TOO_LONG', `Le champ "text" dépasse ${MAX_TEXT_CODE_POINTS} caractères.`);
  }
  if (TEXT_CONTROL_CHARS.test(text)) {
    return fail('INVALID_TEXT', 'Le champ "text" contient un caractère de contrôle interdit.');
  }
  return ok(text);
}

export function ackOk(payload = {}) {
  return { ok: true, ...payload };
}

export function ackError(code, message) {
  return { ok: false, error: { code, message } };
}

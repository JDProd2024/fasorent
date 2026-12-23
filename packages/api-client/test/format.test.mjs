import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatMoney, formatDate } from '../dist/format.js';

test('montants XOF sans décimales, autres devises selon leur unité mineure', () => {
  assert.match(formatMoney(21000).replace(/\s/g, ' '), /^21 000 F CFA$/);
  assert.match(formatMoney(1050, 'GHS', 'en-GH'), /10\.50/);
});

test('dates au fuseau de Ouagadougou', () => {
  assert.match(formatDate('2027-01-15T23:30:00Z', { time: true }), /23:30/);
});

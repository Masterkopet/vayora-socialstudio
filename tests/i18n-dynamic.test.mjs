import test from 'node:test';
import assert from 'node:assert/strict';
import { simplePatterns } from '../src/client/simple-i18n.js';

const id = text => { for (const [pattern, replace] of simplePatterns) if (pattern.test(text)) return text.replace(pattern, replace); return text; };

test('scheduling messages with numbers are shown in Indonesian', () => {
  assert.equal(id('Schedule 1 draft'), 'Jadwalkan 1 draft');
  assert.equal(id('Schedule 4 drafts'), 'Jadwalkan 4 draft');
  assert.equal(id('Schedule 3'), 'Jadwalkan 3');
  assert.equal(id('Schedule 2 articles'), 'Jadwalkan 2 artikel');
  assert.equal(id('3 scheduled.'), '3 dijadwalkan.');
  assert.equal(id('3 scheduled, 1 could not be scheduled.'), '3 dijadwalkan, 1 tidak dapat dijadwalkan.');
  assert.equal(id('2 of 5 articles scheduled.'), '2 dari 5 artikel dijadwalkan.');
  assert.equal(id('1 selected article is already published and cannot be scheduled.'), '1 artikel terpilih sudah terbit dan tidak dapat dijadwalkan.');
  assert.equal(id('Removed 2, 1 could not be removed.'), '2 dihapus, 1 tidak dapat dihapus.');
  assert.equal(id('4 articles removed from Studio.'), '4 artikel dihapus dari Studio.');
  assert.equal(id('Something else entirely'), 'Something else entirely', 'other text is untouched');
});

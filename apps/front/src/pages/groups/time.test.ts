import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

// Paris, so the zone crossings are crossings. Node reads TZ again when it changes.
process.env.TZ = 'Europe/Paris';

const { fromLocalInput, longDay, nextEvening, relativeDay, shiftEnd, toLocalInput, whenText } = await import('./time');

describe('activity times', () => {
  it('cross between a datetime-local value and a UTC instant', () => {
    assert.equal(fromLocalInput('2026-12-13T19:00'), '2026-12-13T18:00:00.000Z');
    assert.equal(toLocalInput('2026-12-13T18:00:00.000Z'), '2026-12-13T19:00');
    assert.equal(fromLocalInput(''), null);
    assert.equal(fromLocalInput('soon'), null);
  });

  it('start a new activity at seven in the evening, tomorrow when it is too late today', () => {
    assert.deepEqual(nextEvening(new Date('2026-12-10T10:00:00+01:00')), {
      starts: '2026-12-10T19:00',
      ends: '2026-12-10T22:00'
    });
    assert.deepEqual(nextEvening(new Date('2026-12-10T18:30:00+01:00')), {
      starts: '2026-12-11T19:00',
      ends: '2026-12-11T22:00'
    });
  });

  it('keep an activity’s length when its start moves', () => {
    assert.equal(shiftEnd('2026-12-13T19:00', '2026-12-14T18:00', '2026-12-13T22:00'), '2026-12-14T21:00');
  });

  it('read an evening as one, even past midnight, and a weekend as two days', () => {
    assert.equal(whenText('2026-12-13T18:00:00.000Z', '2026-12-13T21:00:00.000Z', 'en-GB'), 'Sun 13 Dec · 19:00–22:00');
    assert.equal(whenText('2026-12-11T17:00:00.000Z', '2026-12-11T23:30:00.000Z', 'en-GB'), 'Fri 11 Dec · 18:00–00:30');
    assert.equal(
      whenText('2026-12-12T09:00:00.000Z', '2026-12-13T16:00:00.000Z', 'en-GB'),
      'Sat 12 Dec 10:00 → Sun 13 Dec 17:00'
    );
  });

  it('name today and tomorrow, and write other days out', () => {
    const now = new Date('2026-12-10T12:00:00+01:00');
    assert.equal(relativeDay('2026-12-10T20:00:00+01:00', now), 'today');
    assert.equal(relativeDay('2026-12-11T20:00:00+01:00', now), 'tomorrow');
    assert.equal(relativeDay('2026-12-13T19:00:00+01:00', now), null);
    assert.equal(longDay('2026-12-13T19:00:00+01:00', 'en-GB'), 'Sunday 13 December');
  });
});

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { readSongLines } from './song-lines';

describe('readSongLines', () => {
  it('reads "Artist - Title" lines, at the first dash between spaces', () => {
    assert.deepEqual(
      readSongLines('R. Kelly - Ignition (Remix)\n\nAC/DC – Back In Black\nDaft Punk - One More Time - Live\nJust a title\n'),
      {
        songs: [
          { artist: 'R. Kelly', title: 'Ignition (Remix)' },
          { artist: 'AC/DC', title: 'Back In Black' },
          { artist: 'Daft Punk', title: 'One More Time - Live' }
        ],
        unreadable: 1
      }
    );
  });

  it('does not split a hyphenated name', () => {
    assert.deepEqual(readSongLines('Jay-Z - 99 Problems'), { songs: [{ artist: 'Jay-Z', title: '99 Problems' }], unreadable: 0 });
    assert.deepEqual(readSongLines('Jay-Z'), { songs: [], unreadable: 1 });
  });
});

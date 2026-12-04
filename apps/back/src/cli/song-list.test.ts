import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { chartArtist, chartTitles, songList, yearlyRanks, type ChartRow } from './song-list.js';

const row = (
  artist: string,
  title: string,
  month: string,
  position: number,
  extra: Partial<ChartRow> = {}
): ChartRow => ({
  artist,
  title,
  month,
  position,
  chart: 'US',
  inKune: false,
  ...extra
});

describe('yearlyRanks', () => {
  it("queues every year's No. 1, then every year's No. 2, the US chart before France's", () => {
    const rows = [
      // 1960: the most months high up is the year's No. 1, not the one month at the top.
      row('Percy Faith', 'Theme from A Summer Place', '1960-03', 1),
      row('Percy Faith', 'Theme from A Summer Place', '1960-04', 2),
      row('Marty Robbins', 'El Paso', '1960-01', 1),
      row('Brenda Lee', "I'm Sorry", '1960-07', 3),
      row('Brenda Lee', "I'm Sorry", '1960-08', 4),
      row('Brenda Lee', "I'm Sorry", '1960-09', 5),
      // 1987, in both charts.
      row('Bon Jovi', "Livin' on a Prayer", '1987-02', 1),
      row('Madonna', 'La Isla Bonita', '1987-05', 4),
      row('Licence IV', "Viens boire un p'tit coup à la maison", '1987-04', 1, { chart: 'FR' }),
      row('Elsa', "T'en va pas", '1987-01', 1, { chart: 'FR' })
    ];

    assert.deepEqual(
      yearlyRanks(rows).map((song) => `${song.title} ${song.side}`),
      [
        "I'm Sorry world",
        "Livin' on a Prayer world",
        // Ties go to the one first at the top.
        "T'en va pas france",
        'Theme from A Summer Place world',
        'La Isla Bonita world',
        "Viens boire un p'tit coup à la maison france",
        'El Paso world'
      ]
    );
  });

  it('leaves out what Kune holds, ranks a song once at its best, and dates it from its first month', () => {
    const rows = [
      row('Elvis Presley', "It's Now or Never", '1960-08', 1, { inKune: true }),
      row('Chubby Checker', 'The Twist', '1960-09', 2),
      row('Chubby Checker', 'The Twist', '1962-01', 1),
      row('Chubby Checker', 'The Twist', '1962-02', 1),
      row('Luis Fonsi Featuring Daddy Yankee', 'Despacito', '2017-05', 1),
      row('Luis Fonsi featuring Daddy Yankee', 'Despacito', '2017-04', 1, { chart: 'FR' })
    ];

    assert.deepEqual(yearlyRanks(rows), [
      // Its year's No. 1 in 1962, and charted from 1960.
      { artist: 'Chubby Checker', title: 'The Twist', year: 1960, side: 'world' },
      // In both charts: the world's.
      { artist: 'Luis Fonsi', title: 'Despacito', year: 2017, side: 'world' }
    ]);
  });
});

describe('ranks', () => {
  it("keeps a band of each year's ranks, ranked among the whole year", () => {
    const rows = [
      row('One', 'First', '1980-01', 1),
      row('Two', 'Second', '1980-01', 2),
      row('Three', 'Third', '1980-01', 3, { inKune: true }),
      row('Four', 'Fourth', '1980-01', 4),
      row('Five', 'First of 1981', '1981-01', 1)
    ];
    const titles = (from: number, to: number) => yearlyRanks(rows, { ranks: { from, to } }).map((song) => song.title);

    assert.deepEqual(titles(1, 2), ['First', 'First of 1981', 'Second']);
    // Third is on Kune and still holds No. 3 of 1980.
    assert.deepEqual(titles(3, 4), ['Fourth']);
  });
});

describe('songList', () => {
  it('reads chart rows, and plain songs in their order', () => {
    const chart = [
      { songName: 'B', artistName: 'Two', dateTop50: '1990-01', positionInTop50: 5, isInKune: false },
      { songName: 'A', artistName: 'One', dateTop50: '1990-01', positionInTop50: 1, isInKune: false, chart: 'FR' }
    ];
    assert.deepEqual(
      songList(chart).map((song) => [song.artist, song.side]),
      [
        ['Two', 'world'],
        ['One', 'france']
      ]
    );
    assert.deepEqual(
      songList(
        [
          { artist: 'Z', title: 'Last' },
          { artist: 'A', title: 'First', year: 1999 }
        ],
        { side: 'france' }
      ),
      [
        { artist: 'Z', title: 'Last', year: null, side: 'france' },
        { artist: 'A', title: 'First', year: 1999, side: 'france' }
      ]
    );
    assert.throws(() => songList({}), /not a JSON array/);
    assert.throws(() => songList([{ artist: 'A', title: 'B' }], { ranks: { from: 1, to: 25 } }), /chart rows/);
  });
});

describe("a chart's names", () => {
  it('keeps the lead artist and both sides of a double A-side, without stars', () => {
    assert.equal(chartArtist('Pitbull Featuring Ke$ha'), 'Pitbull');
    assert.equal(chartArtist('Bryan Adams/Tina Turner'), 'Bryan Adams & Tina Turner');
    assert.deepEqual(chartTitles('Come Together/Something'), ['Come Together', 'Something']);
    assert.deepEqual(chartTitles('Gangsta\'s Paradise (From "Dangerous Minds")'), ["Gangsta's Paradise"]);
    assert.deepEqual(chartTitles("F**kin' Problems"), ["Fuckin' Problems"]);
  });
});

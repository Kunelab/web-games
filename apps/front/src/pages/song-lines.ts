/**
 * "Artist - Title" lines as songs, and how many lines were not one.
 *
 * Split at the first dash between spaces, so "AC/DC - Back In Black" and
 * "Earth, Wind & Fire - September" keep their names whole, and a title with a
 * dash of its own ("Daft Punk - Harder, Better, Faster, Stronger - Live") keeps
 * it. Blank lines are not counted.
 */
export function readSongLines(text: string): { songs: { artist: string; title: string }[]; unreadable: number } {
  const songs: { artist: string; title: string }[] = [];
  let unreadable = 0;
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    const match = /^(.+?)\s+[-–—]\s+(.+)$/.exec(line.trim());
    if (match?.[1] && match[2]) songs.push({ artist: match[1].trim(), title: match[2].trim() });
    else unreadable += 1;
  }
  return { songs, unreadable };
}

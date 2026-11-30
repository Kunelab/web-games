/**
 * What stands on the ground and can be stood on: quay tops, decks, road decks and their barriers,
 * as triangles in 16 m buckets (area metres), each with what it is made of, for the walker, the
 * car, the camera and the pointer.
 */

/** Three corners: e, n, height each. */
export type Tri = [number, number, number, number, number, number, number, number, number];

export class StandGround {
  private readonly cells = new Map<number, { tri: Tri; what: number }[]>();
  /** What the last `top` call found (its `what`), -1 for nothing. */
  found = -1;

  clear(): void {
    this.cells.clear();
  }

  add(tri: Tri, what = 0): void {
    const [ae, an, , be, bn, , ce, cn] = tri;
    for (let y = Math.floor(Math.min(an, bn, cn) / 16); y <= Math.floor(Math.max(an, bn, cn) / 16); y++) {
      for (let x = Math.floor(Math.min(ae, be, ce) / 16); x <= Math.floor(Math.max(ae, be, ce) / 16); x++) {
        const key = y * 65536 + x;
        let list = this.cells.get(key);
        if (!list) this.cells.set(key, (list = []));
        list.push({ tri, what });
      }
    }
  }

  /** The highest surface over area (e, n), or -Infinity; what it is in `found`. */
  at(e: number, n: number): number {
    let best = Number.NEGATIVE_INFINITY;
    this.found = -1;
    for (const { tri, what } of this.cells.get(Math.floor(n / 16) * 65536 + Math.floor(e / 16)) ?? []) {
      const [ae, an, ah, be, bn, bh, ce, cn, ch] = tri;
      const det = (bn - cn) * (ae - ce) + (ce - be) * (an - cn);
      if (Math.abs(det) < 1e-9) continue;
      const l1 = ((bn - cn) * (e - ce) + (ce - be) * (n - cn)) / det;
      const l2 = ((cn - an) * (e - ce) + (ae - ce) * (n - cn)) / det;
      const l3 = 1 - l1 - l2;
      if (l1 < -1e-6 || l2 < -1e-6 || l3 < -1e-6) continue;
      const h = l1 * ah + l2 * bh + l3 * ch;
      if (h > best) {
        best = h;
        this.found = what;
      }
    }
    return best;
  }
}

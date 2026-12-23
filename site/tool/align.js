// How two lands fit together. Columns are 4 µm wide and shifts are counted from the middle of each land.

/** Width of a column in mm. */
export const COLUMN = 0.004;
/** Farthest apart two ridges can be and still count as one line, in columns. It is 12 µm. */
const MEETS = 3;

/** The middle of the land, as a column of its scan. */
export const middle = ({ edges: [a, b] }) => (a + b) / 2;

/**
 * Correlation of two line patterns when the second slides by a number of columns. At whole columns it is
 * the number that compare.rs gives, so the live number can reach the reported best.
 */
export function agreement(a, b, shift) {
  const start = Math.trunc((a.length - b.length) / 2),
    at = (s) => {
      let sum = 0;
      for (let i = Math.max(0, s), n = Math.min(a.length, b.length + s); i < n; i++) sum += a[i] * b[i - s];
      return sum;
    },
    low = Math.floor(shift),
    share = shift - low;
  return at(start + low) * (1 - share) + (share ? at(start + low + 1) * share : 0);
}

/* running mean over 2h + 1 places. The ends use fewer */
function mean(v, h) {
  const n = v.length,
    out = new Float64Array(n);
  let sum = 0;
  for (let i = -h; i < n; i++) {
    if (i + h < n) sum += v[i + h];
    if (i - h - 1 >= 0) sum -= v[i - h - 1];
    if (i >= 0) out[i] = sum;
  }
  return out;
}
/* three running means are close to a bell curve. Places without a value are left out */
function blur(v, h) {
  let sum = Float64Array.from(v, (x) => (x === x ? x : 0)),
    weight = Float64Array.from(v, (x) => (x === x ? 1 : 0));
  for (let i = 0; i < 3; i++) {
    sum = mean(sum, h);
    weight = mean(weight, h);
  }
  return sum.map((x, i) => (weight[i] > 1e-6 ? x / weight[i] : NaN));
}

/**
 * The height profile of a land, averaged over rows from..to: heights in µm less anything wider than about a
 * tenth of a millimeter. One value for each column of the scan.
 */
export function profile({ z, rows, cols }, from, to) {
  const line = new Float64Array(cols),
    [a, b] = [Math.max(0, Math.floor(from)), Math.min(rows, Math.ceil(to))];
  for (let x = 0; x < cols; x++) {
    let sum = 0,
      n = 0;
    for (let r = a; r < b; r++) {
      const v = z[r * cols + x];
      if (v === v) {
        sum += v;
        n++;
      }
    }
    line[x] = n ? sum / n : NaN;
  }
  const fine = blur(line, 1),
    broad = blur(line, 27);
  return fine.map((v, x) => Math.max(-6, Math.min(6, v - broad[x])));
}

/** The ridges of a profile between two columns: places that stand clear of the valleys on both sides. */
export function ridges(p, from, to) {
  let sum = 0,
    n = 0;
  for (let i = from; i <= to; i++)
    if (p[i] === p[i]) {
      sum += p[i] ** 2;
      n++;
    }
  const clear = 0.35 * Math.sqrt(sum / (n || 1)),
    found = [];
  let top = from,
    valley = from,
    climbing = false;
  for (let i = from; i <= to; i++) {
    if (!(p[i] === p[i])) continue;
    if (climbing) {
      if (p[i] > p[top]) top = i;
      else if (p[top] - p[i] > clear) {
        /* between columns: the top of the parabola through three places */
        const [a, b, c] = [p[top - 1], p[top], p[top + 1]],
          bend = a - 2 * b + c;
        found.push({ at: top + (bend < 0 ? (a - c) / (2 * bend) : 0), high: b });
        climbing = false;
        valley = i;
      }
    } else if (p[i] < p[valley] || !(p[valley] === p[valley])) valley = i;
    else if (p[i] - p[valley] > clear) {
      climbing = true;
      top = i;
    }
  }
  return found;
}

/**
 * How well two profiles agree around each column of the first, from -1 to 1. `slide` is the column of the
 * second that lies on column 0 of the first.
 */
export function nearby(p, q, slide) {
  const n = p.length,
    [xy, xx, yy] = [new Float64Array(n), new Float64Array(n), new Float64Array(n)];
  for (let i = 0; i < n; i++) {
    const at = i + slide,
      j = Math.floor(at),
      v = q[j] + (at - j) * (q[j + 1] - q[j]),
      u = p[i];
    if (u !== u || v !== v) continue;
    xy[i] = u * v;
    xx[i] = u * u;
    yy[i] = v * v;
  }
  const [a, b, c] = [xy, xx, yy].map((v) => mean(mean(v, 11), 11));
  /* flat stretches have nothing to agree on, so a little is added to the bottom */
  return a.map((v, i) => v / Math.sqrt((b[i] + 12) * (c[i] + 12)));
}

/** Pairs of ridges that continue each other: closest to one another, close enough, and alike around them. */
export function meeting(first, second, slide, alike) {
  const from = second.map((r) => r.at - slide),
    nearest = (list, x) =>
      list.reduce((best, v, i) => (Math.abs(v - x) < Math.abs(list[best] - x) ? i : best), 0),
    tops = first.map((r) => r.at);
  if (!tops.length || !from.length) return [];
  return tops.flatMap((x, i) => {
    const j = nearest(from, x);
    return Math.abs(from[j] - x) <= MEETS && nearest(tops, from[j]) === i && alike[Math.round(x)] > 0.4
      ? [[i, j]]
      : [];
  });
}

/** An angle or a difference of angles, brought into -π..π. */
export const wrap = (v) => v - 2 * Math.PI * Math.round(v / (2 * Math.PI));

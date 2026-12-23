// The comparison microscope: two bullets on one axis that meet at a hairline, the first above it and the
// second below, as if one bullet were made of both. This file draws them, moves them and shows how well
// their lines fit. What the panel beside it holds is in bench.js.
import { MV, MF } from "./shaders.js";
import { COLUMN, agreement, meeting, middle, nearby, profile, ridges, wrap } from "./align.js";

const TAU = 2 * Math.PI,
  /* the bullet of a 9 mm gun in millimeters: land and groove radius, and how far it reaches from the hairline toward the nose and the base */
  LAND = 4.32,
  GROOVE = 4.6,
  LENGTH = [
    [3.6, 10],
    [4.4, 5],
  ],
  FOV = 0.3,
  COPPER = [0.92, 0.42, 0.235],
  FIRST = [0.39, 0.6, 1],
  SECOND = [1, 0.6, 0.2],
  /* rows on each side of the hairline that the cues look at, 0.25 mm */
  LOOK = 24,
  VIEWS = {
    close: { near: 1, yaw: 0, pitch: 0 },
    angle: { near: 1, yaw: 0.5, pitch: -0.92 },
    whole: { near: 0, yaw: 0, pitch: 0.12 },
  },
  /* the share of each scan that is below the hairline at first */
  START = [0.25, 0.72],
  mix = (a, b, t) => a + (b - a) * t,
  smooth = (a, b, x) => {
    const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  },
  low = (h) => 4 * Math.asinh(h / 4);

export function microscope({
  gl,
  X,
  program,
  mesh,
  mul,
  run,
  dip,
  hurry,
  cloud,
  none,
  target,
  redraw,
  onMove,
}) {
  const $ = (i) => document.getElementById(i),
    ink = $("ink"),
    pen = ink.getContext("2d"),
    P = gl && program(MV, MF, ["p", "n", "t", "q"]),
    grid = (a, b) => gl && mesh(a, b, (i, j) => [i / a, j / b, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
    fine = grid(560, 60),
    coarse = grid(120, 44),
    edge = grid(560, 1),
    m = {
      on: false,
      busy: false,
      /* the two bullets, how far each is turned, and the share of its scan below the hairline */
      side: [null, null],
      turn: [0, 0],
      cut: [...START],
      fit: null,
      /* 1 is close up, 0 is the whole bullets */
      near: 1,
      yaw: 0,
      pitch: 0,
      /* 0 is one above the other, 1 is side by side */
      roll: 0,
      apart: 0,
      cues: 1,
      together: false,
      hand: 1,
      light: -1.12,
      tall: 6,
      sees: "close",
    };
  let V = null,
    cue = null;

  /* ---- the two bullets ---- */
  const slots = () => Math.max(...m.side.map((s) => (s.lands.length > 3 ? s.lands.length : 6))),
    sec = () => TAU / slots(),
    size = () => m.side[0].k,
    radius = () => LAND * size(),
    reach = (s, l) => s.lands[l].rows * s.lands[l].row,
    /* the land that faces the viewer, and how far its middle is from the center, in columns to the right */
    facing = (i) => {
      const n = slots(),
        l = ((Math.round(-m.turn[i] / sec()) % n) + n) % n;
      return { l, off: (wrap(m.turn[i] + l * sec()) * radius()) / COLUMN };
    },
    /* the turn that brings a land to the center, close to where the bullet is now */
    turnTo = (i, l, off = 0) => {
      const to = -l * sec() + (off * COLUMN) / radius();
      return m.turn[i] + wrap(to - m.turn[i]);
    },
    same = () => m.fit && m.fit.best,
    /* the land of the second bullet that fits a land of the first: at the best rotation, or else the best of all */
    partner = (l) => {
      const { best, fits } = m.fit;
      if (best) return (l + best.rotation) % fits.length;
      return fits[l] ? fits[l].reduce((x, f, i) => (f[0] > fits[l][x][0] ? i : x), 0) : 0;
    };

  /* heights and what share was measured, with smaller copies for a view from afar. Lost points take the height of their neighbor */
  function texture(s) {
    const cols = Math.max(...s.lands.map((l) => l.cols)),
      rows = Math.max(...s.lands.map((l) => l.rows)),
      n = s.lands.length,
      levels = 1 + Math.floor(Math.log2(Math.max(cols, rows))),
      t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, t);
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, levels, gl.RG16F, cols, rows, n);
    s.lands.forEach((land, l) => {
      let w = cols,
        h = rows,
        d = new Float32Array(w * h * 2);
      for (let r = 0; r < h; r++) {
        const row = Math.min(r, land.rows - 1) * land.cols;
        let last = NaN,
          first = -1;
        for (let c = 0; c < w; c++) {
          const v = c < land.cols ? land.z[row + c] : NaN,
            i = (r * w + c) * 2;
          if (v === v) {
            if (first < 0) {
              first = c;
              for (let k = 0; k < c; k++) d[(r * w + k) * 2] = v;
            }
            last = v;
          }
          d[i] = last === last ? last : 0;
          d[i + 1] = v === v ? 1 : 0;
        }
      }
      d = calmed(d, w, h);
      for (let level = 0; level < levels; level++) {
        gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, level, 0, 0, l, w, h, 1, gl.RG, gl.FLOAT, d);
        const [w2, h2] = [Math.max(1, w >> 1), Math.max(1, h >> 1)],
          e = new Float32Array(w2 * h2 * 2),
          [dx, dy] = [w > 1 ? 1 : 0, h > 1 ? 1 : 0];
        for (let r = 0; r < h2; r++)
          for (let c = 0; c < w2; c++)
            for (let k = 0; k < 2; k++) {
              const at = (y, x) => d[(y * w + x) * 2 + k],
                [y, x] = [r * (1 + dy), c * (1 + dx)];
              e[(r * w2 + c) * 2 + k] = (at(y, x) + at(y, x + dx) + at(y + dy, x) + at(y + dy, x + dx)) / 4;
            }
        [w, h, d] = [w2, h2, e];
      }
    });
    for (const [k, v] of [
      [gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR],
      [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
      [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE],
      [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
    ])
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, k, v);
    return { t, dims: [cols, rows] };
  }
  /* each place takes a share from the rows beside it, because lines run along the rows and noise does not */
  function calmed(d, w, h) {
    const out = new Float32Array(d.length),
      share = [1, 0.92, 0.73, 0.49, 0.28, 0.14];
    for (let r = 0; r < h; r++)
      for (let c = 0; c < w; c++) {
        let sum = 0,
          n = 0;
        for (let k = -5; k <= 5; k++) {
          const y = Math.max(0, Math.min(h - 1, r + k)),
            i = (y * w + c) * 2,
            q = share[Math.abs(k)] * (d[i + 1] + 0.02);
          sum += q * d[i];
          n += q;
        }
        const i = (r * w + c) * 2;
        out[i] = sum / n;
        out[i + 1] = d[i + 1];
      }
    return out;
  }
  function place(i, s) {
    const old = m.side[i];
    m.side[i] = s;
    if (gl && !s.tex) s.tex = texture(s);
    if (old && old !== s && !m.side.includes(old)) forget(old);
    cue = null;
  }
  function forget(s) {
    if (s.tex) gl.deleteTexture(s.tex.t);
    s.tex = null;
  }

  /* ---- how the lines fit where the two bullets meet ---- */
  function reckon() {
    const [a, b] = m.side,
      A = facing(0),
      B = facing(1),
      x = a.lands[A.l],
      y = b.lands[B.l];
    if (!x || !y || !m.fit) return (cue = { l: A.l, m: B.l, empty: true, shift: B.off - A.off });
    const rows = [Math.round(m.cut[0] * x.rows), Math.round(m.cut[1] * y.rows)],
      key = [A.l, B.l, ...rows].join(),
      shift = B.off - A.off;
    if (cue?.key !== key) {
      const p = profile(x, rows[0], rows[0] + LOOK),
        q = profile(y, rows[1] - LOOK, rows[1]),
        inside = ({ edges: [l, r] }) => [Math.max(2, Math.round(l) + 30), Math.round(r) - 30];
      cue = { key, l: A.l, m: B.l, p, q, tops: [ridges(p, ...inside(x)), ridges(q, ...inside(y))] };
    }
    if (cue.shift !== shift) {
      const [best, at] = m.fit.fits[A.l][B.l];
      cue.slide = middle(y) - middle(x) - shift;
      cue.alike = nearby(cue.p, cue.q, cue.slide);
      cue.meets = meeting(cue.tops[0], cue.tops[1], cue.slide, cue.alike);
      Object.assign(cue, {
        shift,
        agree: agreement(a.lines[A.l], b.lines[B.l], shift),
        best,
        at,
        away: at - shift,
        fits: partner(A.l) === B.l,
      });
    }
    return cue;
  }

  /* ---- drawing ---- */
  const nrm = (a) => {
      const k = Math.hypot(...a);
      return a.map((v) => v / k);
    },
    cr = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
    dt = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  function look(F) {
    const { W, Y, x1, y0, y1, off, asp } = F,
      k = size(),
      near = m.near,
      [c, s] = [Math.cos((m.roll * Math.PI) / 2), Math.sin((m.roll * Math.PI) / 2)],
      wide =
        Math.max(...m.side.map((s) => Math.max(...s.lands.map((l) => l.edges[1] - l.edges[0])))) * COLUMN,
      tn = Math.tan(FOV / 2),
      /* how far away a box of this size fills the free part of the screen */
      from = (w, h) => {
        const [x, y] = [Math.abs(w * c) + Math.abs(h * s), Math.abs(h * c) + Math.abs(w * s)];
        return Math.max(x / (2 * tn * asp * (x1 / W)), y / (2 * tn * ((y1 - y0) / Y)));
      },
      dist =
        Math.exp(
          mix(
            Math.log(from(GROOVE * 2.5 * k, 17.4 + 2 * m.apart)),
            Math.log(from(wide * 1.16, m.sees === "angle" ? 1.05 : 1.3)),
            near,
          ),
        ) *
        2 ** ((30 - $("zoom2").value) / 26),
      A = [0, mix(2.5, m.sees === "angle" ? 0.03 : -0.02, near), radius() * near],
      dir = [Math.sin(m.yaw) * Math.cos(m.pitch), Math.sin(m.pitch), Math.cos(m.yaw) * Math.cos(m.pitch)],
      E = A.map((v, i) => v + dir[i] * dist),
      f = nrm(A.map((v, i) => v - E[i])),
      s0 = nrm(cr(f, [0, 1, 0])),
      u0 = cr(s0, f),
      S = s0.map((v, i) => v * c - u0[i] * s),
      U = u0.map((v, i) => v * c + s0[i] * s),
      q = 1 / tn,
      nr = dist * 0.06,
      fr = dist + 60,
      M = mul(
        new Float32Array([
          q / asp,
          0,
          0,
          0,
          0,
          q,
          0,
          0,
          -off[0],
          -off[1],
          (fr + nr) / (nr - fr),
          -1,
          0,
          0,
          (2 * fr * nr) / (nr - fr),
          0,
        ]),
        new Float32Array([
          S[0],
          U[0],
          -f[0],
          0,
          S[1],
          U[1],
          -f[1],
          0,
          S[2],
          U[2],
          -f[2],
          0,
          -dt(S, E),
          -dt(U, E),
          dt(f, E),
          1,
        ]),
      );
    return { ...F, M, E, f, S, U, dist, tn, q, c, s, mm: (2 * tn * (dist - radius() * (1 - near))) / Y };
  }
  /* a place on the stage in pixels of the page */
  const project = ([x, y, z]) => {
      const { M, W, Y } = V,
        w = M[3] * x + M[7] * y + M[11] * z + M[15];
      return [
        (((M[0] * x + M[4] * y + M[8] * z + M[12]) / w + 1) / 2) * W,
        ((1 - (M[1] * x + M[5] * y + M[9] * z + M[13]) / w) / 2) * Y,
      ];
    },
    /* a place on the surface, by its angle and its distance from the hairline */
    on = (angle, y, height = 0) => {
      const r = radius() + (height * m.tall) / 1000 + 0.004 * V.dist * 0.4;
      return [r * Math.sin(angle), y, r * Math.cos(angle)];
    },
    /* mm of picture for each mm of scan, so whole bullets show their marks along the whole land */
    stretch = (i, l) => {
      const s = m.side[i],
        full = reach(s, l) * (i ? m.cut[1] : 1 - m.cut[0]);
      return mix((LENGTH[i][0] * (i ? 1 : 0.95)) / full, 1, smooth(0, 1, m.near));
    };

  function draw(F) {
    V = look(F);
    const { w, h, M, E, f, S, U, tn, asp, off, q } = V,
      c = reckon(),
      k = size(),
      n = slots();
    gl.bindFramebuffer(gl.FRAMEBUFFER, target().f);
    gl.viewport(0, 0, w, h);
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    X.bg.use();
    X.bg.set({ off, f, s: S.map((v) => v * tn * asp), u: U.map((v) => v * tn) });
    gl.bindVertexArray(none);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    /* the room behind counts as in focus. It has nothing to blur, and the outline of a bullet stays clean */
    gl.colorMask(false, false, false, true);
    gl.clearColor(0, 0, 0, V.dist);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.colorMask(true, true, true, true);
    gl.enable(gl.DEPTH_TEST);
    P.use();
    P.set({
      V: M,
      E,
      H: { unit: 0 },
      col: COPPER,
      rl: LAND * k,
      rg: GROOVE * k,
      sec: sec(),
      tall: m.tall,
      apart: m.apart / 2,
      /* side by side, the light comes from the top of the picture as before */
      ray: [mix(m.light, -m.light, m.roll), 0.12],
      dim: 1,
    });
    for (const i of [0, 1]) {
      const s = m.side[i],
        side = i ? -1 : 1,
        blank = { cols: 640, edges: [60, 540], rows: 64, row: 0.0103 },
        ends = ({ edges: [a, b], cols }) => [Math.max(0, a - 8), Math.min(cols - 1, b + 8)];
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, s.tex.t);
      P.set({
        side,
        /* the lines of a land lean with the rifling. Close up they are stood upright, as an examiner tilts a bullet to do */
        lean: s.lean * (1 - smooth(0, 1, m.near)),
        top: LENGTH[i][0],
        end: LENGTH[i][1],
        mine: (i ? SECOND : FIRST).map((v) => v * 0.9),
        dims: s.tex.dims,
      });
      for (let l = 0; l < n; l++) {
        const at = wrap(m.turn[i] + l * sec()),
          far = Math.abs(at) > (m.near > 0.98 && !m.pitch ? 1.5 : 2.2);
        if (far) continue;
        const land = s.lands[l] ?? blank,
          after = s.lands[(l + 1) % n] ?? blank,
          has = s.lands[l] ? l : -1,
          close = Math.abs(at) < sec() * 0.8;
        P.set({
          at,
          stretch: stretch(i, s.lands[l] ? l : 0),
          land: [has, ...ends(land), middle(land)],
          next: [s.lands[(l + 1) % n] ? (l + 1) % n : -1, ...ends(after), middle(after)],
          scan: [land.rows, land.cols, m.cut[i] * land.rows, land.row],
          glow: 0,
          wall: 0,
        });
        const g = close ? fine : coarse;
        gl.bindVertexArray(g.o);
        gl.drawElements(gl.TRIANGLES, g.n, gl.UNSIGNED_INT, 0);
        if (close) {
          P.set({ wall: 1 });
          gl.bindVertexArray(edge.o);
          gl.drawElements(gl.TRIANGLES, edge.n, gl.UNSIGNED_INT, 0);
        }
      }
    }
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, null);
    shine(lights(c), [q / asp, q], [w, h]);
    write(c);
    return [V.dist - radius() * (1 - m.near), mix(0.03, 0.05, m.near) * h * 0.5];
  }

  /* lines of light: the hairline, colored by how well the marks agree there, and threads along ridges that meet */
  function lights(c) {
    const N = [],
      line = (a, b, w, [r, g, z], alpha) =>
        N.push(...b, w, b[0] - a[0], b[1] - a[1], b[2] - a[2], 0.25, r, g, z, alpha),
      show = m.cues * (1 - Math.min(1, m.apart)),
      thin = V.dist * 0.0009,
      A = m.side[0].lands[c.l],
      r = radius(),
      gold = [3.4, 2.1, 0.75],
      cold = [0.16, 0.2, 0.28];
    if (m.apart > 1.5) return N;
    if (c.empty || m.near < 0.5) {
      /* around the whole bullets: one arc for each pair of lands */
      const fade = 1 - smooth(0.2, 0.6, m.near);
      for (let l = 0; l < slots() && !c.empty; l++) {
        const at = wrap(m.turn[0] + l * sec());
        if (Math.abs(at) > 1.7 || !m.side[0].lands[l]) continue;
        const best = pairAt(l),
          half = (m.side[0].lands[l].edges[1] - m.side[0].lands[l].edges[0]) / 2,
          t = best ? smooth(0.4, 0.85, best.agree) : 0;
        for (let i = 0; i < 24; i++) {
          const f = (j) => on(at + (((j / 24) * 2 - 1) * half * COLUMN) / r, 0, 20);
          line(
            f(i),
            f(i + 1),
            thin * 1.6,
            gold.map((v, j) => mix(cold[j], v, show ? t : 0)),
            fade * (1 - m.apart / 1.5),
          );
        }
      }
      if (c.empty || m.near < 0.2) return N;
    }
    const at = wrap(m.turn[0] + c.l * sec()),
      mid = middle(A),
      angle = (x) => at + ((x - mid) * COLUMN) / r,
      [from, to] = [Math.max(0, A.edges[0] - 8), Math.min(A.cols - 1, A.edges[1] + 8)],
      fade = smooth(0.5, 0.9, m.near) * (1 - m.apart / 1.5),
      row = [Math.round(m.cut[0] * A.rows), Math.round(m.cut[1] * m.side[1].lands[c.m].rows)],
      real = (s, l, x, k) => {
        const land = s.lands[l],
          v = land.z[Math.min(land.rows - 1, Math.max(0, k)) * land.cols + Math.round(x)];
        return v === v && v !== undefined ? low(v) : 0;
      },
      high = (x) => Math.max(real(m.side[0], c.l, x, row[0]), real(m.side[1], c.m, x + c.slide, row[1] - 1));
    for (let x = from; x < to; x += 5) {
      const t = show ? smooth(0.15, 0.85, c.alike[Math.min(x + 2, A.cols - 1)] || 0) * show : 0.18;
      line(
        on(angle(x), 0, high(x) + 1),
        on(angle(Math.min(x + 5, to)), 0, high(Math.min(x + 5, to)) + 1),
        thin * (1 + 0.5 * t),
        gold.map((v, j) => mix(cold[j], v, t)),
        fade,
      );
    }
    if (show < 0.02) return N;
    const joined = [new Set(c.meets.map((p) => p[0])), new Set(c.meets.map((p) => p[1]))],
      along = (i, x, k) => {
        const s = m.side[i],
          l = i ? c.m : c.l;
        return real(s, l, x, row[i] + (i ? -1 : 1) * Math.round(k / (s.lands[l].row * 1)));
      },
      thread = (i, x, length, w, color, alpha, gap = 0) => {
        const steps = 16,
          X0 = i ? x - c.slide : x,
          p = (j) => {
            const y = gap + ((length - gap) * j) / steps;
            return on(angle(X0), (i ? -1 : 1) * y, along(i, x, y) + 1.2);
          };
        for (let j = 0; j < steps; j++) line(p(j), p(j + 1), w, color, alpha * (1 - j / steps) ** 1.4);
      };
    for (const [i, j] of c.meets) {
      const s = Math.min(1, c.alike[Math.round(c.tops[0][i].at)]) * show * fade;
      thread(0, c.tops[0][i].at, 0.17, thin * 2.2, gold, s);
      thread(1, c.tops[1][j].at, 0.17, thin * 2.2, gold, s);
    }
    for (const i of [0, 1])
      c.tops[i].forEach((t, j) => {
        if (!joined[i].has(j))
          thread(
            i,
            t.at,
            0.06,
            thin * 1.8,
            (i ? SECOND : FIRST).map((v) => v * 1.6),
            show * fade,
            0.012,
          );
      });
    return N;
  }
  function shine(N, pr, res) {
    if (!N.length) return;
    gl.enable(gl.BLEND);
    gl.depthMask(false);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.blendEquationSeparate(gl.FUNC_ADD, gl.MIN);
    X.dots.use();
    X.dots.set({ V: V.M, pr, res, time: 0 });
    gl.bindVertexArray(cloud.o);
    gl.bindBuffer(gl.ARRAY_BUFFER, cloud.v);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(N), gl.DYNAMIC_DRAW);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, N.length / 12);
    gl.blendEquation(gl.FUNC_ADD);
    gl.disable(gl.BLEND);
    gl.depthMask(true);
  }

  /* the land of the second bullet that lies across from a land of the first, and how well the two can agree. It counts less the farther apart they are */
  function pairAt(l) {
    const [a, b] = m.side,
      at = m.turn[0] + l * sec(),
      n = slots(),
      j = ((Math.round((at - m.turn[1]) / sec()) % n) + n) % n;
    if (!a.lands[l] || !b.lands[j]) return null;
    const apart = Math.abs(wrap(m.turn[1] + j * sec() - at)) / sec();
    return { m: j, agree: m.fit.fits[l][j][0] * (1 - smooth(0.06, 0.3, apart)) };
  }

  /* ---- words and curves over the picture ---- */
  function write(c) {
    const { W, Y, x1, y0, y1 } = V,
      d = Math.min(devicePixelRatio || 1, 2),
      flat = m.near > 0.97 && Math.abs(m.yaw) + Math.abs(m.pitch) < 0.02 && (m.roll < 0.01 || m.roll > 0.99);
    if (ink.width !== Math.round(W * d) || ink.height !== Math.round(Y * d)) {
      ink.width = Math.round(W * d);
      ink.height = Math.round(Y * d);
    }
    pen.setTransform(d, 0, 0, d, 0, 0);
    pen.clearRect(0, 0, W, Y);
    const box = [0, y0, x1, y1];
    labels(c, box);
    if (flat && !c.empty && !m.apart) curves(c, box);
    onMove?.(c);
  }
  const names = [$("la"), $("lb")],
    guide = $("guide");
  function labels(c, [x0, y0, x1, y1]) {
    const A = m.side[0].lands[c.l],
      half = ((A ? A.edges[1] - A.edges[0] : 480) / 2 + 8) * COLUMN,
      close = m.near > 0.5,
      rolled = m.roll > 0.5,
      wide = close ? half / radius() : 1.52,
      /* close up the names stand past the ends of the scans, so they cover nothing. Beside whole bullets there is room at the hairline */
      far = (i) => {
        const s = m.side[i],
          l = i ? c.m : c.l;
        return close && s.lands[l] ? reach(s, l) * (i ? -m.cut[1] : 1 - m.cut[0]) : 0;
      },
      put = (e, [x, y]) => {
        const [w, h] = [e.offsetWidth, e.offsetHeight],
          left = Math.max(x0 + 10, Math.min(x1 - w - 10, x)),
          /* the title is in the way at the top left */
          top = left < V.B[0].right ? Math.max(y0, V.B[0].bottom) : y0;
        e.style.transform = `translate(${Math.round(left)}px,${Math.round(Math.max(top + 6, Math.min(y1 - h - 6, y)))}px)`;
      },
      still = m.roll < 0.02 || m.roll > 0.98,
      /* a phone has room for short names only */
      tight = x1 - x0 < 560;
    names.forEach((e, i) => {
      const s = m.side[i],
        land = i ? c.m : c.l,
        text =
          close && s.lands[land] ? (tight ? "Land " : `${s.name}, land `) + (land + 1) : tight ? "" : s.name;
      if (e.lastChild.textContent !== text) e.lastChild.textContent = text;
      const [w, h] = [e.offsetWidth, e.offsetHeight],
        [x, y] = project(on((rolled ? 1 : -1) * wide, far(i))),
        gap = close ? 8 : 16;
      put(
        e,
        rolled
          ? [i ? x + gap : x - gap - w, close ? y : y - h - 14]
          : [close ? x : x - w - 20, i ? y + gap : y - gap - h],
      );
      e.style.opacity = still ? 1 : 0;
    });
    /* the hint stands past the end of the first scan, away from its name */
    const [w, h] = [guide.offsetWidth, guide.offsetHeight],
      [x, y] = project(on((rolled ? -1 : 1) * wide, far(0)));
    put(guide, rolled ? [x - w - 8, y - h] : [Math.min(x, x1 - 10) - w, y - h - 6]);
    guide.style.opacity = still ? 1 : 0;
    if (close || m.apart || !still) return;
    /* the numbers of the lands that lie across from each other */
    pen.font = "600 14px Inter,Arial,sans-serif";
    pen.textAlign = "center";
    pen.textBaseline = "middle";
    pen.shadowColor = "#000";
    pen.shadowBlur = 5;
    for (let l = 0; l < slots(); l++) {
      const at = wrap(m.turn[0] + l * sec()),
        pair = Math.abs(at) < 1.25 && m.fit && pairAt(l);
      if (!pair) continue;
      for (const [text, side, color] of [
        [`A${l + 1}`, 1, "#cfe0f5"],
        [`B${pair.m + 1}`, -1, "#ffd596"],
      ]) {
        const [px, py] = project(on(at, side * 0.62));
        pen.fillStyle = color;
        pen.fillText(text, px, py);
      }
    }
    pen.shadowBlur = 0;
    pen.textBaseline = "alphabetic";
  }
  /* both height profiles at the scale of the picture, each peak right under its ridge */
  function curves(c, [x0, y0, x1, y1]) {
    const A = m.side[0].lands[c.l],
      B = m.side[1].lands[c.m],
      at = wrap(m.turn[0] + c.l * sec()),
      mid = middle(A),
      r = radius(),
      rolled = m.roll > 0.5,
      px = (x) => project(on(at + ((x - mid) * COLUMN) / r, 0))[rolled ? 1 : 0],
      free = rolled ? x1 : y1,
      [hx, hy] = project(on(0, 0)),
      room = Math.min(74, (free - (rolled ? hx : hy)) * 0.3),
      base = free - room * 0.62 - 14,
      up = room / 9,
      side = [
        [c.p, (x) => x, "#a4c6ec"],
        [c.q, (x) => x + c.slide, "#f0b866"],
      ],
      [from, to] = [A.edges[0] + 24, A.edges[1] - 24],
      dot = (along, v) => (rolled ? [base - v * up, along] : [along, base - v * up]);
    if (room < 24) return;
    /* a dark band behind the curves */
    const band = rolled
      ? pen.createLinearGradient(base - room * 1.5, 0, base - room * 0.2, 0)
      : pen.createLinearGradient(0, base - room * 1.5, 0, base - room * 0.2);
    band.addColorStop(0, "#050b1400");
    band.addColorStop(1, "#050b1490");
    pen.fillStyle = band;
    if (rolled) pen.fillRect(base - room * 1.5, y0, x1 - base + room * 1.5, y1 - y0);
    else pen.fillRect(x0, base - room * 1.5, x1 - x0, y1 - base + room * 1.5);
    /* where the marks agree, the space between the curves is filled */
    if (m.cues > 0.5) {
      pen.fillStyle = "#f2c878";
      for (let x = from; x < to; x += 3) {
        const t = smooth(0.35, 0.9, c.alike[x] || 0);
        if (t < 0.02) continue;
        const v = c.q[Math.round(x + c.slide)],
          u = c.p[x];
        if (u !== u || v !== v || v === undefined) continue;
        pen.globalAlpha = 0.34 * t;
        const [a, b] = [dot(px(x), Math.max(u, v)), dot(px(x + 3), Math.min(u, v))];
        pen.fillRect(
          Math.min(a[0], b[0]),
          Math.min(a[1], b[1]),
          Math.abs(b[0] - a[0]) + 0.6,
          Math.abs(b[1] - a[1]) + 0.6,
        );
      }
      pen.globalAlpha = 1;
    }
    pen.lineWidth = 1.6;
    pen.lineJoin = "round";
    for (const [p, column, color] of side) {
      pen.strokeStyle = color;
      pen.beginPath();
      let down = false;
      for (let x = from; x <= to; x += 1.5) {
        const j = column(x);
        if (p === c.q && (j < B.edges[0] + 24 || j > B.edges[1] - 24)) continue;
        const i = Math.floor(j),
          v = p[i] + (j - i) * (p[i + 1] - p[i]);
        if (v === v) {
          const [a, b] = dot(px(x), v);
          down ? pen.lineTo(a, b) : pen.moveTo(a, b);
          down = true;
        } else down = false;
      }
      pen.stroke();
    }
    /* a bar for scale */
    const bar = V.mm < 0.0012 ? 0.1 : 0.2,
      long = bar / V.mm,
      [bx, by] = rolled ? [x0 + 22, y1 - 22] : [x1 - 22 - long, base - room * 0.62];
    pen.fillStyle = "#f4f1ea";
    pen.fillRect(bx, by, long, 2);
    pen.font = "600 12px Inter,Arial,sans-serif";
    pen.textAlign = "center";
    pen.shadowColor = "#000";
    pen.shadowBlur = 4;
    pen.fillText(`${bar} mm`, bx + long / 2, by - 6);
    pen.shadowBlur = 0;
  }

  /* ---- moving ---- */
  const ease = (t) => t * t * (3 - 2 * t);
  /* runs one movement at a time. Anything new ends the one before it at once */
  let latest = 0;
  async function play(ms, f) {
    const me = ++latest;
    let done = 0;
    await run(ms, (p) => {
      if (me !== latest) return;
      done = p;
      f(ease(p), p);
    });
    return me === latest && done === 1;
  }
  const glide = (to, ms) => {
    const from = Object.fromEntries(Object.keys(to).map((k) => [k, Array.isArray(m[k]) ? [...m[k]] : m[k]]));
    return play(ms, (e) => {
      for (const k in to)
        m[k] = Array.isArray(to[k]) ? to[k].map((v, i) => mix(from[k][i], v, e)) : mix(from[k], to[k], e);
    });
  };
  /* turns the second bullet so that its lines meet those of the first */
  function lineUp(ms = 1100) {
    const { l } = facing(0);
    return goto(l, ms);
  }
  /* brings a land of the first bullet to the front, with its partner lined up under it */
  function goto(l, ms = 900, j = partner(l)) {
    if (!m.fit) return;
    const shift = m.fit.fits[l]?.[j]?.[1] ?? 0;
    return glide({ turn: [turnTo(0, l), turnTo(1, j, shift)] }, ms);
  }
  function view(name, ms = 1300) {
    m.sees = name;
    const { near, yaw, pitch } = VIEWS[name],
      from = +$("zoom2").value,
      a = { near: m.near, yaw: m.yaw, pitch: m.pitch };
    return play(ms, (e) => {
      m.near = mix(a.near, near, e);
      m.yaw = mix(a.yaw, yaw, e);
      m.pitch = mix(a.pitch, pitch, e);
      $("zoom2").value = mix(from, 30, e);
    });
  }
  const roll = (to) => glide({ roll: to }, 900);
  /* the two bullets come together, the view goes in to where they meet, and the second turns until its lines fit */
  async function enter(l, show) {
    m.busy = true;
    const j = partner(l),
      shift = m.fit.fits[l]?.[j]?.[1] ?? 0;
    await dip(() => {
      m.sees = "close";
      Object.assign(m, { on: true, near: 0, yaw: -0.5, pitch: 0.2, apart: 6, cues: 0, cut: [...START] });
      m.turn = [turnTo(0, l) - 0.5, turnTo(1, j, shift) + 0.9];
      $("zoom2").value = 30;
      show();
    });
    await glide(
      { apart: 0, yaw: 0, pitch: VIEWS.whole.pitch, turn: [turnTo(0, l), turnTo(1, j, shift) + 0.3] },
      1500,
    );
    await glide({ near: 1, pitch: 0, turn: [turnTo(0, l), turnTo(1, j, shift) + 0.05] }, 1700);
    await goto(l, 900);
    m.busy = false;
    await glide({ cues: 1 }, 500);
  }
  /* small steps, in mm across or along the bullet */
  function nudge(i, across, along) {
    const both = m.together ? [0, 1] : [i];
    for (const s of both) {
      m.turn[s] += across / radius();
      const length =
        reach(m.side[s], Math.min(facing(s).l, m.side[s].lands.length - 1)) * (m.near > 0.5 ? 1 : 8);
      m.cut[s] = Math.max(s ? 0.2 : 0.02, Math.min(s ? 0.98 : 0.8, m.cut[s] - along / length));
    }
    m.hand = i;
    redraw();
  }
  /* lets go of a bullet: close to the best place it slides the rest of the way */
  async function settle() {
    if (m.near < 0.5 && m.hand === 1 && m.fit && m.cues && !m.together) {
      const l = facing(0).l,
        best = pairAt(l),
        lies = m.turn[0] + l * sec();
      if (!best) return;
      const to = lies - best.m * sec() + (m.fit.fits[l][best.m][1] * COLUMN) / radius() - l * sec();
      return glide({ turn: [m.turn[0], m.turn[1] + wrap(to + l * sec() - m.turn[1])] }, 350);
    }
    const c = cue && !cue.empty && reckon();
    if (
      !c ||
      !c.fits ||
      !m.cues ||
      m.near < 0.5 ||
      m.together ||
      Math.abs(c.away) > 6 ||
      Math.abs(c.away) < 0.05
    )
      return;
    const i = m.hand,
      to = [...m.turn];
    to[i] += ((i ? 1 : -1) * c.away * COLUMN) / radius();
    await glide({ turn: to }, 260);
  }

  {
    /* one finger or the left button moves a bullet. Shift, the right button or two fingers turn the view */
    const c = $("gl"),
      touch = new Map();
    let grab = null;
    const span = () => {
        const [a, b] = [...touch.values()];
        return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, Math.hypot(a[0] - b[0], a[1] - b[1])];
      },
      start = (e) => {
        if (!m.on || !V) return;
        e.stopImmediatePropagation();
        if (m.busy) return hurry();
        latest++;
        touch.set(e.pointerId, [e.clientX, e.clientY]);
        c.setPointerCapture(e.pointerId);
        const [hx, hy] = project([0, 0, radius()]),
          along = -(e.clientX - hx) * V.s - (e.clientY - hy) * V.c,
          tilt = e.shiftKey || e.button === 2 || touch.size > 1;
        grab = {
          x: e.clientX,
          y: e.clientY,
          i: along > 0 ? 0 : 1,
          tilt,
          axis: null,
          zoom: +$("zoom2").value,
        };
        if (touch.size > 1) [grab.x, grab.y, grab.span] = span();
      },
      go = (e) => {
        if (!m.on) return;
        e.stopImmediatePropagation();
        if (!grab || !touch.has(e.pointerId)) return;
        touch.set(e.pointerId, [e.clientX, e.clientY]);
        const [x, y, wide] = touch.size > 1 ? span() : [e.clientX, e.clientY],
          dx = x - grab.x,
          dy = y - grab.y;
        if (grab.tilt) {
          m.yaw = Math.max(-1.2, Math.min(1.2, m.yaw - (dx * V.c - dy * V.s) * 0.006));
          m.pitch = Math.max(-1.25, Math.min(1.25, m.pitch + (dy * V.c + dx * V.s) * 0.006));
          if (wide) $("zoom2").value = grab.zoom + 26 * Math.log2(wide / grab.span);
          onMove?.(cue, "tilt");
        } else {
          const across = (dx * V.c - dy * V.s) * V.mm,
            along = (-dx * V.s - dy * V.c) * V.mm;
          /* the first few pixels decide between turning and sliding, so one never disturbs the other */
          if (!grab.axis) {
            if (Math.hypot(dx, dy) < 5) return;
            grab.axis = Math.abs(across) > Math.abs(along) * 0.8 ? "turn" : "slide";
          }
          nudge(grab.i, grab.axis === "turn" ? across : 0, grab.axis === "slide" ? along : 0);
        }
        [grab.x, grab.y] = [x, y];
        redraw();
      },
      stop = (e) => {
        if (!m.on) return;
        e.stopImmediatePropagation();
        touch.delete(e.pointerId);
        if (touch.size) return;
        if (grab?.axis === "turn") settle();
        grab = null;
      };
    c.addEventListener("pointerdown", start);
    c.addEventListener("pointermove", go);
    c.addEventListener("pointerup", stop);
    c.addEventListener("pointercancel", stop);
    c.addEventListener("contextmenu", (e) => m.on && e.preventDefault());
    c.addEventListener("dblclick", async () => {
      if (!m.on) return;
      await glide({ cut: [...START] }, 300);
      view(m.sees === "whole" ? "whole" : "close", 700);
    });
    c.addEventListener("keydown", (e) => {
      if (!m.on) return;
      const step = e.shiftKey ? 0.04 : 0.004,
        way = {
          ArrowLeft: [-step, 0],
          ArrowRight: [step, 0],
          ArrowUp: [0, step * 2.5],
          ArrowDown: [0, -step * 2.5],
        }[e.key];
      if (way) nudge(m.hand, ...way);
      else if (e.key === "a" || e.key === "b") m.hand = e.key === "a" ? 0 : 1;
      else if (e.key === "Enter") lineUp();
      else return;
      e.preventDefault();
      e.stopImmediatePropagation();
    });
  }

  return Object.assign(m, {
    draw,
    place,
    forget,
    facing,
    partner,
    pairAt,
    reckon,
    lineUp,
    goto,
    view,
    enter,
    turnView: roll,
    glide,
    play,
    slots,
    same,
    release() {
      m.side.forEach((s) => s && forget(s));
      pen.clearRect(0, 0, ink.width, ink.height);
    },
  });
}

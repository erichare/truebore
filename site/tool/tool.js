// The assembly line. Barrels and bullets come from the simulator in worker.js, and this file
// draws them, moves the camera and compares two bullets.
import { microscope } from "./microscope.js";
import { bench } from "./bench.js";
import { HEAD, VS, FS, XF, PV, PF, FV, BG, HF, DF, BF, CF } from "./shaders.js";

const $ = (i) => document.getElementById(i),
  R = 64,
  QUERY = new URLSearchParams(location.search),
  SEED = Number(QUERY.get("set")) >>> 0 || 2026,
  /* everything made so far. A barrel has a gun and its shots, a bullet has its barrel and shot number */
  D = { dy: 10.3, rows: R, barrels: [], bullets: [] },
  calm = matchMedia("(prefers-reduced-motion:reduce)").matches,
  NAME = (i) => `Barrel ${D.bullets[i].barrel + 1}, shot ${D.bullets[i].shot + 1}`,
  COUNT = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"],
  many = (n, thing) => `${n.toLocaleString("en-US")} ${thing}${n === 1 ? "" : "s"}`,
  TAU = 2 * Math.PI;
let guns = [];
/* the simulator runs in a worker. Heights are large, so only the last few are kept here and the rest are made again when asked for, which takes about a tenth of a second */
const sim = new Worker("worker.js", { type: "module" }),
  KEEP = 16,
  kept = new Map(),
  waiting = new Map(),
  place = (barrel, shot) => ({ gun: D.barrels[barrel].gun.id, seed: SEED, barrel, shot });
function ask(job, index, at) {
  const key = job + index;
  let scan = kept.get(key) ?? waiting.get(key)?.scan;
  if (!scan) {
    let done;
    scan = new Promise((ok) => (done = ok));
    waiting.set(key, { scan, done });
    sim.postMessage({ job, index, place: at });
  }
  kept.delete(key);
  kept.set(key, scan);
  if (kept.size > KEEP) kept.delete(kept.keys().next().value);
  return scan;
}
/* a scan is { z, n, C }, the heights of n lands of R rows and C columns, one after another */
const marks = (b) => ask("barrel", b, place(b)),
  bullet = (i) => ask("bullet", i, place(D.bullets[i].barrel, D.bullets[i].shot));
function arrived(job, index, heights) {
  const n = D.barrels[job === "barrel" ? index : D.bullets[index].barrel].gun.lands,
    { done } = waiting.get(job + index);
  waiting.delete(job + index);
  done({ z: heights, n, C: heights.length / n / R });
}

/* pictures of a land: light from the left, so slopes show */
function shade({ z, C, rows: R = D.rows }, l, x0, x1) {
  const w = x1 - x0,
    im = new ImageData(w, R);
  for (let r = 0; r < R; r++)
    for (let i = 0; i < w; i++) {
      const x = x0 + i,
        p = (R - 1 - r) * w * 4 + i * 4,
        a = x > 0 && x < C - 1 ? z[(l * R + r) * C + x - 1] : NaN,
        b = x > 0 && x < C - 1 ? z[(l * R + r) * C + x + 1] : NaN,
        g = a === a && b === b ? Math.max(18, Math.min(245, 138 + (b - a) * 60)) : -1;
      im.data[p] = g < 0 ? 12 : g;
      im.data[p + 1] = g < 0 ? 20 : g * 0.97;
      im.data[p + 2] = g < 0 ? 32 : g * 0.93;
      im.data[p + 3] = 255;
    }
  const t = document.createElement("canvas");
  t.width = w;
  t.height = R;
  t.getContext("2d").putImageData(im, 0, 0);
  return t;
}
function fit(cv) {
  const d = Math.min(devicePixelRatio || 1, 2),
    w = cv.clientWidth,
    h = cv.clientHeight;
  cv.width = w * d;
  cv.height = h * d;
  const g = cv.getContext("2d");
  g.scale(d, d);
  return [g, w, h];
}

/* 3D: the whole stage, in plain WebGL2. Scene in high range with a mirrored floor, then depth blur, glow and film color. */
const gl = $("gl").getContext("webgl2", {
    antialias: false,
    alpha: false,
    powerPreference: "high-performance",
  }),
  hdr = !!(
    gl &&
    (gl.getExtension("EXT_color_buffer_float") || gl.getExtension("EXT_color_buffer_half_float"))
  );
function program(v, f, at) {
  const o = {},
    p = gl.createProgram();
  for (const [t, s] of [
    [gl.VERTEX_SHADER, v],
    [gl.FRAGMENT_SHADER, f],
  ]) {
    const x = gl.createShader(t);
    gl.shaderSource(x, s);
    gl.compileShader(x);
    if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(x));
    gl.attachShader(p, x);
  }
  at.forEach((a, i) => gl.bindAttribLocation(p, i, a));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(p));
  return {
    use() {
      gl.useProgram(p);
    },
    set(q) {
      for (const k in q) {
        const l = k in o ? o[k] : (o[k] = gl.getUniformLocation(p, k)),
          w = q[k];
        if (l == null) continue;
        if (typeof w === "number") gl.uniform1f(l, w);
        else if (w.unit != null) gl.uniform1i(l, w.unit);
        else if (w.list) gl.uniform4fv(l, w.list);
        else if (w.length === 16) gl.uniformMatrix4fv(l, false, w);
        else gl[`uniform${w.length}fv`](l, w);
      }
    },
  };
}
const X = gl && {
  solid: program(VS, FS, ["p", "n", "t", "q"]),
  light: program(VS, XF, ["p", "n", "t", "q"]),
  dots: program(PV, PF, ["a", "b", "c"]),
  bg: program(FV, BG, []),
  half: program(FV, HF, []),
  dof: program(FV, DF, []),
  glow: program(FV, BF, []),
  film: program(FV, CF, []),
};
/* a grid mesh: f(i,j) returns [x,y,z, nx,ny,nz, tx,ty,tz, u,v,angle or depth] */
function mesh(a, b, f, old) {
  const v = new Float32Array((a + 1) * (b + 1) * 12),
    ix = new Uint32Array(a * b * 6);
  let k = 0;
  for (let i = 0; i <= a; i++) for (let j = 0; j <= b; j++) v.set(f(i, j), (i * (b + 1) + j) * 12);
  for (let i = 0; i < a; i++)
    for (let j = 0; j < b; j++) {
      const s = i * (b + 1) + j;
      ix.set([s, s + b + 1, s + 1, s + 1, s + b + 1, s + b + 2], k);
      k += 6;
    }
  const m = old || { o: gl.createVertexArray(), v: gl.createBuffer(), i: gl.createBuffer() };
  gl.bindVertexArray(m.o);
  gl.bindBuffer(gl.ARRAY_BUFFER, m.v);
  gl.bufferData(gl.ARRAY_BUFFER, v, gl.STATIC_DRAW);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, m.i);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, ix, gl.STATIC_DRAW);
  for (let i = 0; i < 4; i++) {
    gl.enableVertexAttribArray(i);
    gl.vertexAttribPointer(i, 3, gl.FLOAT, false, 48, i * 12);
  }
  m.n = ix.length;
  return m;
}
/* millimeters. The stage has one plain barrel for every gun, 125 mm long. Only the bore, the lands and the bullet change with the gun */
const LEN = 125,
  HL = LEN / 2,
  RL = 4.35,
  RG = 4.8,
  edge = 0.03,
  FLOOR = -16,
  PITCH = 34,
  RIFLE = -42,
  NOSE = 7.6,
  SEAT = -49.8,
  HERO = 232;
/* the barrel's outside: thicker at the back, a step, a beveled muzzle */
const PRO = [
    [-HL, 7.7],
    [-HL + 0.8, 8.5],
    [-38, 8.5],
    [-36.6, 7.3],
    [HL - 0.6, 7.3],
    [HL, 6.8],
  ],
  outR = (x) => {
    let i = 0;
    while (i < PRO.length - 2 && x > PRO[i + 1][0]) i++;
    const [a, b] = PRO[i],
      [c, d] = PRO[i + 1];
    return b + ((d - b) * (x - a)) / (c - a);
  };
/* radius inside the bore at an angle from the middle of a land */
const rad = ({ half, sec }, t) => {
  const a = ((((t + half) % sec) + sec) % sec) - half;
  return a <= half
    ? RL
    : a < half + edge
      ? RL + ((RG - RL) * (a - half)) / edge
      : a > sec - edge - half
        ? RG - ((RG - RL) * (a - (sec - half - edge))) / edge
        : RG;
};
const S = {};
let field = null;
if (gl) {
  const st = [];
  PRO.forEach(([x, r], i) => {
    if (i) st.push([x - 1e-3, r]);
    st.push([x, r]);
  });
  const tube = (key, P) =>
    (S[key] = mesh(P.length - 1, 96, (i, j) => {
      const a = (TAU * j) / 96,
        c = Math.cos(a),
        s = Math.sin(a),
        [x, r] = P[i],
        p = P[i - 1] || P[i + 1],
        m = P[i + 1] || P[i - 1],
        k = Math.hypot(m[0] - p[0], m[1] - p[1]) || 1,
        nx = -(m[1] - p[1]) / k,
        nr = (m[0] - p[0]) / k,
        w = i && i < P.length - 1 ? 1 : Math.sign(nr) || 1;
      return [x, c * r, s * r, nx * w, c * nr * w, s * nr * w, 0, -s, c, -1, 0, a];
    }));
  const outer = [];
  for (let i = 0; i < PRO.length - 1; i++) {
    const [a, b] = PRO[i],
      [c, d] = PRO[i + 1];
    for (const t of [0.001, 0.999]) outer.push([a + (c - a) * t, b + (d - b) * t]);
  }
  tube("outer", outer);
  for (const e of [-1, 1]) {
    S["cap" + e] = mesh(48, 1, (i, j) => {
      const a = (TAU * i) / 48,
        r = j ? outR(e * HL) : e < 0 ? 5.15 : RL,
        c = Math.cos(a),
        s = Math.sin(a);
      return [e * HL, c * r, s * r, e, 0, 0, 0, -s, c, -1, 0, a];
    });
  }
  S.base = mesh(48, 1, (i, j) => {
    const a = (TAU * i) / 48,
      r = j * 4.05;
    return [-7.6, Math.cos(a) * r, Math.sin(a) * r, -1, 0, 0, 0, 0, 1, -1, 0, 0];
  });
  tube("brass", [
    [-9, 0.01],
    [-9, 1.6],
    [-8.7, 1.7],
    [-8.7, 1.9],
    [-9, 2],
    [-9, 4.6],
    [-8.7, 4.95],
    [-7.8, 4.95],
    [-7.5, 4.35],
    [-6.9, 4.35],
    [-6.3, 4.88],
    [8.6, 4.82],
    [8.6, 4.62],
  ]);
  S.cyl = mesh(1, 40, (i, j) => {
    const a = (TAU * j) / 40,
      c = Math.cos(a),
      s = Math.sin(a);
    return [i, c, s, 0, c, s, 0, -s, c, i, j / 40, a];
  });
  S.gas = mesh(40, 40, (i, j) => {
    const a = (TAU * j) / 40,
      c = Math.cos(a),
      s = Math.sin(a);
    return [i / 40, c, s, 0, c, s, 0, -s, c, i / 40, j / 40, a];
  });
  S.box = mesh(5, 4, (f, k) => [0, 0, 0, 0, 1, 0, 1, 0, 0, -1, 0, 0]);
  {
    const v = [],
      ix = [];
    [
      [0, 1],
      [0, -1],
      [1, 1],
      [1, -1],
      [2, 1],
      [2, -1],
    ].forEach(([d, s], f) => {
      for (let k = 0; k < 4; k++) {
        const p = [0, 0, 0],
          n = [0, 0, 0];
        p[d] = s / 2;
        n[d] = s;
        p[(d + 1) % 3] = (k & 1) - 0.5;
        p[(d + 2) % 3] = (k >> 1) - 0.5;
        v.push(...p, ...n, 1, 0, 0, -1, 0, 0);
      }
      ix.push(...[0, 1, 2, 2, 1, 3].map((q) => q + f * 4));
    });
    gl.bindVertexArray(S.box.o);
    gl.bindBuffer(gl.ARRAY_BUFFER, S.box.v);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, S.box.i);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(ix), gl.STATIC_DRAW);
    S.box.n = 36;
  }
  S.cradle = mesh(4, 28, (i, j) => {
    const a = Math.PI * (0.6 + (0.8 * j) / 28),
      r = [8.7, 10.2, 10.2, 8.7, 8.7][i],
      x = [-2, -2, 2, 2, -2][i];
    return [x, Math.cos(a) * r, Math.sin(a) * r, 0, 1, 0, 1, 0, 0, -1, 0, 0];
  });
  S.floor = mesh(1, 1, (i, j) => [(i - 0.5) * 2400, FLOOR, (j - 0.5) * 2400, 0, 1, 0, 1, 0, 0, -1, 0, 0]);
  S.cone = mesh(30, 72, (i, j) => {
    const a = (TAU * j) / 72,
      x = i / 30,
      c = Math.cos(a),
      s = Math.sin(a),
      r = 0.3 + x * 30;
    return [-x * 44, c * r, s * r, 0.56, 0.83 * c, 0.83 * s, 0, -s, c, x, j / 72, a];
  });
  S.wave = mesh(1, 90, (i, j) => {
    const a = (TAU * j) / 90,
      r = 0.8 + 0.2 * i,
      c = Math.cos(a),
      s = Math.sin(a);
    return [0, c * r, s * r, 1, 0, 0, 0, -s, c, i, j / 90, a];
  });
  S.sheet = mesh(1, 1, (i, j) => [(i - 0.5) * 16.5, 1 + j, 0, 0, 0, 1, 1, 0, 0, 1 - j, 0, 0]);
}
/* what depends on the gun. Radii are drawn for a 9 mm gun and scaled by k, so one set of shaders fits every caliber */
const shapes = new Map();
function shapeOf(gun) {
  if (!gl) return null;
  if (shapes.has(gun.id)) return shapes.get(gun.id);
  const n = gun.lands,
    k = gun.groove_mm / 9.02,
    sec = TAU / n,
    half = gun.land_um / 1000 / gun.bore_mm,
    tw = ((gun.twist === "left" ? -1 : 1) * TAU) / gun.turn_mm,
    g = { n, k, sec, half, tw },
    tex = (u, l, v) => (u < 0 ? [-1, 0] : [u, (l * R + 0.5 + v * (R - 1)) / (n * R)]);
  /* angles across one land and its groove, denser at the edges */
  const across = [],
    ring = [];
  for (let i = 0; i <= 16; i++) across.push([-half + (2 * half * i) / 16, 0, i / 16]);
  for (let i = 0; i <= 8; i++) across.push([half + edge + ((sec - 2 * half - 2 * edge) * i) / 8, 1, -1]);
  for (let l = 0; l < n; l++) for (const [a, d, u] of across) ring.push([a + l * sec, d, u, l]);
  ring.push([ring[0][0] + TAU, 0, -1, 0]);
  g.bore = mesh(220, ring.length - 1, (i, j) => {
    const x = (i / 220 - 0.5) * LEN,
      [a0, d, u, l] = ring[j],
      a = a0 + tw * x,
      r = d ? RG : RL,
      c = Math.cos(a),
      s = Math.sin(a);
    return [x, c * r, s * r, 0, -c, -s, 0, -s, c, ...(d ? [-1, 1] : tex(u, l, i / 220)), a];
  });
  for (const e of [-1, 1])
    g["rim" + e] = mesh(ring.length - 1, 1, (i, j) => {
      const [a0, d] = ring[i],
        a = a0 + tw * e * HL,
        r = j ? outR(e * HL) / k : d ? RG : RL,
        c = Math.cos(a),
        s = Math.sin(a);
      return [e * HL, c * r, s * r, e, 0, 0, 0, -s, c, -1, 0, a];
    });
  const B = 15.2,
    CY = 8.8,
    bodyR = (x) =>
      x < 0.6
        ? 4.05 + 0.55 * Math.sqrt(x / 0.6)
        : x < CY
          ? 4.6
          : 4.6 * Math.sqrt(Math.max(0, 1 - ((x - CY) / (B - CY)) ** 2)) ** 0.92,
    xs = [];
  for (let i = 0; i <= 70; i++) xs.push((CY * i) / 70);
  for (let i = 1; i <= 48; i++) xs.push(CY + (B - CY) * Math.sin(((i / 48) * Math.PI) / 2));
  g.bullet = mesh(xs.length - 1, ring.length - 1, (i, j) => {
    const x = xs[i],
      [a0, groove, u, l] = ring[j],
      a = a0 + tw * x,
      b = bodyR(x),
      e = x < 7.4 ? 1 : x < 8.6 ? (8.6 - x) / 1.2 : 0,
      d = groove ? 0 : 0.28 * e,
      r = b - d,
      slope = (bodyR(Math.min(B - 0.001, x + 0.02)) - bodyR(Math.max(0, x - 0.02))) / 0.04,
      lean = Math.max(-9, Math.min(9, slope)),
      m = Math.hypot(1, lean),
      c = Math.cos(a),
      s = Math.sin(a);
    return [
      x - B / 2,
      c * r,
      s * r,
      -lean / m,
      c / m,
      s / m,
      0,
      -s,
      c,
      ...(x > 0.5 && x < 7.4 ? tex(u, l, (x - 0.5) / 6.9) : [-1, 0]),
      d * k,
    ];
  });
  /* rifling tool: rings of teeth, each ring a little taller than the last */
  g.tool = mesh(168, ring.length - 1, (i, j) => {
    const x = (i / 168) * 30 - 22,
      [a0, groove] = ring[j],
      a = a0 + tw * x,
      step = Math.floor((x + 18) / 4),
      s = ((((x + 18) % 4) + 4) % 4) / 4,
      on = step >= 0 && step < 6 && s < 0.42,
      top = groove ? RL + ((RG + 0.03 - RL) * (6 - step)) / 6 : RL - 0.12,
      r =
        x > 6
          ? Math.max(2.4, 3.5 - (x - 6) * 0.55)
          : x < -20
            ? 3.5 - (-20 - x) * 0.8
            : on
              ? 3.4 + (top - 3.4) * Math.min(1, (0.42 - s) * 9) * (s > 0.02 ? 1 : 0.4)
              : 3.4,
      c = Math.cos(a),
      z = Math.sin(a);
    return [x, c * r, z * r, 0, c, z, 0, -z, c, -1, 0, a];
  });
  shapes.set(gun.id, g);
  return g;
}
let cutv = 130,
  turned = 0,
  faced = null;
const cut = () => (cutv * Math.PI) / 180,
  setCut = (v) => {
    if (v === cutv && st.turn === turned && st.g === faced) return;
    cutv = v;
    turned = st.turn;
    $("cut").value = v;
    faced = st.g;
    if (st.g) faces(st.g);
  };
function faces(g) {
  const c = cut();
  for (const e of [-1, 1]) {
    const a = 1.05 - turned + (e * c) / 2,
      cs = Math.cos(a),
      sn = Math.sin(a);
    S["f" + e] = mesh(
      260,
      1,
      (i, j) => {
        const x = (i / 260 - 0.5) * LEN,
          r = j ? outR(x) / g.k : rad(g, a - g.tw * x);
        return [x, cs * r, sn * r, 0, e * sn, -e * cs, 1, 0, 0, -1, 0, a];
      },
      S["f" + e],
    );
  }
}
/* slopes (red), measured or not (green) and heights (blue) of all lands in one texture. ends(l) gives the columns to use, stretched to fill the land */
function skin({ z, n: lands, C }, ends, gain) {
  const W = 512,
    d = new Uint8Array(W * lands * R * 4);
  for (let l = 0; l < lands; l++) {
    const [a, b] = ends(l),
      k = (b - a) / W;
    for (let r = 0; r < R; r++)
      for (let i = 0; i < W; i++) {
        const x = Math.max(1, Math.min(C - 2, Math.round(a + (i + 0.5) * k))),
          p = ((l * R + r) * W + i) * 4;
        let s = 0,
          h = 0,
          n = 0;
        for (let v = Math.max(0, r - 6); v <= Math.min(R - 1, r + 6); v++) {
          const q = (l * R + v) * C + x,
            m = z[q + 1] - z[q - 1],
            w = 7 - Math.abs(v - r);
          if (m === m && z[q] === z[q]) {
            s += m * w;
            h += z[q] * w;
            n += w;
          }
        }
        s = n > 8 ? s / n : NaN;
        h = n > 8 ? h / n : NaN;
        d[p] = s === s ? Math.max(0, Math.min(255, 128 + ((127 * s) / 8) * gain)) : 128;
        d[p + 1] = s === s ? 255 : 0;
        d[p + 2] = h === h ? Math.max(0, Math.min(255, 128 + h * 18)) : 0;
        d[p + 3] = 255;
      }
  }
  const t = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, W, lands * R, 0, gl.RGBA, gl.UNSIGNED_BYTE, d);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  const x = gl.getExtension("EXT_texture_filter_anisotropic");
  if (x) gl.texParameterf(gl.TEXTURE_2D, x.TEXTURE_MAX_ANISOTROPY_EXT, 8);
  return t;
}
/* the scanned patch of one land at its true place and size, on the bullet (bend: that land's own radius in mm) or in the barrel. Fine heights are drawn TALL times too tall, taller steps by less so the shoulders fit. Lost points are filled in and darkened */
const TALL = 8,
  PATCH = (D.rows * D.dy) / 1000,
  spot = (copper) => (copper ? 0.5 : 8);
let hole = [0, 0];
function ground({ z, n: lands, C }, l, a, b, bend) {
  const n = b - a,
    H = new Float32Array(n * R),
    lost = new Uint8Array(n * R),
    x0 = spot(bend),
    { k: wide, half, sec, tw } = st.g,
    base = (bend ? 4.32 : RL) * wide,
    du = (2 * half * base) / n,
    dy = D.dy / 1000,
    row = (x) => (l * R + 0.5 + (bend ? (x - 0.5) / 6.9 : x / LEN + 0.5) * (R - 1)) / (lands * R);
  hole = [row(x0), row(x0 + PATCH)];
  for (let r = 0; r < R; r++) {
    let v = 0,
      s = 0;
    for (let i = 0; i < n; i++) {
      const w = [];
      for (let k = Math.max(0, r - 2); k <= Math.min(R - 1, r + 2); k++) {
        const q = z[(l * R + k) * C + a + i];
        if (q === q) w.push(q);
      }
      if (w.length) {
        v = w.sort((p, q) => p - q)[w.length >> 1];
        if (!s) {
          s = 1;
          H.fill(4 * Math.asinh(v / 4), r * n, r * n + i);
        }
      } else lost[r * n + i] = 1;
      H[r * n + i] = 4 * Math.asinh(v / 4);
    }
  }
  const h = (r, i) =>
    (H[Math.max(0, Math.min(R - 1, r)) * n + Math.max(0, Math.min(n - 1, i))] * TALL) / 1000;
  field = mesh(
    R + 1,
    n + 1,
    (r, i) => {
      const low = !r || r > R || !i || i > n,
        y = Math.max(0, Math.min(R - 1, r - 1)),
        k = Math.max(0, Math.min(n - 1, i - 1)),
        x = x0 + (y + 0.5) * dy,
        t = ((k + 0.5) / n - 0.5) * 2 * half,
        g = l * sec + t + tw * x,
        c = Math.cos(g),
        s = Math.sin(g),
        bow = bend ? ((t * base) ** 2 / 2) * (1 / base - 1 / bend) : 0,
        e = h(y, k),
        q = base + bow + (low ? (bend ? -0.12 : 0.12) : e),
        sa = (h(y, k + 1) - h(y, k - 1)) / (2 * du) + (bend ? t * (1 - base / bend) : 0),
        sx = (h(y + 1, k) - h(y - 1, k)) / (2 * dy),
        m = Math.hypot(1, sa, sx);
      return [
        x - (bend ? NOSE : 0),
        c * q,
        s * q,
        -sx / m,
        (c + sa * s) / m,
        (s - sa * c) / m,
        0,
        -s,
        c,
        Math.max(0, Math.min(1, 0.5 + ((((bend ? 1 : -1) * e) / TALL) * 1000) / 14)),
        low ? 0 : lost[y * n + k],
        !r || r > R ? 0.05 : (y + 0.5) / R,
      ];
    },
    field,
  );
}
const mul = (a, b) => {
    const o = new Float32Array(16);
    for (let i = 0; i < 4; i++)
      for (let j = 0; j < 4; j++) for (let k = 0; k < 4; k++) o[j * 4 + i] += a[k * 4 + i] * b[j * 4 + k];
    return o;
  },
  move = (x, y, z, r = 0, sx = 1, sy = 1, sz = sy) => {
    const c = Math.cos(r),
      s = Math.sin(r);
    return new Float32Array([sx, 0, 0, 0, 0, c * sy, s * sy, 0, 0, -s * sz, c * sz, 0, x, y, z, 1]);
  },
  sub = (a, b) => a.map((v, i) => v - b[i]),
  nrm = (a) => {
    const m = Math.hypot(...a);
    return a.map((v) => v / m);
  },
  cr = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
  dt = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  lerp = (a, b, t) => a + (b - a) * t;

/* the line's state, and the camera: a point to look at, how far away, and from where */
const st = {
  b: 0,
  shot: -1,
  land: 0,
  view: "barrel",
  busy: false,
  g: null,
  was: null,
  ox: null,
  adv: 0,
  tool: 999,
  rod: null,
  heat: 0,
  by: null,
  spin: 0,
  hot: 0,
  brass: null,
  gas: 0,
  cone: 0,
  wave: null,
  scan: 0,
  er: 0,
  flash: 0,
  fx: HL,
  shake: 0,
  fade: 1,
  head: 0,
  turn: 0,
  idle: true,
};
let bt = null,
  ot = null,
  st3 = null,
  dirty = true;
const HOME = { ax: 0, ay: -2.5, az: 0, dist: 158, yaw: 0.42, pitch: 0.4, fov: 0.6, fit: 1.9, ap: 0.028 },
  NEAR = {
    ax: HERO - 1.2,
    ay: -0.3,
    az: 0,
    dist: 30,
    yaw: -0.3,
    pitch: 0.34,
    fov: 0.6,
    fit: 1.25,
    ap: 0.035,
  },
  cam = { ...HOME },
  LASER = 0.62,
  OPEN = 1.05,
  FACE = 0.9,
  glass = ["top", "tabs", "dock", "side"].map($),
  wide = matchMedia("(min-width:1000px)"),
  wrap = (v) =>
    ((((v + Math.PI) % TAU) + TAU) % TAU) -
    Math.PI; /* OPEN: where the barrel is cut open. FACE: where a bullet's land is turned to for a close look */
/* loose bits: sparks, flames, smoke, and lights far off in the hall */
let bits = [];
const rnd = (a = 1, b) => (b === undefined ? Math.random() * a : a + Math.random() * (b - a)),
  lamps = [];
{
  let s = 7;
  const q = () => (s = (s * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 90; i++) {
    const w = q();
    lamps.push([
      (q() - 0.35) * 1500,
      q() * 170 - 6,
      -240 - q() * 620,
      1.6 + q() * 2.2,
      w < 0.45 ? [1, 0.45, 0.16] : w < 0.8 ? [0.35, 0.62, 1] : [1, 0.95, 0.85],
    ]);
  }
}
const spark = (p, v, c, life, size = 0.06) => {
    if (bits.length < 900) bits.push({ p, v, c, life, t: 0, size, kind: 0 });
  },
  puff = (kind, p, v, c, life, size, grow) => bits.push({ p, v, c, life, t: 0, size, grow, kind });
function live(dt) {
  bits = bits.filter((b) => (b.t += dt) < b.life);
  for (const b of bits) {
    const k = b.kind ? Math.exp(-2.6 * dt) : Math.exp(-0.7 * dt);
    for (let i = 0; i < 3; i++) {
      b.v[i] *= k;
      b.p[i] += b.v[i] * dt;
    }
    if (!b.kind) {
      b.v[1] -= 190 * dt;
      if (b.p[1] < FLOOR + 0.1 && b.v[1] < 0) {
        b.p[1] = FLOOR + 0.1;
        b.v[1] *= -0.42;
        b.v[0] *= 0.7;
        b.v[2] *= 0.7;
      }
    } else b.size += b.grow * dt;
  }
}

/* picture buffers, remade when the size changes */
let T = null,
  scale = 1,
  slow = 0;
function buffers(w, h) {
  if (T && T.w === w && T.h === h) return;
  if (T) {
    T.tx.forEach((t) => {
      gl.deleteTexture(t.t);
      gl.deleteFramebuffer(t.f);
    });
    gl.deleteFramebuffer(T.f);
    gl.deleteRenderbuffer(T.c);
    gl.deleteRenderbuffer(T.d);
  }
  const F = hdr ? gl.RGBA16F : gl.RGBA8,
    tx = [],
    target = (w, h) => {
      const t = gl.createTexture(),
        f = gl.createFramebuffer();
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texStorage2D(gl.TEXTURE_2D, 1, F, w, h);
      for (const [k, v] of [
        [gl.TEXTURE_MIN_FILTER, gl.LINEAR],
        [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
        [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE],
        [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
      ])
        gl.texParameteri(gl.TEXTURE_2D, k, v);
      gl.bindFramebuffer(gl.FRAMEBUFFER, f);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
      const o = { t, f, w, h };
      tx.push(o);
      return o;
    };
  const n = Math.min(
      4,
      ...[...(gl.getInternalformatParameter(gl.RENDERBUFFER, F, gl.SAMPLES) || [0])].slice(0, 1),
    ),
    f = gl.createFramebuffer(),
    c = gl.createRenderbuffer(),
    d = gl.createRenderbuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, f);
  for (const [r, q, a] of [
    [c, F, gl.COLOR_ATTACHMENT0],
    [d, gl.DEPTH_COMPONENT24, gl.DEPTH_ATTACHMENT],
  ]) {
    gl.bindRenderbuffer(gl.RENDERBUFFER, r);
    gl.renderbufferStorageMultisample(gl.RENDERBUFFER, n, q, w, h);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, a, gl.RENDERBUFFER, r);
  }
  const H = (v, k) => Math.max(1, v >> k);
  T = {
    w,
    h,
    f,
    c,
    d,
    tx,
    full: target(w, h),
    half: target(H(w, 1), H(h, 1)),
    soft: target(H(w, 1), H(h, 1)),
    glow: [2, 3, 4, 5, 6].map((k) => target(H(w, k), H(h, k))),
    frost: [2, 3, 4, 5].map((k) => target(H(w, k), H(h, k))),
  };
}
const none = gl && gl.createVertexArray(),
  cloud =
    gl &&
    (() => {
      const o = gl.createVertexArray(),
        v = gl.createBuffer();
      gl.bindVertexArray(o);
      gl.bindBuffer(gl.ARRAY_BUFFER, v);
      for (let i = 0; i < 3; i++) {
        gl.enableVertexAttribArray(i);
        gl.vertexAttribPointer(i, 4, gl.FLOAT, false, 48, i * 16);
        gl.vertexAttribDivisor(i, 1);
      }
      return { o, v };
    })();
function screen(P, to, from, q = {}) {
  gl.bindFramebuffer(gl.FRAMEBUFFER, to ? to.f : null);
  gl.viewport(0, 0, to ? to.w : T.w, to ? to.h : T.h);
  P.use();
  from.forEach((t, i) => {
    gl.activeTexture(gl.TEXTURE0 + i);
    gl.bindTexture(gl.TEXTURE_2D, t.t);
    P.set({ ["ABGF"[i]]: { unit: i } });
  });
  gl.activeTexture(gl.TEXTURE0);
  P.set({ px: [1 / from[0].w, 1 / from[0].h], ...q });
  gl.bindVertexArray(none);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
}

const STEEL = [0.66, 0.69, 0.71],
  BLUED = [0.2, 0.235, 0.26],
  COPPER = [0.92, 0.34, 0.16],
  BRASS = [0.93, 0.7, 0.33],
  TIN = [1, 0.66, 0.2],
  DARK = [0.07, 0.085, 0.095],
  DIM = [0.3, 0.315, 0.325];
/* the size of the picture and the part of it that no panel covers */
function frame(now) {
  const cv = $("gl"),
    W = cv.clientWidth,
    Y = cv.clientHeight,
    d = Math.min(devicePixelRatio || 1, 2, Math.sqrt(5e6 / (W * Y))) * scale,
    w = Math.max(2, Math.round(W * d)),
    h = Math.max(2, Math.round(Y * d)),
    B = glass.map((e) => e.getBoundingClientRect()),
    x1 = wide.matches ? Math.min(W, B[3].left) : W,
    y0 = wide.matches ? B[1].bottom : B[0].bottom,
    y1 = Math.max(y0 + 120, B[2].top),
    off = [
      x1 / W - 1,
      1 - (y0 + y1) / Y,
    ]; /* the free part of the screen, between the panels: keep things centered in it */
  if (cv.width !== w || cv.height !== h) {
    cv.width = w;
    cv.height = h;
  }
  buffers(w, h);
  return { W, Y, w, h, B, x1, y0, y1, off, time: now / 1000, asp: w / h };
}
function draw(now) {
  if (!gl || gl.isContextLost()) return;
  const F = frame(now);
  develop(F, scope.on ? scope.draw(F) : factory(F));
}
/* the assembly line. Gives the distance that is in focus and the strength of the blur */
function factory({ W, Y, w, h, x1, y0, y1, off, time, asp }) {
  const land = st.view === "land",
    far = Math.max(1, (cam.fit * (y1 - y0)) / x1) * (Y / (y1 - y0)) ** 0.7,
    dist = Math.max(
      st.head ? 0 : land ? 0.9 : st.view === "bullet" ? 8.4 : 14,
      cam.dist * far * (st.busy ? 1 : 2 ** ((30 - $("zoom").value) / 26)),
    ),
    dir = [
      Math.sin(cam.yaw) * Math.cos(cam.pitch),
      Math.sin(cam.pitch),
      Math.cos(cam.yaw) * Math.cos(cam.pitch),
    ],
    j = st.shake,
    A = [
      cam.ax + j * Math.sin(time * 71),
      cam.ay + j * Math.sin(time * 83 + 1),
      cam.az + j * Math.sin(time * 97 + 2),
    ],
    E = A.map((v, i) => v + dir[i] * dist);
  if (land) {
    const a = st.copper ? FACE : OPEN + Math.PI,
      k = st.copper ? 1 : -1,
      N = [0, k * Math.cos(a), k * Math.sin(a)],
      up = dt(sub(E, A), N);
    if (up < 0.4 && !st.busy) N.forEach((v, i) => (E[i] += v * (0.4 - up)));
  } else if (!st.head) E[1] = Math.max(E[1], FLOOR + 1.5);
  const f = nrm(sub(A, E)),
    s = nrm(cr(f, [0, 1, 0])),
    u = cr(s, f),
    tn = Math.tan(cam.fov / 2),
    q = 1 / tn,
    nr = Math.min(0.3, dist * 0.05),
    fr = 1600,
    VP = mul(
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
        s[0],
        u[0],
        -f[0],
        0,
        s[1],
        u[1],
        -f[1],
        0,
        s[2],
        u[2],
        -f[2],
        0,
        -dt(s, E),
        -dt(u, E),
        dt(f, E),
        1,
      ]),
    );
  gl.bindFramebuffer(gl.FRAMEBUFFER, T.f);
  gl.viewport(0, 0, w, h);
  gl.disable(gl.BLEND);
  gl.disable(gl.DEPTH_TEST);
  gl.depthMask(true);
  gl.clear(gl.DEPTH_BUFFER_BIT);
  X.bg.use();
  X.bg.set({ off, f, s: s.map((v) => v * tn * asp), u: u.map((v) => v * tn) });
  gl.bindVertexArray(none);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  gl.enable(gl.DEPTH_TEST);
  const P = X.solid,
    plain = {
      col: STEEL,
      emis: [0, 0, 0],
      kind: 0,
      cut: 0,
      relief: 0,
      rough: 0.3,
      heat: 0,
      facet: 0,
      tool: 999,
      hole: [0, 0],
    },
    put = (k, M, o = {}) => {
      P.set({ M, ...plain, ...o });
      if (o.tex) gl.bindTexture(gl.TEXTURE_2D, o.tex);
      const m = typeof k === "string" ? S[k] : k;
      gl.bindVertexArray(m.o);
      gl.drawElements(gl.TRIANGLES, m.n, gl.UNSIGNED_INT, 0);
    };
  const saddle = (z) => {
    for (const x of [-50, 44]) {
      const M = move(x, x < 0 ? -0.1 : 1.1, z);
      put("cradle", M, { col: DARK, rough: 0.3, facet: 1 });
      put("box", move(x, -13, z, 0, 3, 7, 5), { col: DARK, rough: 0.3 });
      put("box", move(x, -10.2, z + 3.4, 0, 4.2, 0.35, 0.35), { emis: [1.2, 0.85, 0.35] });
    }
  };
  const gun = (g, x, t, c, tool, heat) => {
    const N = move(x, 0, 0, st.turn),
      M = move(x, 0, 0, st.turn, 1, g.k);
    put("outer", N, { cut: c, col: BLUED, rough: 0.3, kind: 4 });
    put(g.bore, M, {
      cut: c,
      relief: st.head ? 4.5 : 2.4,
      rough: 0.24,
      tex: t,
      kind: 1,
      tool,
      heat,
      col: land && !st.copper ? DIM : STEEL,
      hole: land && !st.copper ? hole : [0, 0],
    });
    if (land && !st.copper && field) put(field, N, { kind: 8, col: DIM, rough: 0.34 });
    for (const e of [-1, 1]) {
      put(g["rim" + e], M, { cut: c, kind: 1, tool, rough: 0.24 });
      if (c > 0) put("f" + e, M, { col: [0.2, 0.215, 0.225], rough: 0.5, kind: 1, tool, heat: heat * 0.4 });
    }
  };
  const scene = () => {
    const close = land ? st.copper : st.view === "bullet" && !st.busy;
    if (!close) {
      for (let k = st.adv > 0 || st.ox != null ? 1 : 1; k < 15; k++) {
        const z = -PITCH * k + st.adv;
        if (z < E[2] - 20 || E[2] < z - 20) {
          const M = move(0, 0, z);
          put("outer", M, { col: BLUED, rough: 0.3, kind: 4 });
          put("cap-1", M, { rough: 0.26 });
          put("cap1", M, { rough: 0.26 });
          if (k < 9) saddle(z);
        }
      }
      if (!st.adv) saddle(0);
      for (let k = 0; k < 5; k++) {
        const z = -74 - k * 128;
        for (const x of [-112, 112]) put("box", move(x, 24, z, 0, 9, 80, 9), { col: DARK, rough: 0.4 });
        put("box", move(0, 66, z, 0, 233, 7, 12), { col: DARK, rough: 0.4 });
        put("box", move(0, 62, z + 3, 0, 196, 0.9, 2.2), { emis: [3.4, 3.3, 3.1] });
        for (const x of [-106.8, 106.8])
          put("box", move(x, 26, z + 3, 0, 0.8, 62, 1.6), { emis: [0.5, 1, 1.9] });
      }
      if (bt && !st.adv && st.ox == null) gun(st.g, 0, bt, cut(), st.tool, st.heat);
      if (ot && st.ox != null) gun(st.was, st.ox, ot, 0, 999, 0);
    }
    if (st.rod != null) {
      const { k, tw, tool } = st.g,
        r = tw * st.rod;
      put(tool, move(st.rod, 0, 0, 0, 1, k), { col: TIN, rough: 0.26, facet: 1 });
      put("cyl", move(st.rod + 7.5, 0, 0, r, 190, 2.45 * k), { rough: 0.22 });
      put("box", move(st.rod + 200, 0, 0, r, 14, 11, 11), { col: DARK, rough: 0.35 });
    }
    if (st.brass != null) put("brass", move(st.brass, 0, 0, 0, 1, st.g.k), { col: BRASS, rough: 0.2 });
    if (st3 && st.by != null) {
      const M = move(st.by, 0, 0, st.spin, 1, st.g.k);
      put(st.g.bullet, M, {
        col: COPPER,
        relief: 2.5 * (1 + Math.max(0, Math.min(1, (24 - dist) / 20))),
        rough: 0.22,
        tex: st3,
        kind: 2,
        heat: st.hot,
        hole: land && st.copper ? hole : [0, 0],
      });
      if (land && st.copper && field)
        put(field, move(st.by, 0, 0, st.spin), { kind: 8, col: COPPER, rough: 0.42 });
      put("base", M, { col: [0.5, 0.49, 0.48], rough: 0.45 });
    }
    if (st.scan > 0) {
      put("box", move(HERO, Math.cos(LASER) * 17.4, Math.sin(LASER) * 17.4, LASER, 17, 4, 3), {
        col: DARK,
        rough: 0.3,
      });
      put("box", move(HERO, Math.cos(LASER) * 15.3, Math.sin(LASER) * 15.3, LASER, 15, 0.25, 0.5), {
        emis: [1 * st.scan, 1.9 * st.scan, 3.6 * st.scan],
      });
    }
  };
  P.use();
  const FL = [st.fx, 0, 0, st.flash],
    all = {
      H: { unit: 0 },
      FL,
      scan: [LASER, st.scan],
      er: st.er,
      eng: RIFLE,
      scroll: st.adv,
      adv: st.adv,
      ox: st.ox ?? 0,
      by: st.by ?? -1e4,
      head: st.head,
      turn: st.turn,
    };
  if (!st.head && E[1] > FLOOR) {
    const E2 = [E[0], 2 * FLOOR - E[1], E[2]];
    P.set({
      ...all,
      E: E2,
      mir: 1,
      V: mul(VP, new Float32Array([1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1, 0, 0, 2 * FLOOR, 0, 1])),
    });
    scene();
    P.set({ E, V: VP, mir: 0 });
    gl.enable(gl.BLEND);
    gl.blendColor(0, 0, 0, 0.42);
    gl.blendFuncSeparate(gl.ONE, gl.CONSTANT_ALPHA, gl.ONE, gl.ZERO);
    put("floor", move(0, 0, 0), { kind: 3 });
    gl.disable(gl.BLEND);
  }
  P.set({ ...all, E, V: VP, mir: 0 });
  scene();
  /* light-only things and loose bits */
  gl.enable(gl.BLEND);
  gl.depthMask(false);
  const add = () => {
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.blendEquationSeparate(gl.FUNC_ADD, gl.MIN);
  };
  add();
  const L = X.light,
    lit = (k, M, o) => {
      L.set({ M, ...o });
      gl.bindVertexArray(S[k].o);
      gl.drawElements(gl.TRIANGLES, S[k].n, gl.UNSIGNED_INT, 0);
    };
  L.use();
  L.set({ V: VP, E, time, tool: 999, eng: RIFLE, col: [1, 1, 1] });
  if (st.gas > 0 && st.by != null) {
    const a = -54,
      b = Math.min(st.by - NOSE, HL + 14);
    if (b > a) lit("gas", move(a, 0, 0, 0, b - a, 4.1 * st.g.k), { kind: 5, amt: st.gas });
  }
  if (st.cone > 0) lit("cone", move(st.by + NOSE + 1, 0, 0), { kind: 6, amt: st.cone, col: [0.6, 0.95, 1] });
  if (st.wave != null)
    lit("wave", move(HL + 3 + st.wave * 14, 0, 0, 0, 1, 6 + st.wave * 70), {
      kind: 9,
      amt: 0.55 * (1 - st.wave) ** 2,
      col: [0.8, 0.95, 1],
    });
  if (st.scan > 0)
    lit("sheet", move(HERO, 0, 0, LASER, 1, 7.4), { kind: 7, amt: 0.3 * st.scan, col: [0.45, 0.95, 1.9] });
  const N = [],
    smoke = [];
  if (!st.head)
    for (const [x, y, z, r, c] of lamps) N.push(x, y, z, r, 0, 0, 0, 1, c[0] * 7, c[1] * 7, c[2] * 7, 1);
  else N.push(-128, 0, 0, 16, 0, 0, 0, 1, 2.4, 2.8, 3.4, 1);
  for (const b of bits) {
    const k = 1 - b.t / b.life,
      a = b.kind === 3 ? 0.5 * k * Math.min(1, b.t * 8) : b.kind ? k * k : Math.min(1, k * 2),
      cool = b.kind ? 1 : 0.35 + 0.65 * k;
    (b.kind === 3 ? smoke : N).push(
      ...b.p,
      b.size,
      b.v[0] * 0.022,
      b.v[1] * 0.022,
      b.v[2] * 0.022,
      b.kind,
      b.c[0] * cool,
      b.c[1] * cool * cool,
      b.c[2] * cool * cool,
      a,
    );
  }
  X.dots.use();
  X.dots.set({ V: VP, pr: [q / asp, q], res: [w, h], time });
  gl.bindVertexArray(cloud.o);
  gl.bindBuffer(gl.ARRAY_BUFFER, cloud.v);
  for (const [v, s] of [
    [smoke, 1],
    [N, 0],
  ]) {
    if (!v.length) continue;
    if (s) {
      gl.blendEquation(gl.FUNC_ADD);
      gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
    } else add();
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.DYNAMIC_DRAW);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, v.length / 12);
  }
  gl.blendEquation(gl.FUNC_ADD);
  return [dist - (land ? 0 : st.view === "bullet" ? 3.6 : 3), cam.ap * h * 0.5];
}
/* from the scene to the screen: depth blur, glow, film color and the glass panels */
function develop({ W, Y, w, h, B, time }, [focus, blur]) {
  const lens = [Math.max(0.5, focus), blur];
  gl.disable(gl.BLEND);
  gl.disable(gl.DEPTH_TEST);
  gl.depthMask(true);
  gl.bindFramebuffer(gl.READ_FRAMEBUFFER, T.f);
  gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, T.full.f);
  gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
  screen(X.half, T.half, [T.full]);
  if (hdr) screen(X.dof, T.soft, [T.half], { lens });
  screen(X.glow, T.glow[0], [hdr ? T.soft : T.half], { th: hdr ? 1.05 : 0.75, wd: 0 });
  for (let i = 1; i < 5; i++) screen(X.glow, T.glow[i], [T.glow[i - 1]], { th: 0, wd: 0 });
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE);
  for (let i = 4; i > 0; i--) screen(X.glow, T.glow[i - 1], [T.glow[i]], { th: 0, wd: 1 });
  gl.disable(gl.BLEND);
  for (let i = 0; i < 4; i++)
    screen(X.glow, T.frost[i], [i ? T.frost[i - 1] : hdr ? T.soft : T.half], { th: 0, wd: 0 });
  for (let i = 3; i > 0; i--) screen(X.glow, T.frost[i - 1], [T.frost[i]], { th: 0, wd: 1 });
  screen(X.film, null, [T.full, T.soft, T.glow[0], T.frost[0]], {
    res: [W, Y],
    box: {
      list: B.flatMap((r, i) => [
        (r.left + r.right) / 2,
        (r.top + r.bottom) / 2,
        r.left < W ? r.width / 2 : 0,
        r.height / 2,
        Math.min(26, r.height / 2),
        0,
        0,
        0,
      ]),
    },
    lens,
    fade: st.fade,
    time,
    blur: hdr ? 1 : 0,
    kick: st.shake * 2,
  });
}
let last = 0;
const loop = (now) => {
  const dt = Math.min(0.05, (now - last) / 1000 || 0),
    gap = now - last;
  last = now;
  /* the microscope is still unless something moves */
  if (!calm && !scope.on) {
    live(dt);
    if (!st.busy) {
      st.er = 0.3 * Math.sin(now / 2600);
      if (st.view === "bullet" && st.idle) st.spin += dt * 0.22;
    }
    dirty = true;
    slow = gap < 250 ? slow * 0.95 + gap * 0.05 : slow;
    if (slow > 40 && scale > 0.5) {
      scale *= 0.82;
      slow = 16;
    }
  } /* draw fewer pixels when the graphics chip can't keep up */
  if (dirty) {
    dirty = false;
    draw(now);
  }
  requestAnimationFrame(loop);
};
const ease = (t) => t * t * (3 - 2 * t);
let skip = false;
/* f(progress) until done. Jumps to the end when skipping, or when the reader asks for less motion */
function run(ms, f) {
  if (calm || skip || !gl) {
    f(1);
    dirty = true;
    return Promise.resolve();
  }
  return new Promise((ok) => {
    const t0 = performance.now(),
      k = (t) => {
        const p = skip ? 1 : Math.min(1, Math.max(0, (t - t0) / ms));
        f(p);
        dirty = true;
        p < 1 ? requestAnimationFrame(k) : ok();
      };
    requestAnimationFrame(k);
  });
}
/* move the camera, and anything else, over ms */
function fly(ms, to, also) {
  const a = { ...cam };
  to.yaw !== undefined && (a.yaw = wrap(a.yaw - to.yaw) + to.yaw);
  return run(ms, (p) => {
    const e = ease(p);
    for (const k in to) cam[k] = k === "dist" ? a[k] * (to[k] / a[k]) ** e : lerp(a[k], to[k], e);
    also && also(e, p);
  });
}
const ends = (i) => (l) => {
  const e = D.bullets[i].edge[l];
  return [e[0] - 8, e[1] + 8];
};
async function bore(b) {
  const s = await marks(b),
    w = D.barrels[b].width;
  return gl ? skin(s, (l) => [s.C / 2 - w[l] / 2, s.C / 2 + w[l] / 2], 3) : null;
}
const say = (a, b) =>
  $("cap").replaceChildren(a, Object.assign(document.createElement("small"), { textContent: b }));
/* the set grows here and nowhere else */
const chosen = () => guns.find((g) => g.id === $("gun").value);
function addBarrel(gun) {
  const n = D.barrels.push({ gun, shots: [], width: [] }) - 1;
  addRow(n);
  return n;
}
function addShot(barrel) {
  const { shots } = D.barrels[barrel],
    i = D.bullets.push({ barrel, shot: shots.length }) - 1;
  shots.push(i);
  for (const s of ["sa", "sb"]) $(s).lastElementChild.append(new Option(NAME(i), i));
  return i;
}
const about = ({ cartridge, lands, twist, fitted }) =>
  `${cartridge}, ${COUNT[lands]} lands, ${twist} twist.` +
  (fitted ? "" : " Published size, with marks borrowed from the Beretta.");
function ui() {
  const b = D.barrels[st.b],
    f = b.shots.length,
    m = st.view === "barrel",
    v = st.view;
  $("make").disabled = st.busy;
  $("fire").textContent = st.busy ? "Skip" : `Test fire shot ${f + 1}`;
  $("duo").hidden = st.busy || v !== "bullet" || f < 2 || !gl;
  $("vb").setAttribute("aria-pressed", m);
  $("vs").setAttribute("aria-pressed", v === "bullet");
  $("vs").disabled = st.shot < 0 || st.busy;
  $("vb").disabled = st.busy;
  $("bore").disabled = st.busy;
  $("cut").disabled = $("zoom").disabled = st.busy;
  $("cutl").style.visibility = m ? "" : "hidden";
  $("save").hidden = !(v === "land" && st.copper);
  $("cutl").style.display = $("save").hidden ? "" : "none";
  for (const b of $("lands").children) b.disabled = st.busy;
  if (!st.busy && !scope.on)
    m
      ? say(
          `Barrel ${st.b + 1}, ${b.gun.name}`,
          `${about(b.gun)} ${f ? `${many(f, "test fire")} made.` : "Not fired yet."}`,
        )
      : v === "bullet"
        ? say(NAME(st.shot), "Drag to turn it. The bands with fine lines are the lands.")
        : say(
            `${st.copper ? NAME(st.shot) : `Barrel ${st.b + 1}`}, land ${st.land + 1}`,
            (st.copper
              ? `The framed patch is what gets scanned, at its true place and size. Its curve is true to scale: a radius of ${D.bullets[st.shot].curve[st.land].toFixed(2)} mm.`
              : "The framed patch is what presses into the bullet. It is the inside of a tube, so it curves the other way.") +
              ` Fine marks are drawn ${TALL} times too tall.`,
          );
  [...$("lands").children].forEach((b, l) => b.setAttribute("aria-pressed", v === "land" && l === st.land));
}
async function strip(open = 1) {
  const m = st.view === "barrel" || (st.view === "land" && !st.copper),
    s = await (m ? marks(st.b) : bullet(st.shot)),
    n = COUNT[s.n],
    box = $("lands");
  $("stripcap").textContent =
    (m
      ? `The marks the tool left on this barrel's ${n} lands.`
      : `The same marks on the bullet's ${n} lands, as scanned. The base is at the bottom.`) +
    (gl ? " Pick a land to zoom in on it." : "");
  box.replaceChildren();
  box.style.setProperty("--across", s.n);
  box.style.setProperty("--narrow", s.n > 6 ? Math.ceil(s.n / 2) : s.n);
  for (let l = 0; l < s.n; l++) {
    const f = document.createElement("button"),
      c = document.createElement("canvas");
    f.append(
      c,
      `Land ${l + 1}` + (m ? "" : `, from barrel land ${((l + D.bullets[st.shot].roll) % s.n) + 1}`),
    );
    f.disabled = st.busy || !gl;
    f.onclick = () => over(l, !m);
    box.append(f);
    const w = D.barrels[st.b].width[l],
      im = m
        ? shade(s, l, Math.round(s.C / 2 - w / 2), Math.round(s.C / 2 + w / 2))
        : shade(s, l, ...ends(st.shot)(l)),
      [g, W, H] = fit(c);
    g.imageSmoothingQuality = "high";
    g.drawImage(im, 0, 0, W, H);
    wipe(l, open);
  }
}
/* how much of a land's picture shows: a barrel's fills upward behind the tool, a bullet's right to left under the laser */
function wipe(l, p, up) {
  const c = $("lands").children[l]?.firstChild;
  if (c)
    c.style.clipPath = p >= 1 ? "" : up ? `inset(${(1 - p) * 100}% 0 0 0)` : `inset(0 0 0 ${(1 - p) * 100}%)`;
}
async function act(f) {
  if (st.busy) {
    skip = true;
    return;
  }
  st.busy = true;
  skip = false;
  $("zoom").value = 30;
  ui();
  try {
    if (scope.on) await leave();
    await f();
  } finally {
    Object.assign(st, {
      busy: false,
      heat: 0,
      hot: 0,
      gas: 0,
      cone: 0,
      wave: null,
      scan: 0,
      flash: 0,
      shake: 0,
      rod: null,
      brass: null,
      fade: 1,
      head: 0,
    });
    if (skip) bits = [];
    skip = false;
    ui();
    dirty = true;
  }
}
const dip = async (f) => {
  await run(220, (p) => (st.fade = 1 - p));
  await f();
  await run(320, (p) => (st.fade = p));
};
async function home(ms = 1100) {
  const v = st.view,
    c = cutv,
    t = st.turn,
    q = Math.round(t / TAU) * TAU;
  st.view = "barrel";
  if (v !== "barrel") strip();
  await fly(ms, HOME, (e) => {
    st.turn = lerp(t, q, e);
    setCut(lerp(c, 130, e));
  });
  st.turn = 0;
}
async function hero() {
  st.view = "bullet";
  await fly(1100, NEAR);
  st.idle = true;
  strip();
}

async function make() {
  const n = addBarrel(chosen()),
    gun = D.barrels[n].gun,
    t = await bore(n);
  if (st.view !== "barrel") await home(700);
  const c = cutv;
  await fly(500, HOME, (e) => setCut(lerp(c, 0, e)));
  say("Next on the line", "A steel blank, bored but not rifled");
  ot = bt;
  st.was = st.g;
  bt = null;
  st.by = null;
  st.ox = 0;
  await run(800, (p) => (st.ox = 330 * p * p));
  st.ox = null;
  if (ot && gl) gl.deleteTexture(ot);
  ot = null;
  await run(1000, (p) => (st.adv = PITCH * ease(p) || 1e-3));
  st.adv = 0;
  bt = t;
  st.g = shapeOf(gun);
  setCut(cutv);
  st.b = n;
  st.shot = -1;
  st.tool = -90;
  await strip(0);
  say(`Barrel ${n + 1}, ${gun.name}`, "Opened up so you can watch the cut");
  await fly(1100, { ax: -40, ay: -1, dist: 84, yaw: 0.62, pitch: 0.36, ap: 0.03 }, (e, p) => {
    setCut(140 * e);
    st.rod = lerp(-330, -74, 1 - (1 - p) ** 2);
  });
  say(
    `Barrel ${n + 1}, ${gun.name}`,
    `Cutting ${COUNT[gun.lands]} grooves. The lands between them keep the tool marks.`,
  );
  const { lands } = gun;
  await run(3600, (p) => {
    const x = lerp(-74, 82, p * 0.9 + 0.1 * ease(p));
    st.rod = x;
    st.tool = x - 2;
    st.heat = Math.min(1, p * 8) * Math.min(1, (1 - p) * 8);
    cam.ax = lerp(-40, 34, ease(p));
    cam.yaw = lerp(0.62, 0.16, ease(p));
    cam.dist = lerp(84, 92, p);
    const at = Math.max(0, Math.min(1, (x + HL) / LEN));
    for (let l = 0; l < lands; l++) wipe(l, at, 1);
    if (!skip && !calm && x > -HL && x < HL)
      for (let i = 0; i < 9; i++) {
        const a = 1.05 + rnd(-1, 1),
          y = Math.cos(a),
          z = Math.sin(a),
          v = rnd(20, 95);
        spark(
          [x - rnd(3), y * 4.4, z * 4.4],
          [rnd(-70, 25), y * v + rnd(-10, 40), z * v],
          [7, 2.6 + rnd(1.6), 0.7],
          rnd(0.35, 1.1),
          rnd(0.03, 0.09),
        );
      }
  });
  st.tool = 999;
  for (let l = 0; l < lands; l++) wipe(l, 1);
  await fly(1300, HOME, (e, p) => {
    st.rod = 82 + 430 * p * p;
    st.heat = 0;
    setCut(lerp(140, 130, e));
  });
}

async function shoot() {
  const { gun } = D.barrels[st.b],
    { lands } = gun,
    k = D.bullets.length ? 0.72 : 1,
    s = addShot(st.b),
    scan = await bullet(s),
    { sec, half, tw } = st.g ?? {},
    roll = D.bullets[s].roll * sec,
    turn = () => (st.spin = tw * st.by + roll);
  if (st.view !== "barrel") {
    st.by = null;
    await home(900);
  }
  if (gl) {
    if (st3) gl.deleteTexture(st3);
    st3 = skin(scan, ends(s), 1.6);
  }
  st.shot = s;
  say(NAME(s), "Loading. The bullet is still smooth.");
  const c = cutv;
  await fly(1200 * k, { ax: -46, ay: 0, dist: 58, yaw: 0.5, pitch: 0.42, ap: 0.045 }, (e, p) => {
    setCut(lerp(c, 150, e));
    st.by = SEAT - 70 * (1 - ease(p));
    st.brass = st.by - 5;
    turn();
  });
  /* slow: the rifling bites */
  say(NAME(s), "Slow motion. The lands press their marks into the copper.");
  let lit = false;
  await run(2300 * k, (p) => {
    const e = Math.max(0, (p - 0.1) / 0.9);
    st.by = SEAT + 19 * e * e * (0.45 + 0.55 * e);
    turn();
    st.flash = p < 0.1 ? 0 : 5 * Math.exp(-(p - 0.1) * 9) + 1.1 + 0.35 * rnd();
    st.fx = st.by - NOSE - 2;
    st.gas = Math.min(1.5, e * 7);
    st.hot = 1.3 * Math.min(1, e * 3);
    st.shake = p > 0.1 ? 0.22 * Math.exp(-(p - 0.1) * 14) : 0;
    cam.ax = lerp(-46, st.by + 2, ease(Math.min(1, p * 1.5)));
    cam.dist = lerp(58, 31, ease(p));
    cam.yaw = lerp(0.5, 0.3, p);
    cam.pitch = lerp(0.42, 0.5, p);
    if (e > 0.12 && !skip && !calm)
      for (let i = 0; i < 5; i++) {
        const a = 1.05 + rnd(-0.9, 0.9),
          y = Math.cos(a),
          q = Math.sin(a),
          v = rnd(8, 46);
        spark(
          [RIFLE + rnd(2.5), y * 4.5, q * 4.5],
          [rnd(-40, 30), y * v, q * v],
          [6, 2.4, 0.6],
          rnd(0.2, 0.6),
          rnd(0.02, 0.05),
        );
      }
  });
  const x0 = st.by;
  await run(1050 * k, (p) => {
    st.by = lerp(x0, HL + 4, p ** 1.9);
    turn();
    st.fx = st.by - NOSE - 4;
    st.flash = 1.6 + rnd(0.6);
    st.hot = lerp(1.3, 0.7, p);
    const e = ease(p);
    cam.ax = lerp(x0 + 2, HL + 4, e ** 0.8);
    cam.dist = lerp(31, 96, e);
    cam.yaw = lerp(0.3, 0.95, e);
    cam.pitch = lerp(0.5, 0.24, e);
    cam.ap = lerp(0.05, 0.035, e);
  });
  /* out of the muzzle */
  say(NAME(s), "Out of the muzzle, spinning");
  if (!skip && !calm) {
    for (let i = 0; i < 34; i++) {
      const a = rnd(TAU),
        r = rnd(26);
      puff(
        2,
        [HL + 2 + rnd(4), 0, 0],
        [rnd(40, 250), Math.cos(a) * r * 2.2, Math.sin(a) * r * 2.2],
        i % 3 ? [2.3, 0.75, 0.16] : [2.8, 1.9, 1],
        rnd(0.18, 0.55),
        rnd(2, 6),
        rnd(20, 55),
      );
    }
    for (let i = 0; i < 22; i++) {
      const a = rnd(TAU),
        r = rnd(30);
      puff(
        3,
        [HL + 2 + rnd(8), 0, 0],
        [rnd(15, 120), Math.cos(a) * r + 6, Math.sin(a) * r],
        [0.11, 0.13, 0.14],
        rnd(1.4, 3.2),
        rnd(3, 7),
        rnd(7, 18),
      );
    }
    for (let i = 0; i < 150; i++) {
      const a = rnd(TAU),
        v = rnd(90);
      spark(
        [HL + 2, 0, 0],
        [rnd(60, 330), Math.cos(a) * v + 20, Math.sin(a) * v],
        [8, 3.4, 1],
        rnd(0.3, 1.3),
        rnd(0.03, 0.09),
      );
    }
  }
  const y0 = cam.yaw,
    d0 = cam.dist,
    a0 = cam.ax;
  await run(2700 * k, (p) => {
    const q = 1 - (1 - p) ** 2.4;
    st.by = lerp(HL + 4, HERO, q);
    turn();
    st.fx = HL + 6;
    st.flash = p < 0.5 ? 17 * Math.exp(-p * 16) : 0;
    st.shake = 1.1 * Math.exp(-p * 13);
    st.gas = 1.5 * Math.max(0, 1 - p * 4);
    st.wave = p < 0.45 ? p / 0.45 : null;
    st.cone = 0.55 * Math.min(1, p * 6) * (1 - q) ** 0.8;
    st.hot = 0.7 * (1 - p);
    const e = ease(Math.min(1, p * 1.15));
    cam.ax = lerp(a0, st.by - 1.2 * e, ease(Math.min(1, p * 3)));
    cam.ay = -0.3 * e;
    cam.dist = lerp(d0, NEAR.dist, e);
    cam.yaw = lerp(y0, NEAR.yaw, e);
    cam.pitch = lerp(0.24, NEAR.pitch, e);
    cam.ap = lerp(0.035, NEAR.ap, e);
    cam.fit = lerp(HOME.fit, NEAR.fit, e);
  });
  st.brass = null;
  st.by = HERO;
  st.view = "bullet";
  await strip(0);
  /* one turn under the laser */
  say(NAME(s), "Scanning each land as the bullet turns");
  const s0 = st.spin,
    go = TAU + 0.5,
    wait = Array.from(
      { length: lands },
      (_, l) => (((LASER - s0 - l * sec - tw * 3.95 - half) % TAU) + TAU) % TAU,
    );
  await run(4200 * k, (p) => {
    const a = go * p;
    st.spin = s0 + a;
    st.scan = Math.min(1, p * 10) * Math.min(1, (1 - p) * 12);
    wait.forEach((w, l) => wipe(l, Math.max(0, Math.min(1, (a - w) / (2 * half)))));
    cam.yaw = NEAR.yaw + 0.3 * Math.sin(p * Math.PI);
    cam.dist = NEAR.dist - 6 * Math.sin(p * Math.PI);
    cam.pitch = NEAR.pitch + 0.1 * Math.sin(p * Math.PI);
  });
  for (let l = 0; l < lands; l++) wipe(l, 1);
  st.scan = 0;
  await run(1100 * k, (p) => (st.er = 1.5 * Math.sin(p * Math.PI)));
  st.idle = true;
}

/* down the middle of the barrel, breech end first in view */
async function through() {
  if (st.view !== "barrel") await home(700);
  const c = cutv;
  st.by = null;
  await fly(1100, { ax: 98, ay: 0, dist: 20, yaw: Math.PI / 2, pitch: 0, fit: 0, ap: 0.006, fov: 0.7 }, (e) =>
    setCut(lerp(c, 0, e)),
  );
  say(
    `Barrel ${st.b + 1}, ${D.barrels[st.b].gun.name}`,
    `Down the bore. The ${COUNT[st.g?.n ?? 6]} raised bands are the lands.`,
  );
  await run(6200, (p) => {
    const e = ease(p);
    cam.ax = lerp(98, -66, e);
    cam.fov = lerp(0.7, 1.35, Math.min(1, p * 3));
    st.head = Math.min(1, p * 5) * 1.1 + 1e-3;
    st.er = p * 4;
    st.fx = lerp(-70, -40, e);
    st.flash = 0.9;
  });
  await dip(() => {
    st.head = st.flash = 0;
    Object.assign(cam, HOME);
    setCut(130);
  });
}
/* puts any barrel or bullet of the set on the stage */
async function show(b, i = -1) {
  const t = await bore(b),
    scan = i < 0 ? null : await bullet(i),
    { gun } = D.barrels[b];
  await dip(async () => {
    if (gl) {
      gl.deleteTexture(bt);
      if (st3) gl.deleteTexture(st3);
    }
    bt = t;
    st3 = gl && scan ? skin(scan, ends(i), 1.6) : null;
    st.g = shapeOf(gun);
    Object.assign(st, { b, shot: i, view: i < 0 ? "barrel" : "bullet", turn: 0, tool: 999, idle: true });
    st.by = i < 0 ? null : HERO;
    Object.assign(cam, i < 0 ? HOME : NEAR);
    setCut(130);
    await strip();
  });
}
async function over(l, copper) {
  await act(async () => {
    const s = await (copper ? bullet(st.shot) : marks(st.b)),
      w = D.barrels[st.b].width[l],
      [a, b] = copper ? ends(st.shot)(l) : [Math.round(s.C / 2 - w / 2), Math.round(s.C / 2 + w / 2)],
      k = copper ? "spin" : "turn",
      x = spot(copper) + PATCH / 2,
      at = copper ? FACE : OPEN + Math.PI,
      r = (copper ? 4.32 : RL) * st.g.k,
      c = cutv;
    st.idle = false;
    if (st.view === "land") await fly(600, { dist: 9 });
    const v = st[k],
      to = v + wrap(at - l * st.g.sec - st.g.tw * x - v);
    ground(s, l, Math.max(0, a), Math.min(s.C, b), copper ? D.bullets[st.shot].curve[l] : 0);
    Object.assign(st, { view: "land", land: l, copper });
    say(
      `${copper ? NAME(st.shot) : `Barrel ${st.b + 1}`}, land ${l + 1}`,
      "Zooming in on the simulated surface",
    );
    await fly(
      1900,
      {
        ax: copper ? HERO - NOSE + x : x,
        ay: r * Math.cos(at),
        az: r * Math.sin(at),
        dist: 1.9,
        yaw: copper ? 0.75 : -1.05,
        pitch: 0.42,
        fov: 0.6,
        fit: 1.25,
        ap: 0.03,
      },
      (e) => {
        st[k] = lerp(v, to, e);
        if (!copper) setCut(lerp(c, 170, e));
      },
    );
    await run(4200, (p) => {
      const e = ease(p);
      cam.yaw = copper ? lerp(0.75, -0.75, e) : lerp(-1.05, 0.95, e);
      cam.pitch = lerp(0.42, copper ? 0.55 : 0.5, e);
      cam.dist = lerp(1.9, 3.5, e);
      st.er = 0.5 * Math.sin(p * 5);
    });
  });
}
$("make").onclick = () => act(make);
$("fire").onclick = () => act(shoot);
$("vb").onclick = () => act(() => home());
$("vs").onclick = () => act(hero);
$("bore").onclick = () => act(through);
$("gl").addEventListener(
  "wheel",
  (e) => {
    e.preventDefault();
    if (!st.busy) {
      $(scope.on ? "zoom2" : "zoom").value -= e.deltaY * (e.ctrlKey ? 0.5 : 0.06);
      dirty = true;
    }
  },
  { passive: false },
);
/* the comparison microscope. It takes over the stage and gives it back */
const scope = microscope({
    gl,
    X,
    program,
    mesh,
    mul,
    run,
    dip: (f) => dip(f),
    hurry: () => (skip = true),
    cloud,
    none,
    target: () => T,
    redraw: () => (dirty = true),
    onMove: (c) => desk.live(c),
  }),
  desk = bench({
    m: scope,
    sim,
    bullets: () => scores.length,
    simulated,
    shade,
    fit,
    make$: (...a) => make$(...a),
    refresh: () => refresh(),
    redraw: () => (dirty = true),
  }),
  lined = new Map(),
  specimens = new Map();
/* a simulated bullet, ready for the microscope */
async function simulated(i) {
  if (specimens.has(i)) return specimens.get(i);
  const { z, n, C } = await bullet(i),
    b = D.bullets[i],
    { gun } = D.barrels[b.barrel],
    lines = await new Promise((done) => {
      lined.set(i, done);
      sim.postMessage({ job: "lines", index: i, lands: n });
    }),
    made = {
      id: i,
      name: NAME(i),
      note: `Simulated ${gun.name}, ${COUNT[n]} lands.`,
      gun,
      barrel: b.barrel,
      k: gun.groove_mm / 9.02,
      lean: ((gun.twist === "left" ? -1 : 1) * TAU) / gun.turn_mm,
      lines,
      lands: b.edge.map((edges, l) => ({
        z: z.subarray(l * R * C, (l + 1) * R * C),
        rows: R,
        cols: C,
        edges,
        row: D.dy / 1000,
      })),
      source: { place: at(i), names: b.edge.map((_, l) => `${file(i)}-land${l + 1}.x3p`) },
    };
  specimens.set(i, made);
  if (specimens.size > 6) {
    const [oldest] = [...specimens.keys()].filter((k) => !desk.chosen.includes(k));
    specimens.delete(oldest);
  }
  return made;
}
/* the last two shots of the barrel on the stage, or whatever two bullets there are */
function firstPair() {
  const { chosen, own } = desk,
    shots = D.barrels[st.b].shots.filter((i) => scores[i]);
  if (chosen[0] !== null && chosen[1] !== null) return [...chosen];
  if (own.size) {
    const mine = [...own.keys()];
    return [
      mine.at(-2) ?? mine[0],
      mine.length > 1 ? mine.at(-1) : st.shot >= 0 && scores[st.shot] ? st.shot : 0,
    ];
  }
  return shots.length > 1 ? shots.slice(-2) : [0, 1];
}
/* puts two bullets under the microscope */
async function examine(a, b) {
  if (st.busy || !gl) return;
  if (scope.on) {
    if (!(await desk.load(a, b))) return;
    desk.panel();
    named();
    scope.goto(desk.firstLand(), 900);
    if (wide.matches) panel("cmp");
    else panel(null);
    return;
  }
  st.busy = true;
  skip = false;
  ui();
  say("Comparison microscope", "Putting both bullets on the stage");
  try {
    await desk.load(a, b);
    await scope.enter(desk.firstLand(), () => {
      document.body.classList.add("scoped");
      desk.panel();
      panel(wide.matches ? "cmp" : null);
      named();
    });
  } finally {
    st.busy = skip = false;
    st.fade = 1;
    ui();
    refresh();
    dirty = true;
  }
}
/* who is on the stage, and whether any of it is real */
function named() {
  const [a, b] = scope.side,
    real = [a, b].filter((s) => !s.gun).length,
    stay = "on this computer unless you press Match";
  say(`${a.name} over ${b.name}`, "Drag a bullet to turn it or to slide it along.");
  $("sim").textContent = !real
    ? "Simulated. No real gun or bullet is shown."
    : real > 1
      ? `Your own scans. They stay ${stay}.`
      : `Your own scan beside a simulated bullet. It stays ${stay}.`;
}
async function leave() {
  await dip(() => {
    scope.on = false;
    scope.release();
    document.body.classList.remove("scoped");
    $("sim").textContent = "Simulated. No real gun or bullet is shown.";
    panel(null);
    Object.assign(st, { view: "barrel", turn: 0 });
    Object.assign(cam, HOME);
    st.by = null;
    setCut(130);
    strip();
  });
}
{
  /* a click during the opening shot goes straight to its end */
  const press = (f) => () => (st.busy ? (skip = true) : f()),
    pressed = (id, on) => $(id).setAttribute("aria-pressed", on),
    views = document.querySelectorAll("#bench [data-view]"),
    shown = () => views.forEach((b) => b.setAttribute("aria-pressed", b.dataset.view === scope.sees));
  $("lineup").onclick = press(() => scope.lineUp());
  for (const b of views)
    b.onclick = press(() => {
      scope.view(b.dataset.view);
      shown();
    });
  $("roll").onclick = press(() => {
    const to = scope.roll < 0.5 ? 1 : 0;
    scope.turnView(to);
    pressed("roll", !!to);
  });
  $("together").onclick = () => pressed("together", (scope.together = !scope.together));
  $("cues").onclick = press(() => {
    const to = scope.cues < 0.5 ? 1 : 0;
    scope.glide({ cues: to }, 350);
    pressed("cues", !!to);
  });
  $("light").oninput = () => {
    scope.light = -$("light").value;
    dirty = true;
  };
  $("tall").oninput = () => {
    scope.tall = +$("tall").value;
    dirty = true;
  };
  $("zoom2").oninput = () => (dirty = true);
  $("back").onclick = () => act(home);
  $("duo").onclick = () => examine(...D.barrels[st.b].shots.slice(-2));
  /* scans from files: chosen, or dropped on the page */
  const take = async (files, side) => {
    const got = await desk.read(files, side);
    if (!got) return;
    if (scope.on) {
      await desk.swap(side, got.id);
      named();
    } else if (desk.count() > 1) {
      const [a, b] = firstPair();
      examine(a, b);
    } else
      desk.tell(
        `${desk.own.get(got.id).name} is ready: ${desk.own.get(got.id).note} Now open the second one.`,
      );
  };
  $("files").onchange = (e) => take(e.target.files, desk.into());
  $("opening").onclick = () => desk.openFiles(desk.own.size ? 1 : 0);
  addEventListener("dragover", (e) => e.preventDefault());
  addEventListener("drop", (e) => {
    e.preventDefault();
    if (st.busy || !e.dataTransfer.files.length) return;
    if (!scope.on) panel("cmp");
    const box = $("gl").getBoundingClientRect();
    take(e.dataTransfer.files, scope.on && e.clientY < box.height / 2 ? 0 : 1);
  });
}
/* the glass drawer: one panel at a time */
const panel = (p) => {
  const on = !!p;
  document.body.classList.toggle("open", on);
  $("side").inert = !on;
  if (on) for (const d of $("side").children) d.hidden = d.id !== p;
  for (const b of $("tabs").querySelectorAll("button")) b.setAttribute("aria-expanded", b.dataset.p === p);
  dirty = true;
  refresh();
};
for (const b of $("tabs").querySelectorAll("button"))
  b.onclick = () => {
    if (b.getAttribute("aria-expanded") === "true") panel(null);
    else if (b.dataset.p === "cmp" && !scope.on && desk.count() > 1 && gl) examine(...firstPair());
    else panel(b.dataset.p);
  };
addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  if (document.body.classList.contains("open")) panel(null);
  else if (scope.on) act(home);
});
$("cut").oninput = () => {
  setCut(+$("cut").value);
  dirty = true;
};
$("zoom").oninput = () => (dirty = true);
{
  let g = null;
  const c = $("gl"),
    tilt = (v) => Math.max(-0.2, Math.min(1.45, v));
  c.onpointerdown = (e) => {
    if (st.busy) return;
    st.idle = false;
    g = [e.clientX, e.clientY, cam.yaw, cam.pitch];
    c.setPointerCapture(e.pointerId);
  };
  c.onpointermove = (e) => {
    if (!g || st.busy) return;
    const k = 0.008;
    cam.yaw = g[2] - (e.clientX - g[0]) * k;
    cam.pitch = tilt(g[3] + (e.clientY - g[1]) * k);
    dirty = true;
  };
  c.onpointerup = c.onpointercancel = () => (g = null);
  c.onkeydown = (e) => {
    const m = { ArrowLeft: [-0.12, 0], ArrowRight: [0.12, 0], ArrowUp: [0, 0.1], ArrowDown: [0, -0.1] }[
      e.key
    ];
    if (m && !st.busy) {
      e.preventDefault();
      st.idle = false;
      cam.yaw += m[0];
      cam.pitch = tilt(cam.pitch + m[1]);
      dirty = true;
    }
  };
}

/* each bullet's similarity to every bullet before it. NaN when the rifling differs */
const scores = [],
  find = (a, b) => scores[Math.max(a, b)]?.[Math.min(a, b)],
  sameBarrel = (a, b) => D.bullets[a].barrel === D.bullets[b].barrel;
const css = (n) => {
  const e = document.createElement("i");
  e.style.color = `var(${n})`;
  document.body.append(e);
  const c = getComputedStyle(e).color;
  e.remove();
  return c;
};
/* bullets in the order of their barrels, whatever order they were fired in */
const inOrder = () => D.barrels.flatMap((b) => b.shots).filter((i) => scores[i]);
function matrix() {
  const list = inOrder(),
    N = list.length,
    [g, W] = fit($("mx")),
    o = 26,
    q = (W - o) / N,
    ink = css("--ink"),
    im = new ImageData(N, N),
    [red, green, blue] = css("--first").match(/\d+/g),
    small = Object.assign(document.createElement("canvas"), { width: N, height: N });
  list.forEach((a, y) =>
    list.forEach((b, x) => {
      const r = find(a, b),
        light = a === b || r !== r ? 0 : 0.05 + 0.95 * Math.max(0, Math.min(1, (r - 0.2) / 0.65));
      im.data.set([red, green, blue, 255 * light], (y * N + x) * 4);
    }),
  );
  small.getContext("2d").putImageData(im, 0, 0);
  g.imageSmoothingEnabled = q < 1;
  g.drawImage(small, o, o, N * q, N * q);
  g.font = "600 13px Inter,Arial,sans-serif";
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillStyle = ink;
  g.strokeStyle = css("--second");
  g.lineWidth = Math.min(2, q);
  let from = 0,
    labeled = 0;
  D.barrels.forEach((b, n) => {
    const size = b.shots.filter((i) => scores[i]).length * q,
      at = o + from + size / 2;
    if (!size) return;
    g.strokeRect(o + from, o + from, size, size);
    /* numbers are left out where they would touch */
    if (at - labeled > 24 || !labeled) {
      g.fillText(n + 1, at, 12);
      g.fillText(n + 1, 12, at);
      labeled = at;
    }
    from += size;
  });
  const [x, y] = desk.chosen.map((i) => list.indexOf(i));
  if (x < 0 || y < 0) return;
  g.strokeStyle = ink;
  g.lineWidth = 2.5;
  for (const [a, b] of [
    [x, y],
    [y, x],
  ])
    g.strokeRect(o + b * q, o + a * q, q, q);
}
$("mx").onclick = (e) => {
  const list = inOrder(),
    box = $("mx").getBoundingClientRect(),
    q = (box.width - 26) / list.length,
    b = list[Math.floor((e.clientX - box.left - 26) / q)],
    a = list[Math.floor((e.clientY - box.top - 26) / q)];
  if (a !== undefined && b !== undefined && a !== b) examine(a, b);
};
/* what the set looks like as a whole */
function summary() {
  const same = [],
    other = [];
  let unlike = 0;
  scores.forEach((row, b) =>
    row.forEach((s, a) => {
      if (s !== s) unlike++;
      else (sameBarrel(a, b) ? same : other).push(s);
    }),
  );
  const say = (v, who) => {
    if (!v.length) return [];
    v.sort((x, y) => x - y);
    return [
      `${who} barrel${who === "Same" ? "" : "s"}, middle similarity ${v[v.length >> 1].toFixed(2)} over ${many(v.length, "pair")}.`,
    ];
  };
  const text = [...say(same, "Same"), ...say(other, "Different")];
  if (same.length && other.length)
    text.push(
      `${many(same.filter((s) => s < other.at(-1)).length, "same-barrel pair")} below the best different-barrel pair.`,
    );
  if (unlike) text.push(`${many(unlike, "pair")} left blank, because the rifling is different.`);
  $("sum").textContent = text.join(" ");
}

/* the data panel: a drawer for each barrel, filled when it is opened */
const make$ = (tag, more, ...inside) => {
    const e = Object.assign(document.createElement(tag), more);
    e.append(...inside);
    return e;
  },
  button = (text, onclick, label = text) => {
    const b = make$("button", { onclick, type: "button" }, text);
    b.setAttribute("aria-label", label);
    return b;
  },
  /* the same names as the command gives its files */
  file = (i) => {
    const pad = (n, l) => String(n + 1).padStart(l, "0"),
      { barrel, shot } = D.bullets[i];
    return `SIMULATED-barrel${pad(barrel, 3)}-shot${pad(shot, 2)}`;
  },
  at = (i) => place(D.bullets[i].barrel, D.bullets[i].shot),
  onStage = (b, i) => {
    if (st.busy) return;
    if (!wide.matches) panel(null);
    act(() => show(b, i));
  };
function addRow(n) {
  const row = make$("details", {}, make$("summary"), make$("div"));
  row.ontoggle = () => fillRow(n);
  $("rows").append(row);
}
function fillRow(n) {
  const row = $("rows").children[n],
    { gun, shots } = D.barrels[n],
    done = shots.filter((i) => scores[i]);
  D.barrels[n].listed = done.length;
  row.firstChild.replaceChildren(
    make$("b", {}, `Barrel ${n + 1}`),
    ` ${gun.name}, ${gun.cartridge}`,
    make$("span", {}, many(done.length, "bullet")),
  );
  if (!row.open) return;
  const table = make$(
    "table",
    {},
    make$("caption", {}, `${gun.lands} lands, ${gun.twist} twist, bore ${gun.bore_mm} mm`),
  );
  for (const i of done) {
    const b = D.bullets[i],
      name = `Shot ${b.shot + 1}`;
    table.append(
      make$(
        "tbody",
        {},
        make$(
          "tr",
          {},
          make$(
            "th",
            { colSpan: 5, scope: "rowgroup" },
            name,
            button("Show", () => onStage(n, i), `Show ${NAME(i)}`),
            button("All files", () => pack([i], file(i)), `Save all files of ${NAME(i)}`),
          ),
        ),
        make$("tr", {}, ...["Land", "Made by", "Width", "Radius", "Scan"].map((t) => make$("th", {}, t))),
        ...b.edge.map(([left, right], l) =>
          make$(
            "tr",
            {},
            ...[
              l + 1,
              `Barrel land ${((l + b.roll) % gun.lands) + 1}`,
              `${(((right - left) * 4) / 1000).toFixed(3)} mm`,
              `${b.curve[l].toFixed(2)} mm`,
              button("X3P", () => saveLand(i, l), `Save ${NAME(i)}, land ${l + 1} as X3P`),
            ].map((c) => make$("td", {}, c)),
          ),
        ),
      ),
    );
  }
  row.lastChild.replaceChildren(
    button("Show barrel", () => onStage(n), `Show barrel ${n + 1}`),
    ...(done.length
      ? [button("Save all its bullets", () => pack(done, `SIMULATED-barrel${n + 1}`)), table]
      : []),
  );
}
const saveLand = (i, land) =>
  sim.postMessage({ job: "land", place: at(i), land, name: `${file(i)}-land${land + 1}.x3p` });
let work = null;
function pack(list, name) {
  if (work) return;
  work = "pack";
  sim.postMessage({ job: "archive", places: list.map(at), name: `${name}-seed${SEED}.zip` });
  refresh();
}
const progress = (text) => ($("progress").textContent = text);
/* many barrels and shots at once, without the show */
async function bulk(gun, barrels, shots) {
  if (work) return;
  work = "bulk";
  refresh();
  const total = barrels * shots;
  let made = 0;
  for (let b = 0; b < barrels && work; b++) {
    const n = addBarrel(gun);
    for (let s = 0; s < shots && work; s++) {
      const i = addShot(n);
      await new Promise((done) => {
        measured.set(i, done);
        sim.postMessage({ job: "bullet", index: i, place: at(i), brief: true });
      });
      progress(`${++made} of ${many(total, "bullet")} made`);
    }
  }
  work = null;
  progress(`${many(made, "bullet")} made.`);
  refresh();
}
const measured = new Map();
$("bulk").onsubmit = (e) => {
  e.preventDefault();
  bulk(
    guns.find((g) => g.id === $("bgun").value),
    +$("bbarrels").value,
    +$("bshots").value,
  );
};
$("stop").onclick = () => {
  if (work === "pack") sim.postMessage({ job: "stop" });
  work = null;
};
for (const b of document.querySelectorAll(".starter")) b.onclick = () => bulk(chosen(), 6, 4);
$("zip").onclick = () => pack(inOrder(), "SIMULATED-bullets");
$("csv").onclick = () => sim.postMessage({ job: "table", name: `SIMULATED-lands-seed${SEED}.csv` });

/* redraws whatever is open, a few times a second at most */
let due = 0;
const refresh = () => {
  due ||= setTimeout(() => {
    due = 0;
    const n = scores.length;
    $("cmp").classList.toggle("empty", !scope.on);
    $("enough").hidden = desk.count() > 1;
    $("all").classList.toggle("empty", n < 2);
    $("count").textContent =
      `${many(D.barrels.length, "barrel")} and ${many(n, "bullet")}. ` +
      (n
        ? `All the files together take about ${size$(inOrder())}.`
        : "Fire a barrel, or make many at once below.");
    $("zip").disabled = $("csv").disabled = !n || !!work;
    $("many").disabled = !!work;
    $("stop").hidden = !work;
    for (const b of document.querySelectorAll(".starter")) b.disabled = !!work;
    if (n > 1 && !$("all").hidden) {
      matrix();
      summary();
    }
    if (!$("data").hidden) D.barrels.forEach((b, n) => b.listed !== b.shots.length && fillRow(n));
  }, 150);
};
/* a Beretta land takes about 0.75 MB as an X3P file, and other lands in proportion to their width */
const size$ = (list) => {
  const mb = list.reduce((sum, i) => {
    const { gun } = D.barrels[D.bullets[i].barrel];
    return sum + (gun.lands * 0.79 * (640 + (gun.land_um - 1908.5) / 4)) / 640;
  }, 0);
  return mb < 1000 ? `${Math.round(mb)} MB` : `${(mb / 1000).toFixed(1)} GB`;
};
const heard = {
  ...desk.heard,
  lines({ index, lines }) {
    lined.get(index)?.(lines);
    lined.delete(index);
  },
  parameters(m) {
    guns = m.guns;
    for (const id of ["gun", "bgun"])
      for (const cartridge of new Set(guns.map((g) => g.cartridge)))
        $(id).append(
          make$(
            "optgroup",
            { label: cartridge },
            ...guns.filter((g) => g.cartridge === cartridge).map((g) => new Option(g.name, g.id)),
          ),
        );
    start();
  },
  barrel(m) {
    D.barrels[m.index].width = Array.from(m.widths, (w) => Math.round(w / 4));
    arrived("barrel", m.index, m.heights);
  },
  bullet(m) {
    Object.assign(D.bullets[m.index], { roll: m.roll, edge: m.edges, curve: m.radii });
    if (m.scores) scores[m.index] = m.scores;
    if (m.heights) arrived("bullet", m.index, m.heights);
    measured.get(m.index)?.();
    measured.delete(m.index);
    refresh();
  },
  progress: ({ done, total }) => progress(`${done} of ${many(total, "bullet")} packed`),
  file({ name, blob }) {
    const a = make$("a", { href: URL.createObjectURL(blob), download: name });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 6e4);
    packed(`Saved ${name}`);
  },
  stopped: () => packed("Stopped. Nothing was saved."),
  problem({ text }) {
    desk.tell(text);
    packed(text);
    say("Something went wrong", text);
  },
};
function packed(text) {
  if (work === "pack") work = null;
  progress(text);
  refresh();
}
sim.onmessage = ({ data }) => heard[data.kind](data);
sim.onerror = () =>
  say("The simulator did not start", "This page needs a browser with WebAssembly. Any current one has it.");
$("set").textContent = SEED;
$("fresh").onclick = () => (location.search = "?set=" + (1 + Math.floor(Math.random() * 999999)));
$("save").onclick = () => saveLand(st.shot, st.land);
const size = new ResizeObserver(() => {
  dirty = true;
  refresh();
});
for (const i of ["gl", "pairs", "mx"]) if ($(i)) size.observe($(i));
async function start() {
  if (!gl) {
    $("gl").remove();
    document.body.classList.add("flat");
    $("dock").append("This browser cannot draw the 3D view. Everything else still works.");
  }
  if (guns.some((g) => g.id === QUERY.get("gun"))) $("gun").value = $("bgun").value = QUERY.get("gun");
  addBarrel(chosen());
  bt = await bore(0);
  st.g = shapeOf(D.barrels[0].gun);
  if (gl) setCut(130);
  ui();
  strip();
  refresh();
  requestAnimationFrame(loop);
}
sim.postMessage({ job: "parameters" });

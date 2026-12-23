// The panel and the controls beside the comparison microscope: which bullets are on it, how well their
// lands fit, the true answer for simulated ones, and the bulletAnalyzR match.
import { match, verdict, SERVICE } from "./match.js";

const $ = (i) => document.getElementById(i),
  SIDES = [
    { pick: "sa", open: "oa", note: "na", flip: "fa" },
    { pick: "sb", open: "ob", note: "nb", flip: "fb" },
  ],
  /* the order people expect of file names: land 2 before land 10 */
  byName = new Intl.Collator("en", { numeric: true }).compare,
  mean = (v) => v.reduce((a, b) => a + b, 0) / v.length;

export function bench({ m, sim, bullets, simulated, shade, fit, make$, refresh, redraw }) {
  const own = new Map(),
    waiting = new Map(),
    chosen = [null, null];
  let answer = false,
    running = null,
    drawn = "",
    ownCount = 0;
  /* one question to the simulator at a time for each key. Its answer comes back through heard */
  const once = (key, message) => {
      if (!waiting.has(key)) {
        let done, fail;
        const promise = new Promise((ok, no) => ([done, fail] = [ok, no]));
        waiting.set(key, { promise, done, fail });
        sim.postMessage(message);
      }
      return waiting.get(key).promise;
    },
    answered = (key, value) => {
      waiting.get(key)?.done(value);
      waiting.delete(key);
    },
    bullet = (id) => (typeof id === "number" ? simulated(id) : own.get(id)),
    parse = (v) => (v.startsWith("own") ? v : +v);

  /* ---- which bullets ---- */
  function list() {
    for (const { pick } of SIDES)
      $(pick).firstElementChild.replaceChildren(...[...own.values()].map((s) => new Option(s.name, s.id)));
    for (const { pick } of SIDES) $(pick).firstElementChild.hidden = !own.size;
  }
  const count = () => bullets() + own.size;
  /* puts two bullets on the stage. Gives false when something newer was asked for meanwhile */
  async function load(a, b) {
    [chosen[0], chosen[1]] = [a, b];
    const [A, B] = await Promise.all([bullet(a), bullet(b)]),
      fits = await once(`compared ${a} ${b}`, { job: "compare", a, b });
    if (chosen[0] !== a || chosen[1] !== b) return false;
    /* a bullet from files does not say how its gun was rifled, so it is drawn like the one beside it */
    const known = [A, B].find((s) => s.gun),
      shape = known ?? {
        k: mean([A.k, B.k]) > 1.18 ? 1.27 : mean([A.k, B.k]) > 1.06 ? 1.13 : 1,
        lean: 0.025,
      };
    for (const s of [A, B]) if (!s.gun) Object.assign(s, { k: shape.k, lean: shape.lean });
    m.fit = null;
    m.place(0, A);
    m.place(1, B);
    m.fit = fits;
    answer = false;
    drawn = "";
    stop();
    $("verdict").replaceChildren();
    SIDES.forEach(({ pick, note, flip }, i) => {
      const s = [A, B][i];
      $(pick).value = String(chosen[i]);
      $(note).textContent = s.note;
      $(flip).hidden = !!s.gun;
    });
    return true;
  }
  /* another bullet on one side, while the microscope is open */
  async function swap(side, id) {
    const next = [...chosen];
    next[side] = id;
    if (next[0] === next[1]) next[1 - side] = chosen[side];
    if (!(await load(...next))) return;
    panel();
    m.goto(next[0] === chosen[0] ? firstLand() : 0, 700);
    redraw();
  }
  /* the land that fits best, a good place to start */
  function firstLand() {
    const { best, fits } = m.fit,
      each = best ? best.lands : fits.map((row) => Math.max(...row.map((f) => f[0])));
    return each.reduce((x, v, l) => (v > each[x] ? l : x), 0);
  }

  /* ---- scans from files ---- */
  let into = 1;
  const input = $("files");
  function openFiles(side) {
    into = side;
    input.value = "";
    input.click();
  }
  async function read(files, side) {
    const scans = [...files].filter((f) => /\.x3p$/i.test(f.name)).sort((a, b) => byName(a.name, b.name));
    if (!scans.length) return tell("Choose X3P files: one for each land of the bullet, or one ribbon scan.");
    const id = `own${++ownCount}`;
    tell(`Reading ${scans.length === 1 ? scans[0].name : `${scans.length} files`}`);
    try {
      await once(id, { job: "open", id, files: scans });
    } catch (error) {
      return tell(error.message);
    }
    own.get(id).files = scans;
    list();
    tell("");
    refresh();
    return { id, side };
  }
  const tell = (text) => {
    $("reading").textContent = text;
    $("reading").hidden = !text;
  };
  /* what the simulator read becomes a bullet like any other */
  function arrived({ id, lands, lines, heights, names, turned }) {
    let from = 0;
    const old = own.get(id),
      made = lands.map(({ rows, cols, edges, row_um }) => {
        const z = heights.subarray(from, (from += rows * cols));
        return { z, rows, cols, edges, row: row_um / 1000 };
      }),
      radius = lands.map((l) => l.radius).sort((a, b) => a - b)[lands.length >> 1],
      name = old?.name ?? `Your bullet ${own.size + 1}`;
    own.set(id, {
      ...old,
      id,
      name,
      lands: made,
      lines,
      k: radius / 4.32,
      ribbon: names.length === 1 && lands.length > 1,
      note:
        `${lands.length} ${lands.length === 1 ? "land" : "lands"} from ${names.length === 1 ? names[0] : `${names.length} files, in the order of their names`}` +
        (turned ? ", turned end for end." : ".") +
        (lands.some((l) => l.simulated) ? " The file says SIMULATED." : ""),
      real: !lands.some((l) => l.simulated),
      tex: null,
    });
    answered(id);
  }

  /* ---- how well they fit ---- */
  const pairs = $("pairs");
  /* a small picture of each pair of lands at this rotation, the first bullet above and the second below */
  function thumbnails() {
    const [a, b] = m.side,
      n = m.slots(),
      turn = (((m.facing(1).l - m.facing(0).l) % n) + n) % n,
      key = [a.id, b.id, turn, b.turned, pairs.clientWidth].join();
    if (key === drawn) return;
    drawn = key;
    pairs.style.setProperty("--across", a.lands.length);
    pairs.style.setProperty("--narrow", a.lands.length > 6 ? Math.ceil(a.lands.length / 2) : a.lands.length);
    pairs.replaceChildren(
      ...a.lands.map((land, l) => {
        const j = (l + turn) % n,
          other = b.lands[j],
          [agree, shift] = m.fit.fits[l][j] ?? [0, 0],
          canvas = make$("canvas"),
          bar = make$("i"),
          button = make$(
            "button",
            { type: "button", onclick: () => go(l) },
            canvas,
            make$("span", { className: "bar" }, bar),
            make$("b", {}, `A${l + 1}`),
            other ? " over " : " alone",
            ...(other ? [make$("i", { className: "second" }, `B${j + 1}`)] : []),
          );
        button.title = other ? `Best line agreement of this pair: ${agree.toFixed(2)}` : "";
        bar.style.width = `${Math.max(0, agree) * 100}%`;
        requestAnimationFrame(() => {
          if (!canvas.isConnected) return;
          const [g, W, H] = fit(canvas),
            [x0, x1] = land.edges,
            draw = (s, from, y, h) => {
              g.save();
              g.beginPath();
              g.rect(0, y, W, h);
              g.clip();
              g.drawImage(shade({ z: s.z, C: s.cols, rows: s.rows }, 0, from, from + x1 - x0), 0, 0, W, H);
              g.restore();
            };
          g.imageSmoothingQuality = "high";
          draw(land, x0, 0, H / 2);
          if (other) {
            const at = (other.edges[0] + other.edges[1]) / 2 - (x1 - x0) / 2 - shift;
            draw(other, Math.round(at), H / 2, H / 2);
          }
          g.fillStyle = "#e9c27f";
          g.fillRect(0, H / 2 - 0.5, W, 1);
        });
        return button;
      }),
    );
  }
  /* brings a pair to the front as it lies now, at the best place for its lines */
  function go(l) {
    const n = m.slots(),
      j = (l + m.facing(1).l - m.facing(0).l + n) % n;
    m.goto(l, 900, j);
  }
  const put = (id, text) => {
    if ($(id).textContent !== text) $(id).textContent = text;
  };
  let was = null;
  /* of 100 pairs of lands that do not belong together, 95 agree less than this */
  const ALIKE = 0.5;
  const TIPS = {
    close:
      "Drag a bullet across to turn it, or up and down to slide it. Hold Shift to tilt the view. Gold marks lines that meet.",
    angle: "Where one bullet stands higher at the hairline, its cut face shows: blue for A, gold for B.",
    whole:
      "The marks are stretched along each bullet to make them easy to see. A gold arc means two lands agree well.",
  };
  /* called for every picture. Only what changed is written */
  function live(c) {
    thumbnails();
    put("tip", TIPS[m.sees]);
    [...pairs.children].forEach((b, l) => {
      const on = String(l === c.l && m.near > 0.5);
      if (b.getAttribute("aria-pressed") !== on) b.setAttribute("aria-pressed", on);
    });
    const guide = $("guide");
    let text = "",
      way = 0,
      good = false;
    if (c.empty) text = m.busy ? "" : "No scan here. Turn to another land.";
    else if (m.near > 0.5) {
      const um = Math.abs(c.away) * 4;
      if (c.fits && um > 6) {
        text = `Turn B ${um < 1000 ? `${Math.round(um)} µm` : `${(um / 1000).toFixed(1)} mm`}`;
        way = Math.sign(c.away);
      } else if (c.fits) good = true;
      else {
        const n = m.slots();
        let steps = (m.partner(c.l) - c.m + n) % n;
        if (steps > n / 2) steps -= n;
        /* the next land lies to the right, so B turns left to bring it here */
        way = -Math.sign(steps);
        text = `Turn B by ${Math.abs(steps)} ${Math.abs(steps) === 1 ? "land" : "lands"}`;
      }
      if (good) {
        const lines = `${c.meets.length} of ${Math.min(c.tops[0].length, c.tops[1].length)} lines meet`;
        text = c.best < ALIKE ? `The best place for these two. Only ${lines}` : `Lined up. ${lines}`;
      }
    }
    const show = !!text && m.cues > 0.5 && !m.busy;
    if (guide.dataset.key !== `${text} ${way} ${show} ${good}`) {
      guide.dataset.key = `${text} ${way} ${show} ${good}`;
      guide.className = good ? "good" : "";
      guide.hidden = !show;
      guide.replaceChildren(
        ...(way < 0 ? [make$("span", { className: "arrow" }, m.roll > 0.5 ? "↓" : "←")] : []),
        make$("span", {}, text),
        ...(way > 0 ? [make$("span", { className: "arrow" }, m.roll > 0.5 ? "↑" : "→")] : []),
      );
    }
    if ($("cmp").hidden || c.empty) return;
    const now = Math.max(0, c.agree);
    if (was === `${c.key} ${c.shift}`) return;
    was = `${c.key} ${c.shift}`;
    put("score", now.toFixed(2));
    put(
      "scorefor",
      `Land ${c.l + 1} of A over land ${c.m + 1} of B, as they lie now. The best they can reach is ${c.best.toFixed(2)}.`,
    );
    $("bar").style.width = `${now * 100}%`;
    $("mark").style.left = `${Math.max(0, c.best) * 100}%`;
  }
  /* the parts of the panel that change only with the bullets */
  function panel() {
    const [a, b] = m.side;
    if (!a || !b) return;
    was = null;
    const { best } = m.fit,
      both = a.gun && b.gun;
    put(
      "whole",
      best
        ? `All ${best.lands.length} land pairs together: ${best.similarity.toFixed(2)} at the best rotation.`
        : both || a.lands.length === b.lands.length
          ? "The rifling is different, so one barrel cannot have fired both."
          : `A has ${a.lands.length} lands and B has ${b.lands.length}, so only single lands are compared.`,
    );
    $("truthbox").hidden = !both;
    put(
      "truth",
      answer
        ? a.barrel === b.barrel
          ? "Both were fired from the same barrel."
          : "They were fired from different barrels."
        : "",
    );
    $("show").textContent = answer ? "Hide the answer" : "Show the answer";
    const ribbons = !!a.ribbon && !!b.ribbon;
    $("vendorbox").hidden = !ribbons;
    $("matchnote").textContent =
      both || !a.real || !b.real
        ? "The model learned from real bullets, and simulated ones can fool it. In a small test it called two bullets from different barrels a match."
        : "";
  }
  $("show").onclick = () => {
    answer = !answer;
    panel();
  };

  /* ---- the match by bulletAnalyzR ---- */
  async function filesOf(s) {
    if (!s.gun) {
      /* the service takes the lands in the order of the names, as they were read */
      return { files: s.files, ribbon: s.ribbon };
    }
    const files = await once(`files ${s.id}`, { job: "files", id: s.id, ...s.source });
    return { files, ribbon: false };
  }
  function stop() {
    running?.abort();
    running = null;
    $("match").textContent = "Match with bulletAnalyzR";
    $("matching").hidden = true;
  }
  $("match").onclick = async () => {
    if (running) return stop();
    const me = (running = new AbortController()),
      [a, b] = m.side,
      tell = ({ message, progress = 0 }) => {
        $("matching").hidden = false;
        $("stage").textContent = `${message ?? "Working"}. This can take a few minutes.`;
        $("part").style.width = `${Math.max(3, progress * 100)}%`;
      };
    $("verdict").replaceChildren();
    $("match").textContent = "Stop waiting";
    try {
      tell({ message: "Getting the scans ready" });
      const files = await Promise.all([filesOf(a), filesOf(b)]);
      if (me !== running) return;
      const result = await match(...files, { vendor: $("vendor").value, tell, signal: me.signal });
      if (me === running) report(verdict(result));
    } catch (error) {
      if (me !== running) return;
      $("verdict").replaceChildren(
        make$("b", {}, "No result"),
        make$(
          "p",
          { className: "small" },
          error instanceof TypeError
            ? "The bulletAnalyzR server could not be reached. Check your connection and try again."
            : error.message,
        ),
      );
    }
    if (me === running) stop();
  };
  function report({ score, threshold, title, text, version }) {
    const meter = make$("div", { className: "bar meter" }, make$("i"));
    if (score !== null) meter.firstChild.style.width = `${score * 100}%`;
    if (threshold !== null) {
      const line = make$("u", { title: "The model's threshold" });
      line.style.left = `${threshold * 100}%`;
      meter.append(line);
    }
    $("verdict").replaceChildren(
      ...(score === null ? [] : [make$("div", { className: "score" }, score.toFixed(2))]),
      make$("b", {}, title),
      ...(score === null ? [] : [meter]),
      make$(
        "p",
        { className: "small" },
        text + (threshold === null ? "" : ` The threshold is ${threshold.toFixed(2)}.`),
        version ? ` Model ${version}.` : "",
        " It supports a decision and does not replace one.",
      ),
    );
  }
  $("where").textContent = new URL(SERVICE).host;

  /* ---- buttons ---- */
  SIDES.forEach(({ pick, open, flip }, side) => {
    $(pick).onchange = () => swap(side, parse($(pick).value));
    $(open).onclick = () => openFiles(side);
    $(flip).onclick = async () => {
      const id = chosen[side],
        s = own.get(id);
      await once(id, { job: "turn", id });
      m.forget(s);
      swap(side, id);
    };
  });

  return {
    list,
    count,
    load,
    swap,
    panel,
    live,
    read,
    openFiles,
    firstLand,
    chosen,
    tell,
    into: () => into,
    own,
    heard: {
      own: arrived,
      compared: ({ a, b, best, fits }) => answered(`compared ${a} ${b}`, { best, fits }),
      files: ({ id, files }) => answered(`files ${id}`, files),
      reading: ({ done, total }) => total > 1 && tell(`Read ${done} of ${total} files`),
      refused({ id, text }) {
        waiting.get(id)?.fail(Error(text));
        waiting.delete(id);
      },
    },
  };
}

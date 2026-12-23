// Runs the simulator away from the page, so the page stays smooth while it works.
//
// Every barrel and bullet is named by gun, seed and number, so any of them can be made again in a
// moment. Only what is small is kept, which is why a set can be as large as anyone likes.
import init, { Archive, Barrel, Scans, parameters, table_header } from "./pkg/truebore_wasm.js";

const loaded = init();
/** Seed of the barrel pictured in the documentation. */
const EXAMPLE = 13;
/** The line patterns of every bullet so far, for comparison, and its lines of lands.csv. */
const signatures = [];
const rows = [];
let stopped = false;
/** The bullets that came from files. */
const own = new Map();
/** The line patterns of a bullet, by its number if it is simulated or its name if it came from files. */
const signature = (id) => (typeof id === "number" ? signatures[id] : own.get(id).signature);

/** Sends the lands of a bullet that came from files. */
function sendOwn(id) {
  const { scans, signature, names, turned } = own.get(id);
  const heights = scans.heights();
  const lands = JSON.parse(scans.about());
  const lines = lands.map((_, l) => signature.line(l));
  postMessage({ kind: "own", id, lands, names, turned, lines, heights }, [heights.buffer]);
}

/** The barrels used last. */
const barrels = new Map();
const KEPT_BARRELS = 4;

function barrelAt({ gun, seed, barrel }) {
  const key = `${gun} ${seed} ${barrel}`;
  const made = barrels.get(key) ?? new Barrel(gun, seed, barrel, "");
  barrels.delete(key);
  barrels.set(key, made);
  if (barrels.size > KEPT_BARRELS) {
    const [oldest, unused] = barrels.entries().next().value;
    barrels.delete(oldest);
    unused.free();
  }
  return made;
}

const jobs = {
  /** The marks on one barrel. */
  barrel({ index, place }) {
    const barrel = barrelAt(place);
    const heights = barrel.marks();
    postMessage({ kind: "barrel", index, widths: barrel.widths(), heights }, [heights.buffer]);
  },

  /** Fires a bullet. The first time, it is also scored against every bullet before it. A brief answer leaves out the heights. */
  bullet({ index, place, brief }) {
    const bullet = barrelAt(place).fire(place.shot);
    let scores;
    if (index === signatures.length) {
      const signature = bullet.signature();
      scores = Float32Array.from(signatures, (other) => other.similarity(signature) ?? NaN);
      signatures.push(signature);
      rows.push(bullet.rows());
    }
    const heights = brief ? undefined : bullet.heights();
    const edges = bullet.edges();
    postMessage(
      {
        kind: "bullet",
        index,
        roll: bullet.roll,
        edges: Array.from({ length: edges.length / 2 }, (_, l) => [edges[2 * l], edges[2 * l + 1]]),
        radii: bullet.radii(),
        heights,
        scores,
      },
      brief ? [] : [heights.buffer],
    );
    bullet.free();
  },

  /** Reads the land scans of one bullet, in order around it. */
  async open({ id, files }) {
    const scans = new Scans();
    for (const file of files) {
      try {
        scans.add(new Uint8Array(await file.arrayBuffer()));
      } catch (error) {
        scans.free();
        return postMessage({ kind: "refused", id, text: `${file.name}: ${error.message}` });
      }
      postMessage({ kind: "reading", id, done: files.indexOf(file) + 1, total: files.length });
    }
    own.set(id, { scans, signature: scans.signature(), names: files.map((f) => f.name), turned: false });
    sendOwn(id);
  },

  /** Turns a bullet that came from files end for end. */
  turn({ id }) {
    const bullet = own.get(id);
    bullet.scans.turn();
    bullet.signature.free();
    Object.assign(bullet, { signature: bullet.scans.signature(), turned: !bullet.turned });
    bullet.names.reverse();
    sendOwn(id);
  },

  /** How two bullets fit together, whichever way they came here. */
  compare({ a, b }) {
    postMessage({ kind: "compared", a, b, ...JSON.parse(signature(a).compare(signature(b))) });
  },

  /** The line pattern of each land of a simulated bullet. */
  lines({ index, lands }) {
    postMessage({
      kind: "lines",
      index,
      lines: Array.from({ length: lands }, (_, l) => signature(index).line(l)),
    });
  },

  /** Every land of a simulated bullet as X3P files, for the matching service. */
  files({ id, place, names }) {
    const bullet = barrelAt(place).fire(place.shot);
    postMessage({ kind: "files", id, files: names.map((name, l) => new File([bullet.x3p(l)], name)) });
    bullet.free();
  },

  /** One land as an X3P file. */
  land({ place, land, name }) {
    const bullet = barrelAt(place).fire(place.shot);
    postMessage({ kind: "file", name, blob: new Blob([bullet.x3p(land)]) });
    bullet.free();
  },

  /** Any number of bullets in one zip file, with their scans, pictures and true answers. */
  async archive({ places, name }) {
    const archive = new Archive();
    const pieces = [];
    stopped = false;
    for (const place of places) {
      const bullet = barrelAt(place).fire(place.shot);
      // A blob can wait on disk, so a large file does not fill the memory.
      pieces.push(new Blob([archive.add(bullet)]));
      bullet.free();
      postMessage({ kind: "progress", done: pieces.length, total: places.length });
      // Lets other requests in between two bullets.
      await new Promise((next) => setTimeout(next));
      if (stopped) return postMessage({ kind: "stopped" });
    }
    pieces.push(archive.finish());
    postMessage({ kind: "file", name, blob: new Blob(pieces, { type: "application/zip" }) });
  },

  /** Ends the zip file that is being made. */
  stop() {
    stopped = true;
  },

  /** The true answers for every bullet so far. */
  table({ name }) {
    postMessage({ kind: "file", name, blob: new Blob([table_header(), ...rows], { type: "text/csv" }) });
  },

  /** Every gun and every setting. */
  parameters() {
    postMessage({ kind: "parameters", ...JSON.parse(parameters()) });
  },

  /** Pictures that show what one setting does. Everything else is held still. */
  preview({ id, gun, recipe, view }) {
    const make = (index) => new Barrel(gun, EXAMPLE, index, JSON.stringify(recipe));
    const barrel = make(0);
    const lands = Array.from(barrel.widths(), (_, l) => l);
    const views = {
      marks: () => [barrel.picture(0)],
      lands: () => lands.map((l) => barrel.picture(l)),
      bullet: () => {
        const bullet = barrel.fire(0);
        return lands.map((l) => bullet.picture(l));
      },
      barrels: () => [barrel.picture(0), make(1).picture(0)],
      scan: () => [barrel.fire(0).picture(0)],
      shots: () => [0, 1, 2].map((s) => barrel.fire(s).picture(0)),
    };
    const pictures = views[view]().map((p) => ({ width: p.width, rgba: p.rgba() }));
    postMessage({ kind: "preview", id, pictures });
  },
};

onmessage = async ({ data }) => {
  await loaded;
  try {
    await jobs[data.job](data);
  } catch (error) {
    postMessage({ kind: "problem", text: error.message });
  }
};

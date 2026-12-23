// Runs the simulator away from the page, so the page stays smooth while it works.
import init, { Gun, parameters } from "./pkg/truebore_wasm.js";

const loaded = init();
/** Seed of the barrel pictured in the documentation. */
const EXAMPLE = 13;
/** Every bullet of the set, kept for comparison and for saving. */
const shots = [];

const jobs = {
  /** Makes a whole set, one barrel at a time, and scores each bullet against all before it. */
  set({ seed, barrels, perBarrel }) {
    for (let b = 0; b < barrels; b++) {
      const gun = new Gun(seed, b, "");
      const marks = gun.marks();
      postMessage({ kind: "barrel", index: b, widths: gun.widths(), marks }, [marks.buffer]);
      for (let s = 0; s < perBarrel; s++) {
        const index = shots.length;
        const shot = gun.fire(s);
        const scores = shots.map((other) => other.similarity(shot));
        shots.push(shot);
        const heights = shot.heights();
        const edges = shot.edges();
        postMessage(
          {
            kind: "bullet",
            index,
            roll: shot.roll,
            edges: Array.from({ length: 6 }, (_, l) => [edges[2 * l], edges[2 * l + 1]]),
            radii: shot.radii(),
            heights,
            scores,
          },
          [heights.buffer],
        );
      }
      gun.free();
    }
    postMessage({ kind: "done" });
  },

  /** One land as an X3P file. */
  save({ index, land }) {
    postMessage({ kind: "file", index, land, bytes: shots[index].x3p(land) });
  },

  /** Every setting, for the documentation. */
  parameters() {
    postMessage({ kind: "parameters", ...JSON.parse(parameters()) });
  },

  /** Pictures that show what one setting does. Everything else is held still. */
  preview({ id, recipe, view }) {
    const gun = new Gun(EXAMPLE, 0, JSON.stringify(recipe));
    const lands = [0, 1, 2, 3, 4, 5];
    const make = {
      marks: () => [gun.picture(0)],
      lands: () => lands.map((l) => gun.picture(l)),
      bullet: () => {
        const shot = gun.fire(0);
        return lands.map((l) => shot.picture(l));
      },
      barrels: () => [gun.picture(0), new Gun(EXAMPLE, 1, JSON.stringify(recipe)).picture(0)],
      scan: () => [gun.fire(0).picture(0)],
      shots: () => [0, 1, 2].map((s) => gun.fire(s).picture(0)),
    }[view];
    const pictures = make().map((p) => ({ width: p.width, rgba: p.rgba() }));
    postMessage({ kind: "preview", id, pictures });
  },
};

onmessage = async ({ data }) => {
  await loaded;
  jobs[data.job](data);
};

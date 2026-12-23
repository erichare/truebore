// The walk through the settings. Names, ranges and descriptions come from the simulator itself, so
// this page cannot drift from the code.

const GROUPS = {
  bore: ["The bore", "What the tool leaves in the steel. These pictures show the barrel's own marks."],
  shot: [
    "The shot",
    "What changes from one shot to the next. Where three lands are shown, they are three shots.",
  ],
  contact: ["The contact", "Where the barrel touched the bullet, and what is left where it did not."],
  base: ["The base", "The ragged strip along the bottom of every scan."],
  scan: ["The scan", "What the scanner adds, loses and shifts."],
};
/** What to picture for a setting, when it is not the usual one for its group. */
const VIEWS = {
  land_unevenness: "lands",
  shared_tooling: "barrels",
  shot_variation: "shots",
  variation_length: "shots",
  shot_spread: "shots",
  land_fickleness: "shots",
  patchiness: "shots",
  scan_stretch: "shots",
  dead_patches: "bullet",
};
/** A nearly blank land under a quiet scanner. */
const CLEAN = { mark_height: 0.3, shot_variation: 0.1, noise_height: 0.02, missing_points: 0 };
/** Other settings moved from their middle values so that an effect can be seen. The page says so. */
const STAGE = {
  debris: CLEAN,
  smears: CLEAN,
  dead_patches: { mark_height: 2 },
  variation_length: { shot_variation: 1.5 },
  patchiness: { shot_spread: 2, shot_variation: 0.6 },
  edge_reach: { contact_reach: 0.3 },
  skin_roughness: { contact_reach: 0.3 },
  residual_marks: { contact_reach: 0.3, skin_roughness: 0.1 },
  base_slant: { base_depth: 8 },
  base_drop: { base_depth: 8, base_missing: 0.3 },
  base_missing: { base_depth: 8 },
  base_roughness: { base_depth: 8, base_missing: 0.3 },
};
const CAPTIONS = {
  lands: "All six lands of the barrel.",
  bullet: "All six lands of the bullet.",
  barrels: "The same land of two barrels cut by one tool.",
  shots: "The same land on three shots.",
};

const $ = (id) => document.getElementById(id);
const worker = new Worker("worker.js", { type: "module" });
/** Canvas stacks waiting for pictures, by request id. */
const waiting = new Map();
let typical;
let requests = 0;

const element = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};
const tidy = (value) => String(Number(value.toPrecision(value < 0.001 ? 2 : 3)));

/** The value at a slider position from 0 to 1. */
const at = (p, share) =>
  p.scale === "log" ? p.low * (p.high / p.low) ** share : p.low + (p.high - p.low) * share;
const shareOf = (p, value) =>
  p.scale === "log" ? Math.log(value / p.low) / Math.log(p.high / p.low) : (value - p.low) / (p.high - p.low);

/** Asks for pictures of one value and puts them in `figure` when they arrive. */
function draw(figure, p, view, value) {
  return new Promise((done) => {
    const id = ++requests;
    waiting.set(id, { figure, done });
    worker.postMessage({
      job: "preview",
      gun: "beretta-92",
      id,
      view,
      recipe: { ...typical, ...STAGE[p.name], [p.name]: value },
    });
  });
}

function show({ id, pictures }) {
  const { figure, done } = waiting.get(id);
  waiting.delete(id);
  figure.querySelector(".pictures").replaceChildren(
    ...pictures.map(({ width, rgba }) => {
      const canvas = element("canvas", { width, height: rgba.length / 4 / width });
      const image = new ImageData(new Uint8ClampedArray(rgba.buffer), width);
      canvas.getContext("2d").putImageData(image, 0, 0);
      return canvas;
    }),
  );
  done();
}

function settingCard(p) {
  const view = VIEWS[p.name] ?? (p.group === "bore" ? "marks" : "scan");
  const unit = p.unit === "none" ? "" : ` ${p.unit}`;
  const label = (value) => tidy(value) + unit;
  const figure = (title, value) => {
    const caption = element(
      "figcaption",
      {},
      element("b", { textContent: title }),
      element("span", { textContent: label(value) }),
    );
    return element("figure", {}, element("div", { className: `pictures ${view}` }), caption);
  };
  const low = figure("Lowest", p.low);
  const chosen = figure("Middle fitted value", typical[p.name]);
  const high = figure("Highest", p.high);

  const slider = element("input", {
    type: "range",
    min: 0,
    max: 1,
    step: 0.01,
    value: shareOf(p, typical[p.name]),
  });
  slider.setAttribute("aria-label", `Value of ${p.name}`);
  slider.setAttribute("aria-valuetext", label(typical[p.name]));
  // Only the newest slider position is drawn, so quick drags do not pile up.
  let busy = false;
  let wanted = null;
  slider.oninput = async () => {
    wanted = at(p, slider.valueAsNumber);
    chosen.querySelector("b").textContent = "Your value";
    chosen.querySelector("span").textContent = label(wanted);
    slider.setAttribute("aria-valuetext", label(wanted));
    if (busy) return;
    busy = true;
    while (wanted !== null) {
      const value = wanted;
      wanted = null;
      await draw(chosen, p, view, value);
    }
    busy = false;
  };

  const facts = `${tidy(p.low)} to ${label(p.high)}. Middle fitted value ${tidy(typical[p.name])}.`;
  const stage = STAGE[p.name];
  const others = Object.entries(stage ?? {}).map(([name, value]) => `${name} at ${value}`);
  const staged =
    stage === CLEAN
      ? "Shown on a nearly blank land with a quiet scanner, so the dirt is easy to see."
      : stage && `Shown with ${others.join(" and ")}, to make the effect easier to see.`;
  const card = element(
    "article",
    { id: p.name },
    element("h3", {}, element("a", { href: `#${p.name}`, textContent: p.name })),
    element("p", { textContent: `${p.about} ${p.effect}` }),
    element("p", {
      className: "facts",
      textContent: [facts, CAPTIONS[view], staged].filter(Boolean).join(" "),
    }),
    element("div", { className: "row" }, low, chosen, high),
    slider,
  );
  // The pictures are made when the card is about to be seen.
  new IntersectionObserver(
    (entries, observer) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      observer.disconnect();
      draw(low, p, view, p.low);
      draw(chosen, p, view, typical[p.name]);
      draw(high, p, view, p.high);
    },
    { rootMargin: "300px" },
  ).observe(card);
  return card;
}

function build({ guns, settings, shape, typical: middle }) {
  for (const g of guns) {
    const cells = [
      element(g.fitted ? "b" : "span", { textContent: g.name }),
      element("code", { textContent: g.id }),
      g.cartridge,
      `${g.lands} ${g.twist}`,
      `${(g.land_um / 1000).toFixed(2)} mm`,
      `${g.bore_mm} mm`,
      `${g.groove_mm} mm`,
    ];
    $("guntable").append(element("tr", {}, ...cells.map((c) => element("td", {}, c))));
  }
  typical = middle;
  $("loading").remove();
  for (const [group, [title, about]] of Object.entries(GROUPS)) {
    const members = settings.filter((p) => p.group === group);
    $("settings").append(
      element("h2", { id: group, textContent: title }),
      element("p", { textContent: about }),
      ...members.map(settingCard),
    );
    const links = members.map((p) => element("a", { href: `#${p.name}`, textContent: p.name }));
    $("index").append(element("details", {}, element("summary", { textContent: title }), ...links));
  }
  for (const t of shape) {
    const cells = [
      t.name,
      t.about,
      `${tidy(t.middle)} ${t.unit}`,
      `${tidy(t.guns[0])} to ${tidy(t.guns[1])} ${t.unit}`,
    ];
    $("traits").append(element("tr", {}, ...cells.map((c) => element("td", { textContent: c }))));
  }
  // The target of a link did not exist until now.
  if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
}

worker.onmessage = ({ data }) => (data.kind === "parameters" ? build(data) : show(data));
worker.onerror = () =>
  ($("loading").textContent = "The simulator did not start. This page needs a browser with WebAssembly.");
worker.postMessage({ job: "parameters" });

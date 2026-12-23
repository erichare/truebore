// Asks the hosted bulletAnalyzR service to score two bullets. The scans are sent to its server.

/* A server on this computer can be named in the page's address. No other can, or a link could send
   someone's scans anywhere. */
const LOCAL = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/,
  asked = new URLSearchParams(location.search).get("matcher") ?? "";
/** Where the service runs. */
export const SERVICE = LOCAL.test(asked) ? asked : "https://bulletanalyzrresearch-production.up.railway.app";
/** Pause between two looks at a running job. */
const WAIT = 2500;
/** Give up after this long without a sign of life. */
const PATIENCE = 60_000;
/** Give up on a job when it has not moved for this long. */
const STUCK = 15 * 60_000;

const pause = () => new Promise((ok) => setTimeout(ok, WAIT));

async function ask(path, options) {
  const answer = await fetch(SERVICE + path, options),
    data = await answer.json().catch(() => null);
  if (!answer.ok || !data)
    throw Error(data?.error?.message ?? data?.error ?? `The service answered ${answer.status}.`);
  return data;
}

/** The server sleeps when nobody uses it. The first call only wakes it, so this asks until it answers. */
async function wake(tell, signal) {
  for (const start = Date.now(); ; ) {
    try {
      return await ask("/health", { signal });
    } catch (error) {
      if (signal.aborted || !navigator.onLine || Date.now() - start > PATIENCE) throw error;
    }
    tell({ message: "Waking the server", progress: 0 });
    await pause();
  }
}

/**
 * Sends two bullets, each { files, ribbon }, and waits for the result. `tell` hears how far along it is.
 * `vendor` names the scanner that made two ribbons.
 */
export async function match(a, b, { vendor, tell, signal }) {
  const form = new FormData();
  for (const [name, bullet] of [
    ["bullet_a", a],
    ["bullet_b", b],
  ]) {
    for (const file of bullet.files) form.append(name, file, file.name);
    form.append(`${name}_scan_type`, bullet.ribbon ? "ribbon" : "single-land");
  }
  form.append("groove_method", "auto");
  form.append("model_version", "latest");
  if (vendor) form.append("scanner_vendor", vendor);
  await wake(tell, signal);
  tell({ message: "Sending the scans", progress: 0 });
  const { job_id } = await ask("/jobs", { method: "POST", body: form, signal });
  for (let heard = Date.now(), moved = heard, step; ; ) {
    await pause();
    signal.throwIfAborted();
    let job;
    try {
      job = await ask(`/jobs/${encodeURIComponent(job_id)}`, { signal });
      heard = Date.now();
    } catch (error) {
      /* one lost answer is no reason to give up on a job that is still running */
      if (signal.aborted || Date.now() - heard > PATIENCE) throw error;
      continue;
    }
    if (job.state === "complete") return job.result;
    if (["failed", "error"].includes(job.state))
      throw Error(job.error?.message ?? job.message ?? "The comparison failed.");
    if (job.updated_at_utc !== step) [step, moved] = [job.updated_at_utc, heard];
    if (heard - moved > STUCK) throw Error("The server stopped working on these bullets. Try again later.");
    tell(job);
  }
}

/** What a result says, in plain words: { score, threshold, title, text, version }. */
export function verdict(result) {
  const { decision = {}, model } = result,
    number = (v) => (Number.isFinite(v) ? v : null),
    score = number(decision.match_probability),
    threshold = number(decision.threshold ?? model?.threshold),
    status = result.status ?? decision.status ?? "scored",
    version = model?.version ?? "";
  if (status === "not_supported_yet")
    return {
      score: null,
      threshold: null,
      version,
      title: "Not supported yet",
      text:
        {
          ribbon_vs_land: "bulletAnalyzR cannot compare a ribbon scan with land scans yet.",
          ribbon_vendors_differ:
            "bulletAnalyzR compares two ribbons only when they come from the same scanner.",
          ribbon_vendor_not_supported:
            "bulletAnalyzR reads ribbons from EvoFinder, Quantum and Cadre scanners only.",
        }[decision.reason] ??
        decision.message ??
        "bulletAnalyzR does not compare these two bullets yet.",
    };
  if (status === "experimental")
    return {
      score,
      threshold: null,
      version,
      title: "Experimental score, no match call",
      text: "Scores for ribbons are not calibrated yet, so the model makes no call.",
    };
  return {
    score,
    threshold,
    version,
    title:
      decision.is_match === true
        ? "Match indicated"
        : decision.is_match === false
          ? "No match indicated"
          : "No decision",
    text:
      decision.is_match == null
        ? (decision.message ?? "The service did not give a full decision.")
        : `The score is ${decision.is_match ? "above" : "below"} the model's threshold.`,
  };
}

import { useState } from "react";
import { Download, LockKeyhole, Save } from "lucide-react";
import "./universal.css";

type Source = {
  editor: "Film" | "Sound";
  key: string;
  project: string;
  title: string;
  samples: number;
  hash: string;
  spans: { name: string; start: number; end: number; locks?: string[] }[];
};
type Section = { owner: "audio" | "video"; end: number; label: string };
type Plan = {
  mode: "audio" | "video" | "hybrid";
  film: string | null;
  sound: string | null;
  filmHash: string | null;
  soundHash: string | null;
  sections: Section[];
};
type Revision = {
  project: string;
  revision: number;
  approved: boolean;
  created: number;
  plan: Plan;
  frames: number;
  samples: number;
  film: string | null;
  sound: string | null;
};
export type Timing = { sources: Source[]; history: Revision[] };
export const modes = {
  audio: "Audio Master",
  video: "Video Master",
  hybrid: "Hybrid",
};
const frames = (samples: number) => Math.ceil(samples / 1600);
const seconds = (samples: number) => `${(samples / 48000).toFixed(3)} s`;
function summary(samples: number) {
  return `${seconds(samples)} · ${frames(samples).toLocaleString()} frames · ${samples.toLocaleString()} samples`;
}
export function Universal({
  historyOnly,
  project,
  timing,
  busy,
  run,
}: {
  historyOnly: boolean;
  project: { id: string; name: string };
  timing: Timing;
  busy: boolean;
  run: (action: string, params: Record<string, unknown>) => Promise<void>;
}) {
  const history = timing.history.filter((h) => h.project === project.id);
  const current = history[0];
  const expected = current?.revision ?? 0;
  const locked = current?.approved;
  const options = (editor: Source["editor"]) =>
    timing.sources.filter((s) => s.editor === editor && s.samples > 0);
  function initial(editor: Source["editor"]) {
    const matches = options(editor).filter(
      (s) => s.project.toLowerCase() === project.name.toLowerCase(),
    );
    return matches.length === 1 ? matches[0].key : null;
  }
  const [film, video] = useState(current ? current.plan.film : initial("Film"));
  const [sound, audio] = useState(
    current ? current.plan.sound : initial("Sound"),
  );
  const [mode, choose] = useState<Plan["mode"]>(
    current?.plan.mode ?? (sound && !film ? "audio" : "video"),
  );
  const [sections, edit] = useState<Section[]>(current?.plan.sections ?? []);
  const [error, fail] = useState("");
  const v = timing.sources.find((s) => s.key === film),
    a = timing.sources.find((s) => s.key === sound);
  const vs = v?.samples ?? 0,
    as = a?.samples ?? 0;
  const last = frames(Math.max(vs, as));
  const samples = mode === "video" ? vs : mode === "audio" ? as : last * 1600;
  const drift =
    current &&
    [current.plan.film, current.plan.sound].some(
      (key, i) =>
        key &&
        timing.sources.find((s) => s.key === key)?.hash !==
          [current.plan.filmHash, current.plan.soundHash][i],
    );
  const shared = { project: project.id, expected };
  function source(
    editor: Source["editor"],
    key: string | null,
    change: (v: string | null) => void,
    required: boolean,
  ) {
    const list = options(editor),
      id = `source-${editor}`;
    return (
      <div>
        <label htmlFor={id}>
          {editor} timeline {required ? "(required)" : "(optional)"}
        </label>
        <select
          id={id}
          name={editor}
          value={key ?? ""}
          required={required}
          onChange={(e) => change(e.target.value || null)}
        >
          <option value="">
            {list.length ? "None selected" : `Save a timeline in ${editor}`}
          </option>
          {key && !list.some((s) => s.key === key) && (
            <option value={key} disabled>
              Earlier source unavailable
            </option>
          )}
          {list.map((s) => (
            <option key={s.key} value={s.key}>
              {editor === "Film" ? `${s.project} / ` : ""}
              {s.title} · {seconds(s.samples)}
              {editor === "Sound" ? ` · ${s.hash.slice(0, 6)}` : ""}
            </option>
          ))}
        </select>
      </div>
    );
  }
  function update(index: number, patch: Partial<Section>) {
    edit(sections.map((s, i) => (i === index ? { ...s, ...patch } : s)));
  }
  function add() {
    const start = sections.at(-1)?.end ?? 0;
    const next = v?.spans.find((s) => s.end / 1600 > start);
    const end = next ? next.end / 1600 : last;
    edit([
      ...sections,
      {
        label: next?.name ?? "",
        owner: end <= frames(vs) ? "video" : "audio",
        end,
      },
    ]);
  }
  async function save(approve: boolean) {
    if ((film && !v) || (sound && !a))
      return fail("Replace or clear the unavailable timeline.");
    if (mode === "hybrid") {
      if (!sections.length || sections.at(-1)?.end !== last)
        return fail(`End the last section at frame ${last}.`);
      const bad = sections.findIndex(
        (s) => s.end > frames(s.owner === "audio" ? as : vs),
      );
      if (bad >= 0)
        return fail(
          `Section ${bad + 1} extends beyond its owner. Change the owner or shorten the section.`,
        );
    }
    fail("");
    const plan: Plan = {
      mode,
      film,
      sound,
      filmHash: v?.hash ?? null,
      soundHash: a?.hash ?? null,
      sections: mode === "hybrid" ? sections : [],
    };
    await run("saveTiming", { ...shared, plan, approve });
  }
  return (
    <section className="universal">
      <div hidden={historyOnly}>
        <div className="row">
          <h2 id="universal-title">Timing</h2>
          <strong>
            {current
              ? `Revision ${expected} · ${locked ? "Approved" : "Draft"}`
              : "New timing plan"}
          </strong>
        </div>
        {current && (
          <p>
            Saved: {modes[current.plan.mode]} · {summary(current.samples)}
            <br />
            {[current.film, current.sound].filter(Boolean).join(" + ")}
          </p>
        )}
        {drift && (
          <p className="notice">
            An editor revision changed or is unavailable. Saved timing stays
            pinned.{" "}
            {locked
              ? "Start a new draft to review changes."
              : "Review the latest sources below before saving."}
          </p>
        )}
        {locked ? (
          <>
            <p>Timing is locked. A new draft keeps this approval in history.</p>
            {current.plan.mode === "hybrid" && (
              <ol>
                {current.plan.sections.map((s, i) => (
                  <li key={i}>
                    {s.label || `Section ${i + 1}`} · {s.owner} through frame{" "}
                    {s.end - 1}
                  </li>
                ))}
              </ol>
            )}
            <button
              disabled={busy}
              onClick={() =>
                run("forkTiming", { ...shared, revision: expected })
              }
            >
              Start new draft
            </button>
          </>
        ) : (
          <form
            aria-labelledby="universal-title"
            onChange={() => fail("")}
            onSubmit={(e) => {
              e.preventDefault();
              void save(
                (e.nativeEvent as SubmitEvent).submitter?.getAttribute(
                  "value",
                ) === "approve",
              );
            }}
          >
            <fieldset disabled={busy}>
              <legend>Who sets the timing?</legend>
              <div className="modes">
                {(Object.keys(modes) as Plan["mode"][]).map((m) => (
                  <div key={m}>
                    <input
                      id={`mode-${m}`}
                      type="radio"
                      name="mode"
                      value={m}
                      checked={m === mode}
                      onChange={() => choose(m)}
                    />
                    <label htmlFor={`mode-${m}`}>{modes[m]}</label>
                  </div>
                ))}
              </div>
              <p>
                {mode === "audio"
                  ? "Keep the mix intact. Picture covers the final audio sample."
                  : mode === "video"
                    ? "Keep the cut intact. Sound follows the exact frame count."
                    : "Assign each section to picture or sound. Cover both timelines without trimming either."}
              </p>
              <div className="sources">
                {source("Film", film, video, mode !== "audio")}
                {source("Sound", sound, audio, mode !== "video")}
              </div>
              <div className="clock">
                <strong>
                  {samples ? summary(samples) : "Choose a master timeline"}
                </strong>
                <small>30 fps · 48 kHz · 1,600 samples per frame</small>
                {mode === "audio" && samples % 1600 !== 0 && (
                  <p>
                    Final frame extends {frames(samples) * 1600 - samples}{" "}
                    samples beyond the mix.
                  </p>
                )}
                {vs > 0 && as > 0 && (
                  <p>
                    {vs === as
                      ? "Durations match."
                      : `Audio is ${Math.abs(as - vs).toLocaleString()} samples ${as > vs ? "longer" : "shorter"} than picture. ${mode === "video" ? (as > vs ? "Review the audio overrun before export." : "Allow silence or extend the mix.") : mode === "audio" ? `Picture target: ${frames(as)} frames.` : "Review section boundaries below."}`}
                  </p>
                )}
              </div>
              {mode === "hybrid" && (
                <fieldset>
                  <legend>Sections · frames 0 to {last} (end excluded)</legend>
                  {sections.map((s, i) => (
                    <div className="segment" key={i}>
                      <div>
                        <label htmlFor={`label-${i}`}>Section {i + 1}</label>
                        <input
                          id={`label-${i}`}
                          name={`label-${i}`}
                          value={s.label}
                          maxLength={100}
                          onChange={(e) => update(i, { label: e.target.value })}
                        />
                      </div>
                      <div>
                        <label htmlFor={`owner-${i}`}>Owner</label>
                        <select
                          id={`owner-${i}`}
                          name={`owner-${i}`}
                          value={s.owner}
                          onChange={(e) =>
                            update(i, {
                              owner: e.target.value as Section["owner"],
                            })
                          }
                        >
                          <option value="video">Video</option>
                          <option value="audio">Audio</option>
                        </select>
                      </div>
                      <div>
                        <label htmlFor={`end-${i}`}>End frame</label>
                        <input
                          name={`end-${i}`}
                          id={`end-${i}`}
                          type="number"
                          min={(sections[i - 1]?.end ?? 0) + 1}
                          max={last}
                          required
                          value={s.end || ""}
                          onChange={(e) =>
                            update(i, { end: Number(e.target.value) })
                          }
                        />
                      </div>
                      <button
                        type="button"
                        aria-label={`Remove section ${i + 1}`}
                        onClick={() => edit(sections.filter((_, n) => n !== i))}
                      >
                        Remove
                      </button>
                    </div>
                  ))}
                  <button
                    type="button"
                    disabled={
                      !as ||
                      !vs ||
                      (sections.at(-1)?.end ?? 0) >= last ||
                      sections.length >= 500
                    }
                    onClick={add}
                  >
                    Add section
                  </button>
                </fieldset>
              )}
              {[v, a].map(
                (s) =>
                  s && (
                    <details key={s.key}>
                      <summary>
                        {s.editor} · {s.spans.length} timing cues
                      </summary>
                      <ol>
                        {s.spans.map((c, i) => (
                          <li key={i}>
                            {c.name || `Cue ${i + 1}`} ·{" "}
                            {s.editor === "Film"
                              ? `frames ${c.start / 1600}–${c.end / 1600}`
                              : `samples ${c.start}–${c.end}`}{" "}
                            {c.locks?.length
                              ? `· Locked: ${c.locks.join(", ")}`
                              : ""}
                          </li>
                        ))}
                      </ol>
                    </details>
                  ),
              )}
              <p>
                Saving records timing and source references only. Editor media
                and cuts stay intact.
              </p>
              {error && <p role="alert">{error}</p>}
              <div className="row">
                <button type="submit" value="draft">
                  <Save size={16} />
                  Save draft
                </button>
                <button type="submit" value="approve" className="primary">
                  <LockKeyhole size={16} />
                  Approve timing
                </button>
              </div>
            </fieldset>
          </form>
        )}
      </div>
      {historyOnly && (
        <div className="history">
          <h2>Timing history · {history.length}</h2>
          {!current && <p>Save a timing draft to start a revision history.</p>}
          {history.map((r) => (
            <div className="row record" key={r.revision}>
              <div>
                <strong>
                  Revision {r.revision} · {r.approved ? "Approved" : "Draft"}
                </strong>
                <small>
                  {modes[r.plan.mode]} · {r.frames} frames ·{" "}
                  {new Date(r.created * 1000).toLocaleString()}
                </small>
              </div>
              <div className="row">
                <button
                  disabled={busy}
                  aria-label={`Export timing revision ${r.revision}`}
                  onClick={() =>
                    run("exportTiming", { ...shared, revision: r.revision })
                  }
                >
                  <Download size={15} />
                  Export JSON
                </button>
                {r !== current && (
                  <button
                    disabled={busy}
                    aria-label={`Restore revision ${r.revision} as draft`}
                    onClick={() =>
                      run("forkTiming", { ...shared, revision: r.revision })
                    }
                  >
                    Restore as draft
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

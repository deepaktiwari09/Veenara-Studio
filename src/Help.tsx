import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Boxes,
  ChevronRight,
  CircleHelp,
  Compass,
  Info,
  LayoutGrid,
  LibraryBig,
  ListOrdered,
  Search,
  Settings,
  X,
} from "lucide-react";
import { sections, topics, type Section } from "./helpTopics";

const icons = {
  Applications: LayoutGrid,
  Library: LibraryBig,
  "Prompt Library": LibraryBig,
  "AI models": Boxes,
  Queue: ListOrdered,
  Settings,
  About: Info,
};
const tour = [
  [
    "Welcome to Veenara Studio",
    "Open your creative tools, keep projects together and work offline. Take a quick tour or jump straight in.",
    Compass,
  ],
  [
    "Applications",
    "Install and open all six editors here. For video generation, choose Motion models & tools on the Motion card.",
    LayoutGrid,
  ],
  [
    "Library",
    "Find projects and assets here. Open a project for Files, Timing and History. Use Backup & recovery to protect shared work.",
    LibraryBig,
  ],
  [
    "AI models",
    "Choose Motion models & tools for native Vulkan video. For other models, choose a setup profile or use Find existing.",
    Boxes,
  ],
  [
    "Queue",
    "Film, Sound, Worlds and native Motion H3 jobs share one slot. ComfyUI jobs use a separate queue.",
    ListOrdered,
  ],
  [
    "Make Studio yours",
    "Choose your startup page in Settings. Press F1 on any page for help, or open Help to replay this tour.",
    CircleHelp,
  ],
] as const;
const tourKey = "studio.welcome.seen";
function firstVisit() {
  try {
    return !localStorage.getItem(tourKey);
  } catch {
    return false;
  }
}

function Welcome({ dismiss }: { dismiss: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [step, setStep] = useState(0);
  const [title, description, Icon] = tour[step];
  const last = step === tour.length - 1;
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog
      className="welcome"
      ref={ref}
      aria-labelledby="tour-title"
      aria-describedby="tour-description"
      onClose={() => {
        try {
          localStorage.setItem(tourKey, "yes");
        } catch {
          /* Help still offers manual replay. */
        }
        dismiss();
      }}
    >
      <div className="row">
        <small>
          Studio tour · {step + 1} of {tour.length}
        </small>
        <button
          type="button"
          className="quiet"
          onClick={() => ref.current?.close()}
        >
          Skip tour
        </button>
      </div>
      <div className="tour-card" aria-live="polite" aria-atomic="true">
        {step === 0 ? (
          <img src="/studio.svg" alt="" width={62} height={62} />
        ) : (
          <span>
            <Icon size={34} aria-hidden="true" />
          </span>
        )}
        <h1 id="tour-title">{title}</h1>
        <p id="tour-description">{description}</p>
      </div>
      <div className="row">
        <button
          type="button"
          disabled={!step}
          onClick={() => setStep(step - 1)}
        >
          <ArrowLeft size={16} />
          Back
        </button>
        <div className="tour-steps" aria-hidden="true">
          {tour.map(([name], i) => (
            <span key={name} className={i === step ? "current" : ""} />
          ))}
        </div>
        <button
          type="button"
          className="primary"
          ref={(button) => {
            if (button) button.autofocus = true;
          }}
          onClick={() => (last ? ref.current?.close() : setStep(step + 1))}
        >
          {last ? "Finish" : step ? "Next" : "Start tour"}
          <ArrowRight size={16} />
        </button>
      </div>
    </dialog>
  );
}

const normalize = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\bback up\b/g, "backup")
    .replace(/\broll back\b/g, "rollback")
    .trim();
const filler = new Set([
  "how",
  "can",
  "do",
  "i",
  "my",
  "to",
  "a",
  "the",
  "is",
  "where",
  "what",
  "in",
  "on",
  "for",
  "please",
]);
const index = sections.flatMap((section) =>
  topics[section].map((topic) => ({
    ...topic,
    section,
    heading: normalize(topic.title),
    content: normalize(
      [section, topic.title, topic.keywords, ...topic.steps].join(" "),
    ),
  })),
);

function HelpScreen({
  initial,
  close,
  replay,
}: {
  initial: Section | null;
  close: () => void;
  replay: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const [section, select] = useState(initial);
  const [query, setQuery] = useState("");
  const words = normalize(query).split(" ").filter(Boolean);
  const terms = words.filter((word) => !filler.has(word));
  const searching = words.length > 0;
  const results = searching
    ? index
        .filter((item) =>
          (terms.length ? terms : words).every((t) => item.content.includes(t)),
        )
        .sort((a, b) =>
          terms.reduce(
            (score, t) =>
              score +
              Number(b.heading.includes(t)) -
              Number(a.heading.includes(t)),
            0,
          ),
        )
    : index.filter((item) => item.section === section);
  useEffect(() => {
    if (search.current) search.current.autofocus = true;
    ref.current?.showModal();
  }, []);
  function browse(next: Section | null) {
    select(next);
    setQuery("");
    search.current?.focus();
  }
  return (
    <dialog
      ref={ref}
      className="help-screen"
      aria-labelledby="help-title"
      onClose={close}
    >
      <div className="row">
        <h1 id="help-title">Help</h1>
        <div className="row">
          <button type="button" onClick={replay} aria-haspopup="dialog">
            <Compass size={17} />
            Welcome tour
          </button>
          <button
            type="button"
            className="quiet"
            aria-label="Close Help"
            title="Close Help"
            onClick={() => ref.current?.close()}
          >
            <X size={21} />
          </button>
        </div>
      </div>
      <search>
        <label htmlFor="help-search">Search all topics</label>
        <div className="help-query">
          <Search size={19} aria-hidden="true" />
          <input
            ref={search}
            id="help-search"
            type="search"
            name="help"
            autoComplete="off"
            placeholder="Try “restore backup” or “connect Sound”"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
      </search>
      <div className="help-body" key={searching ? query : (section ?? "home")}>
        {!section && !searching ? (
          <div className="help-grid">
            {sections.map((name) => {
              const Icon = icons[name];
              return (
                <button type="button" key={name} onClick={() => browse(name)}>
                  <Icon size={22} aria-hidden="true" />
                  {name === "About" ? "Using Studio" : name}
                  <ChevronRight size={16} aria-hidden="true" />
                </button>
              );
            })}
          </div>
        ) : (
          <>
            <div className="row">
              <button
                className="quiet"
                type="button"
                onClick={() => browse(null)}
              >
                <ArrowLeft size={16} />
                All topics
              </button>
              <strong role="status">
                {searching
                  ? `${results.length} ${results.length === 1 ? "result" : "results"}`
                  : section === "About"
                    ? "Using Studio"
                    : section}
              </strong>
            </div>
            {!results.length && (
              <p>No matches. Try a shorter search or browse all topics.</p>
            )}
            {results.map((item) => (
              <details key={item.title}>
                <summary>
                  {item.title}
                  {searching && <small>{item.section}</small>}
                </summary>
                <ol>
                  {item.steps.map((step) => (
                    <li key={step}>{step}</li>
                  ))}
                </ol>
              </details>
            ))}
          </>
        )}
      </div>
    </dialog>
  );
}

export function useStudioHelp(page: Section) {
  const [context, show] = useState<Section | null | undefined>(undefined);
  const [welcome, setWelcome] = useState(firstVisit);
  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if (e.key !== "F1") return;
      e.preventDefault();
      if (document.querySelector(".help-screen[open], .welcome[open]")) return;
      if (document.querySelector('dialog[open][aria-labelledby="about-title"]'))
        show("About");
      else if (!document.querySelector("dialog[open]")) show(page);
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, [page]);
  function icon(section: Section) {
    const label = `Help for ${section} (F1)`;
    return (
      <button
        type="button"
        className="page-help"
        title={label}
        aria-label={label}
        aria-haspopup="dialog"
        aria-keyshortcuts="F1"
        onClick={() => show(section)}
      >
        <CircleHelp size={22} />
      </button>
    );
  }
  return {
    icon,
    open: () => show(null),
    dialogs: (
      <>
        {context !== undefined && (
          <HelpScreen
            initial={context}
            close={() => show(undefined)}
            replay={() => setWelcome(true)}
          />
        )}
        {welcome && <Welcome dismiss={() => setWelcome(false)} />}
      </>
    ),
  };
}

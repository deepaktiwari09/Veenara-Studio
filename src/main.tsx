import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { invoke } from "@tauri-apps/api/core";
import { ArrowUpRight, AudioLines, Clapperboard, Info, Monitor, RefreshCw, X } from "lucide-react";
import { version } from "../package.json";
import "./studio.css";

const products = {
  film: { name: "Veenara Film", icon: Clapperboard, description: "Storyboard, animate and edit your film." },
  sound: { name: "Veenara Sound", icon: AudioLines, description: "Record voices, design effects and mix audio." },
};
type ProductId = keyof typeof products;
type Entry = {
  id: ProductId;
  installation: { name: string; path: string; version: string | null } | null;
};

function Artwork({ id }: { id: ProductId }) {
  const Icon = products[id].icon;
  return <div className="art" aria-hidden="true">
    <svg viewBox="0 0 460 145" preserveAspectRatio="xMidYMid slice">
      {id === "film" ? <>
        <defs>
          <linearGradient id="sky" x2="0" y2="1">
            <stop stopColor="#392867"/><stop offset=".6" stopColor="#b176bd"/><stop offset="1" stopColor="#ffba83"/>
          </linearGradient>
        </defs>
        <rect width="460" height="145" fill="url(#sky)"/>
        <circle cx="322" cy="78" r="44" fill="#ffda98"/>
        <path fill="#885ba3" d="M0 68L77 48 100 65 124 61 202 100 246 70 290 99 360 74 390 80 460 43V145H0Z"/>
        <path fill="#523b81" d="M0 80L146 48 182 72 195 70 240 103 301 118 397 62 425 69 460 48V145H0Z"/>
        <path fill="#241f49" d="M0 58L70 71 87 67 175 103 257 129 304 128 360 111 389 89 405 91 460 68V145H0Z"/>
        <path d="M237 44q7 -2 11 4q2 -7 10 -8m-44 14q4 -2 8 2q2 -5 7 -6" stroke="#302453" strokeWidth="2" fill="none"/>
      </> : <>
        <rect width="460" height="145" fill="#093e45"/>
        {Array.from({length: 32}, (_, i) => <path key={i}
          d={`M-10 ${68+i} C100 ${-10+i*4} 160 ${185-i*4} 236 ${77+i} S345 ${-46+i*5} 480 ${64+i}`}
          fill="none" stroke={i < 16 ? "#50e3b7" : "#bbf9cb"} strokeWidth="1.1" opacity=".67"/>)}
        {Array.from({length: 58}, (_, i) => {
          const height = 3 + 40 * Math.sin(i * .18) ** 2 * Math.cos(i * 1.2) ** 2;
          return <path key={i} d={`M${112+i*6} ${73-height}v${height*2}`} stroke="#ddffef" opacity=".52" strokeWidth="2"/>;
        })}
      </>}
    </svg>
    <span><Icon size={32}/></span>
  </div>;
}

function Studio() {
  const about = useRef<HTMLDialogElement>(null);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [last, setLast] = useState(() => localStorage.getItem("lastLaunch"));

  async function scan() {
    setBusy("scan");
    setError("");
    setMessage("");
    try {
      const apps = await invoke<Entry[]>("inventory");
      setEntries(apps);
      const count = apps.filter(app => app.installation).length;
      setMessage(`${count} of ${apps.length} installed · Checked ${new Date().toLocaleTimeString()}`);
    } catch (e) {
      setError(`Could not check installations. ${String(e)}`);
    } finally {
      setBusy(null);
    }
  }
  useEffect(() => { void scan(); }, []);

  async function open(id: ProductId) {
    setBusy(id);
    setError("");
    try {
      const name = await invoke<string>("launch", { id });
      const record = `${name} · ${new Date().toLocaleString()}`;
      setLast(record);
      setMessage(`Started ${name}`);
      try { localStorage.setItem("lastLaunch", record); } catch { /* History is optional. */ }
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(null);
    }
  }

  return <>
    <header><div className="wrap row">
      <div className="brand"><img src="/studio.svg" alt="" width="44" height="44"/>
        <div>Veenara Studio<small>by OpenSchooler</small></div>
      </div>
      <button onClick={() => about.current?.showModal()}><Info size={17}/> About</button>
    </div></header>
    <main className="wrap">
      <div className="row">
        <div><h1>Your applications</h1><p role="status">{message}</p></div>
        <button disabled={!!busy} onClick={scan}><RefreshCw size={16}/> {busy === "scan" ? "Checking…" : "Refresh"}</button>
      </div>
      {error && <p role="alert">{error}</p>}
      <ul>
        {entries.map(({id, installation: app}) => {
          const {name, description} = products[id];
          return <li key={id} className={id}>
            <Artwork id={id}/>
            <div className="body">
              <h2>{name}</h2>
              <p>{description}</p>
              <div className="row actions">
                <span className={app ? "installed" : ""}>{app ? `Installed${app.version ? ` · v${app.version}` : ""}` : "Not installed"}</span>
                {app && <button className="primary" disabled={!!busy} aria-label={`Open ${app.name}`} onClick={() => open(id)}>
                  {busy === id ? "Starting…" : "Open"} <ArrowUpRight size={18}/>
                </button>}
              </div>
              {app ? <details>
                <summary>Installation details</summary>
                <p>{app.name !== name && `Legacy edition: ${app.name}`}</p>
                <code>{app.path}</code>
              </details> : <p>Run the {name} installer, then select Refresh.</p>}
            </div>
          </li>;
        })}
      </ul>
      <footer className="row">
        <span><Monitor size={17}/> On this PC</span>
        {last ? <span>Last launched: {last}</span> : <span>Launch apps without an internet connection.</span>}
      </footer>
    </main>
    <dialog ref={about} aria-labelledby="about-title">
      <div className="row"><h2 id="about-title">Veenara Studio · {version}</h2>
        <button aria-label="Close" onClick={() => about.current?.close()}><X size={20}/></button>
      </div>
      <p>OpenSchooler’s offline launcher for Film and Sound. Studio checks local installations and saves your last launch on this PC.</p>
      <hr/>
      <strong lang="sa">॥ श्री सरस्वत्यै नमः ॥</strong>
      <p>Dedicated to Maa Saraswati, goddess of knowledge, wisdom, music and creative expression.</p>
    </dialog>
  </>;
}

createRoot(document.getElementById("root")!).render(<Studio/>);

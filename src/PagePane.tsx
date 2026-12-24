import { useEffect, useState } from "react";
import { ExternalLink, History, RotateCw } from "lucide-react";
import { hq, type PageInfo, type PageMeta } from "./api";
import { openPage, toast, useStore } from "./store";

// Pages are model-written code. The iframe sandbox (no allow-same-origin) and the server's CSP sandbox header
// both give the page an opaque origin: it can't read HQ's cookie, call HQ's API as the user or touch this app.
const SANDBOX = "allow-scripts allow-forms allow-modals allow-popups allow-pointer-lock";

const ago = (t: number) => {
  const s = Math.round((Date.now() - t) / 1000);
  return s < 60 ? "just now" : s < 3600 ? `${Math.round(s / 60)} min ago` : s < 86400 ? `${Math.round(s / 3600)} h ago` : new Date(t).toLocaleDateString();
};

export function PagePane() {
  const page = useStore((s) => s.page);
  const [all, setAll] = useState<PageInfo[]>([]);
  const [meta, setMeta] = useState<PageMeta | null>(null);
  const [err, setErr] = useState("");
  const [reload, setReload] = useState(0);

  useEffect(() => { hq.pages().then(setAll).catch(() => {}); }, [page?.bump]);
  useEffect(() => {
    if (!page) return setMeta(null);
    setErr("");
    hq.page(page.name).then(setMeta).catch((e) => { setMeta(null); setErr(String(e.message || e)); });
  }, [page?.name, page?.bump]);

  if (!page) {
    return (
      <div className="panel-body">
        {all.length === 0 && <div className="sb-empty" style={{ padding: 4 }}>No pages yet. Ask a model to make one: a chart, a game, a mock-up.</div>}
        {all.map((p) => (
          <button key={p.name} type="button" className="pg-item" onClick={() => openPage(p.name)}>
            <span>{p.title}</span><small>v{p.latest} · {ago(p.updated)}</small>
          </button>
        ))}
      </div>
    );
  }
  if (err) return <div className="panel-body"><div className="sb-empty">{err}</div></div>;
  if (!meta) return <div className="panel-body" />;

  const latest = meta.versions.length;
  const v = page.version && page.version <= latest ? page.version : latest;
  const src = `/hq/pages/${encodeURIComponent(meta.name)}/v${v}`;
  const info = meta.versions[v - 1];

  const restore = async () => {
    try {
      const r = await hq.pageRestore(meta.name, v);
      openPage(meta.name);
      toast(`Restored v${v} as v${r.version}`, "info");
    } catch (e) {
      toast(`Couldn't restore: ${(e as Error).message}`);
    }
  };

  return (
    <div className="pg">
      <div className="bp-bar pg-bar">
        <select className="pg-pick" value={meta.name} onChange={(e) => openPage(e.target.value)} title="Pages">
          {(all.some((p) => p.name === meta.name) ? all : [{ name: meta.name, title: meta.title } as PageInfo, ...all]).map((p) => (
            <option key={p.name} value={p.name}>{p.title}</option>
          ))}
        </select>
        <History size={14} className="pg-dim" />
        <select className="pg-ver" value={v} onChange={(e) => openPage(meta.name, Number(e.target.value) === latest ? null : Number(e.target.value))} title="Version">
          {[...meta.versions].reverse().map((x) => (
            <option key={x.v} value={x.v}>v{x.v}{x.v === latest ? " (newest)" : ""} · {x.how} · {ago(x.at)}</option>
          ))}
        </select>
        <span className="spacer" style={{ flex: 1 }} />
        {v !== latest && <button type="button" className="pg-restore" onClick={restore} title={`Make v${v} the newest version (keeps every version)`}>Restore</button>}
        <button type="button" className="icon-btn" onClick={() => setReload(reload + 1)} title="Reload page" aria-label="Reload page"><RotateCw size={15} /></button>
        <a className="icon-btn" href={src} target="_blank" rel="noopener noreferrer" title="Open in a new tab" aria-label="Open in a new tab"><ExternalLink size={15} /></a>
      </div>
      {v !== latest && <div className="pg-old">Showing v{v} of {latest}{info ? ` (${info.how})` : ""}. Restore makes it the newest again.</div>}
      <iframe key={`${src}#${reload}`} className="pg-frame" src={src} sandbox={SANDBOX} title={meta.title} referrerPolicy="no-referrer" />
    </div>
  );
}

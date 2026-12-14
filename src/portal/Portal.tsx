import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api";
import { Ctx, TOKEN_KEY, makeCall, useP, type Me } from "./shared";
import { Account, Events, Overview, Scan, Settings, Setup, Team, Wallet } from "./Views";

const TABS: Record<string, [string, string][]> = {
  owner: [["overview", "Overview"], ["events", "Events"], ["team", "Team"], ["wallet", "Wallet"], ["scan", "Scan"], ["settings", "Rates & settings"], ["setup", "Setup"], ["account", "Account"]],
  organiser: [["overview", "Overview"], ["events", "Events"], ["team", "My crew"], ["wallet", "Wallet"], ["scan", "Scan"], ["account", "Account"]],
  coorganiser: [["overview", "Overview"], ["events", "Events"], ["scan", "Scan"], ["account", "Account"]],
  scanner: [["scan", "Scan"], ["account", "Account"]],
};
const ROLE_NAME: Record<string, string> = { owner: "Site owner", organiser: "Main organiser", coorganiser: "Co-organiser", scanner: "Scanner" };

function GoogleButton({ clientId, onCredential }: { clientId: string; onCredential: (c: string) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!clientId) return;
    const init = () => {
      const g = (window as any).google?.accounts?.id;
      if (!g || !ref.current) return;
      g.initialize({ client_id: clientId, callback: (r: any) => onCredential(r.credential) });
      g.renderButton(ref.current, { theme: "filled_black", size: "large", shape: "pill", text: "continue_with", width: 280 });
    };
    if ((window as any).google?.accounts?.id) return init();
    const s = document.createElement("script");
    s.src = "https://accounts.google.com/gsi/client"; s.async = true; s.onload = init;
    document.head.appendChild(s);
  }, [clientId, onCredential]);
  return <div ref={ref} className="pt-google" />;
}

function Login({ team: teamFromLink, onSession }: { team?: string; onSession: (token: string) => void }) {
  const [who, setWho] = useState<"owner" | "organiser" | "crew">(teamFromLink ? "crew" : "owner");
  const [teamName, setTeamName] = useState(teamFromLink || "");
  const team = who === "crew" ? teamName.trim() || undefined : undefined;
  const [u, setU] = useState(""); const [p, setP] = useState(""); const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  const [gid, setGid] = useState("");
  useEffect(() => { api<any>("/config").then((c) => setGid(c.googleClientId || "")).catch(() => {}); }, []);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr("");
    try { const r = await api<any>("/auth/login", { body: { username: u, password: p, team } }); onSession(r.token); }
    catch (x: any) { setErr(x.message); } finally { setBusy(false); }
  };
  const google = useCallback(async (credential: string) => {
    try { const r = await api<any>("/auth/google", { body: { credential } }); onSession(r.token); } catch (x: any) { setErr(x.message); }
  }, [onSession]);
  return (
    <div className="pt-login">
      <form onSubmit={submit}>
        <img src="/brand/uts-logo.png" alt="Under The Stars" />
        <h1>Portal login</h1>
        <p>I am signing in as:</p>
        <div className="pt-who-pick" role="tablist">
          {([["owner", "Site owner"], ["organiser", "Event organiser"], ["crew", "Organiser's crew"]] as const).map(([k, l]) => (
            <button type="button" key={k} className={who === k ? "on" : ""} onClick={() => setWho(k)}>{l}</button>
          ))}
        </div>
        {who === "crew" && <input value={teamName} onChange={(e) => setTeamName(e.target.value)} placeholder="Your organiser's username (e.g. organiser1)" autoCapitalize="none" required />}
        {who === "crew" && <p>Co-organisers and scanners: use the username and password your organiser gave you.</p>}
        <input value={u} onChange={(e) => setU(e.target.value)} placeholder="Username or email" autoCapitalize="none" autoComplete="username" required />
        <input type="password" value={p} onChange={(e) => setP(e.target.value)} placeholder="Password" autoComplete="current-password" required />
        {err && <p className="pt-err" role="alert">{err}</p>}
        <button className="pt-btn" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
        {gid && <><div className="pt-or"><span>or</span></div><GoogleButton clientId={gid} onCredential={google} /></>}
        <a href="/" className="pt-back">← Back to the site</a>
      </form>
    </div>
  );
}

function ForcePassword({ onDone }: { onDone: () => void }) {
  const { call, toast } = useP();
  const [cur, setCur] = useState(""); const [next, setNext] = useState(""); const [err, setErr] = useState("");
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    try { await call("/auth/change-password", { body: { current: cur, next } }); toast("Password updated ✓"); onDone(); } catch (x: any) { setErr(x.message); }
  };
  return (
    <div className="pt-modal"><form className="pt-card pt-form" onSubmit={save}>
      <h3 className="pt-h3">Choose your own password</h3>
      <p className="pt-muted">You're using a default password. Pick a new one before you continue.</p>
      <label>Current (default) password<input type="password" value={cur} onChange={(e) => setCur(e.target.value)} required /></label>
      <label>New password <small>(8+ characters)</small><input type="password" value={next} onChange={(e) => setNext(e.target.value)} required minLength={8} /></label>
      {err && <p className="pt-err">{err}</p>}
      <div className="pt-row"><button className="pt-btn">Save &amp; continue</button></div>
    </form></div>
  );
}

export default function Portal() {
  const team = useMemo(() => { const m = location.pathname.match(/^\/portal\/team\/([^/]+)/); return m ? decodeURIComponent(m[1]) : undefined; }, []);
  const [token, setToken] = useState<string | null>(() => { try { return localStorage.getItem(TOKEN_KEY); } catch { return null; } });
  const [me, setMe] = useState<Me | null>(null);
  const [ready, setReady] = useState(!token);
  const [tab, setTab] = useState("");
  const [msg, setMsg] = useState<{ t: string; bad: boolean } | null>(null);

  const logout = useCallback(() => { try { localStorage.removeItem(TOKEN_KEY); } catch { /* ignore */ } setToken(null); setMe(null); setTab(""); }, []);
  const call = useMemo(() => makeCall(token, logout), [token, logout]);
  const toast = useCallback((t: string, bad = false) => { setMsg({ t, bad }); window.setTimeout(() => setMsg(null), 4200); }, []);
  const onSession = useCallback((t: string) => { try { localStorage.setItem(TOKEN_KEY, t); } catch { /* ignore */ } setReady(false); setToken(t); }, []);

  useEffect(() => {
    document.title = "UTS Portal";
    if (!token) { setReady(true); return; }
    let live = true;
    api<{ user: Me }>("/me", { token }).then((r) => { if (live) { setMe(r.user); setTab((t) => t || TABS[r.user.role][0][0]); setReady(true); } }).catch(() => { if (live) { logout(); setReady(true); } });
    return () => { live = false; };
  }, [token, logout]);

  if (!ready) return <div className="pt-login"><div className="co-spinner" /></div>;
  if (!token || !me) return <Login team={team} onSession={onSession} />;
  const tabs = TABS[me.role];
  const view = () => {
    switch (tab) {
      case "overview": return <Overview go={setTab} />;
      case "events": return <Events />;
      case "team": return <Team />;
      case "wallet": return <Wallet />;
      case "scan": return <Scan />;
      case "settings": return <Settings />;
      case "setup": return <Setup />;
      default: return <Account />;
    }
  };
  return (
    <Ctx.Provider value={{ me, call, toast, logout }}>
      <div className="pt-app">
        <header className="pt-top">
          <a href="/" className="pt-brand"><img src="/brand/uts-logo.png" alt="" /><span>PORTAL</span></a>
          <div className="pt-who"><b>{me.name}</b><small>{ROLE_NAME[me.role]}</small></div>
          <button className="pt-btn ghost small" onClick={logout}>Log out</button>
        </header>
        <nav className="pt-tabs">{tabs.map(([k, l]) => (<button key={k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>{l}</button>))}</nav>
        <main className="pt-main">{view()}</main>
        {msg && <div className={`pt-toast ${msg.bad ? "bad" : ""}`} role="status">{msg.t}</div>}
        {me.mustChange && <ForcePassword onDone={() => setMe({ ...me, mustChange: false })} />}
      </div>
    </Ctx.Provider>
  );
}

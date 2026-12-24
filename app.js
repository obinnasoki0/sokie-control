// Control Center for Sokie + Soki. Plain JS, no build step.
// Signs in with a Sokie super-admin account (password + security check + two-step code),
// then talks only to the control-center edge function.
const SUPABASE_URL = "https://yuingomretjukpbqocfa.supabase.co";
const SUPABASE_KEY = "sb_publishable_-MlbJAwj3ZbIB8HVECaW4w_RaObYXUT";
const TURNSTILE_SITE_KEY = "0x4AAAAAAD4H1ABK2VuSEFkH";

const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: true, autoRefreshToken: true } });
const $app = document.getElementById("app");
const state = { tab: location.hash.slice(1) || "home", data: null, loading: false, chatBusy: false };

if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});

// ---------------------------------------------------------------- helpers
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const h = (strings, ...vals) => strings.reduce((a, s, i) => a + s + (i < vals.length ? vals[i] : ""), "");
const ago = (iso) => {
  if (!iso) return "";
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (s < 60) return "just now"; if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`; return `${Math.floor(s / 86400)}d ago`;
};
const TZ = "America/Chicago"; // founder decision 2026-12-24: everything in Central Time
const when = (iso) => iso ? new Date(iso).toLocaleString([], { timeZone: TZ, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" }) : "";
const tag = (cls, text) => `<span class="tag ${esc(cls)}">${esc(text ?? cls)}</span>`;
const plat = (p) => tag(p, p === "sokie" ? "Sokie" : p === "soki" ? "Soki" : "Both");
function toast(msg) {
  const t = document.createElement("div"); t.className = "toast"; t.textContent = msg;
  document.body.appendChild(t); setTimeout(() => t.remove(), 3200);
}
const localInput = (iso) => { if (!iso) return ""; const d = new Date(iso); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };
const fromLocal = (v) => (v ? new Date(v).toISOString() : null);

async function api(action, body = {}) {
  const { data: { session } } = await sb.auth.getSession();
  if (!session) throw new Error("Signed out.");
  const r = await fetch(`${SUPABASE_URL}/functions/v1/control-center`, {
    method: "POST",
    headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${session.access_token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ action, ...body }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.ok === false) {
    const code = j.error?.code;
    if (code === "MFA_REQUIRED" || code === "UNAUTHENTICATED") { await sb.auth.signOut(); boot(); }
    throw new Error(j.error?.message ?? `Request failed (${r.status}).`);
  }
  return j.data;
}

// ---------------------------------------------------------------- auth
let captchaToken = null, widgetId = null;
function renderSignIn(error = "") {
  $app.innerHTML = h`<div class="auth"><div class="card">
    <div class="brand" style="margin-bottom:6px"><span class="dot s1"></span><span class="dot s2"></span> Control Center</div>
    <p class="muted small" style="margin-top:0">Sokie + Soki. Sign in with your Sokie super-admin account.</p>
    <form id="f">
      <label class="f">Email</label><input type="email" id="email" autocomplete="username" required>
      <label class="f">Password</label><input type="password" id="pw" autocomplete="current-password" required>
      <div id="ts" style="margin:14px 0 4px"></div>
      <button class="btn primary" style="width:100%;margin-top:8px" id="go">Sign in</button>
      <div class="err">${esc(error)}</div>
    </form></div></div>`;
  captchaToken = null;
  const mount = () => {
    if (!window.turnstile) return setTimeout(mount, 200);
    widgetId = window.turnstile.render("#ts", { sitekey: TURNSTILE_SITE_KEY, appearance: "interaction-only", theme: "dark", callback: (t) => (captchaToken = t), "expired-callback": () => (captchaToken = null) });
  };
  mount();
  document.getElementById("f").onsubmit = async (e) => {
    e.preventDefault();
    if (!captchaToken) return renderErr("Wait a moment for the security check, then try again.");
    const btn = document.getElementById("go"); btn.disabled = true;
    const { error } = await sb.auth.signInWithPassword({ email: document.getElementById("email").value.trim(), password: document.getElementById("pw").value, options: { captchaToken } });
    if (error) { try { window.turnstile.reset(widgetId); } catch {} captchaToken = null; btn.disabled = false; return renderErr(error.message); }
    boot();
  };
}
const renderErr = (m) => { const el = document.querySelector(".err"); if (el) el.textContent = m; };

async function renderMfa() {
  const { data } = await sb.auth.mfa.listFactors();
  const factor = data?.totp?.find((f) => f.status === "verified");
  if (!factor) {
    $app.innerHTML = `<div class="auth"><div class="card"><p>This account has no two-step verification yet. Set it up in the Sokie admin portal first, then come back.</p><button class="btn" id="out">Sign out</button></div></div>`;
    document.getElementById("out").onclick = async () => { await sb.auth.signOut(); boot(); };
    return;
  }
  $app.innerHTML = h`<div class="auth"><div class="card">
    <div class="brand"><span class="dot s1"></span><span class="dot s2"></span> Two-step code</div>
    <p class="muted small">Enter the 6-digit code from your authenticator app.</p>
    <form id="f"><input type="text" id="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]{6}" required autofocus>
    <button class="btn primary" style="width:100%;margin-top:12px">Verify</button><div class="err"></div></form>
    <button class="btn small" style="margin-top:12px" id="out">Use another account</button></div></div>`;
  document.getElementById("out").onclick = async () => { await sb.auth.signOut(); boot(); };
  document.getElementById("f").onsubmit = async (e) => {
    e.preventDefault();
    const { error } = await sb.auth.mfa.challengeAndVerify({ factorId: factor.id, code: document.getElementById("code").value.trim() });
    if (error) return renderErr(error.message);
    boot();
  };
}

async function boot() {
  const { data: { session } } = await sb.auth.getSession();
  if (!session) return renderSignIn();
  const { data: aal } = await sb.auth.mfa.getAuthenticatorAssuranceLevel();
  if (aal?.currentLevel !== "aal2") return renderMfa();
  renderShell();
  await refresh();
}

// ---------------------------------------------------------------- shell
const TABS = [
  ["home", "◉", "Home"], ["ceo", "◆", "CEO"], ["org", "▲", "Org"], ["agents", "⚙", "Agents"], ["tasks", "✓", "Tasks"],
  ["calendar", "▦", "Calendar"], ["chat", "✦", "Mela"], ["log", "≡", "Log"],
];
function renderShell() {
  $app.innerHTML = h`<header class="top">
      <div class="brand"><span class="dot s1"></span><span class="dot s2"></span> Control Center</div>
      <span class="spacer"></span><span id="modePill" class="pill">…</span>
      <button class="btn small" id="refresh" title="Refresh">↻</button>
      <button class="btn small" id="settingsBtn" title="Settings">⋯</button>
    </header>
    <nav class="tabs" id="tabs"></nav>
    <main class="wrap" id="main"><p class="muted">Loading…</p></main>`;
  document.getElementById("refresh").onclick = () => refresh();
  document.getElementById("settingsBtn").onclick = () => openSettings();
  renderTabs();
}
function renderTabs() {
  const n = state.data?.needs_you?.length ?? 0;
  document.getElementById("tabs").innerHTML = TABS.map(([k, ic, label]) =>
    `<button data-k="${k}" class="${state.tab === k ? "on" : ""}"><span class="ic">${ic}</span><span>${label}${k === "home" && n ? `<span class="badge">${n}</span>` : ""}</span></button>`).join("");
  document.querySelectorAll("#tabs button").forEach((b) => (b.onclick = () => { state.tab = b.dataset.k; location.hash = state.tab; renderTabs(); render(); }));
}
async function refresh(quiet = false) {
  if (state.loading) return;
  state.loading = true;
  try { state.data = await api("overview"); render(); renderTabs(); }
  catch (e) { if (!quiet) toast(e.message); }
  finally { state.loading = false; }
}
setInterval(() => { if (document.visibilityState === "visible" && state.data && state.tab !== "chat") refresh(true); }, 60_000);
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && state.data) refresh(true); });

function render() {
  const d = state.data; if (!d) return;
  const pill = document.getElementById("modePill");
  pill.className = "pill " + (!d.settings.agent_enabled ? "off" : d.settings.away_mode ? "away" : "normal");
  pill.textContent = !d.settings.agent_enabled ? "Agent off" : d.settings.away_mode ? "Away mode" : "Within limits";
  const main = document.getElementById("main");
  main.innerHTML = ({ home: viewHome, ceo: viewCeo, org: viewOrg, agents: viewAgents, tasks: viewTasks, calendar: viewCalendar, chat: viewChat, log: viewLog }[state.tab] ?? viewHome)(d);
  wire[state.tab]?.(d);
}

// ---------------------------------------------------------------- home
function viewHome(d) {
  const s = d.settings, sk = d.sokie, so = d.soki;
  const lim = s.limits[s.away_mode ? "away" : "normal"];
  const openWork = Object.values(sk.work_queue ?? {}).reduce((a, x) => a + x.open, 0);
  const sokiPaused = (so.agents ?? []).filter((a) => a.status === "paused").length;
  const sokiePaused = sk.agents.filter((a) => !a.enabled).length;
  const today = d.decisions.filter((x) => Date.parse(x.created_at) > Date.now() - 86400000);
  const auto = today.filter((x) => x.outcome === "done").length;
  return h`
    <div class="card away-card" style="${s.away_mode ? "border-color:#6b4a0c;background:#22190a" : ""}">
      <div>
        <div style="font-weight:700;font-size:17px">${s.away_mode ? "Away mode is ON" : "Away mode"}</div>
        <div class="muted small">${s.away_mode
          ? `Mela is running both platforms${s.away_until ? ` until ${esc(when(s.away_until))}` : " until you switch this off"}. Limits: $${lim.per_item_usd}/item, $${lim.daily_usd}/day.`
          : `Off: the agent decides within $${lim.per_item_usd}/item and $${lim.daily_usd}/day and sends everything else to you.`}</div>
        ${s.away_mode && s.away_note ? `<div class="small" style="margin-top:4px">“${esc(s.away_note)}”</div>` : ""}
      </div>
      <label class="switch"><input type="checkbox" id="awayToggle" ${s.away_mode ? "checked" : ""}><span></span></label>
    </div>
    ${d.needs_you.length ? `<h2>Needs you · ${d.needs_you.length}</h2><div class="list">${d.needs_you.map(needsCard).join("")}</div>` : `<h2>Needs you</h2><div class="item muted">Nothing is waiting on you. ✓</div>`}
    <h2>Today</h2>
    <div class="grid">
      <div class="card"><div class="k">Mela, last 24h</div><div class="v">${auto} decided</div><div class="muted small">${today.filter((x) => x.outcome === "escalated").length} sent to you · ${today.filter((x) => x.outcome === "held").length} held · last run ${esc(ago(s.last_run_at))}</div></div>
      <div class="card sokie"><div class="k">Sokie</div><div class="v">${sk.errands_24h} new jobs</div><div class="muted small">${sk.approvals.length} approvals pending · ${openWork} open work items · ${sk.agents.length - sokiePaused}/${sk.agents.length} agents on</div></div>
      <div class="card soki"><div class="k">Soki</div>${so.configured === false ? `<div class="v" style="font-size:16px">Not connected</div><div class="muted small">Add Soki's keys to the backend to connect it.</div>` : so.error ? `<div class="muted small">${esc(so.error)}</div>` :
        `<div class="v">${(so.reports ?? []).filter((r) => r.severity === "high").length} high alerts</div><div class="muted small">${(so.approvals ?? []).length} proposals pending · ${(so.agents ?? []).length - sokiPaused}/${(so.agents ?? []).length} agents active · 7 days</div>`}</div>
      <div class="card"><div class="k">Tasks</div><div class="v">${d.tasks.length} open</div><div class="muted small">${d.tasks.filter((t) => t.due_at && Date.parse(t.due_at) < Date.now()).length} overdue · ${d.tasks.filter((t) => t.priority === "urgent").length} urgent</div></div>
    </div>
    <h2>Coming up</h2>
    <div class="list">${d.calendar.filter((e) => Date.parse(e.starts_at) > Date.now() - 3600000).slice(0, 5).map(eventItem).join("") || `<div class="item muted">Nothing scheduled.</div>`}</div>
    <h2>Latest decisions</h2>
    <div class="list">${d.decisions.slice(0, 6).map(decisionItem).join("") || `<div class="item muted">No decisions yet.</div>`}</div>`;
}
function needsCard(x) {
  const r = x.request ?? {};
  return h`<div class="item"><div class="row between"><div>${plat(x.platform)} ${tag(x.outcome)}</div><span class="muted small">${esc(ago(x.created_at))}</span></div>
    <div class="t" style="margin-top:6px">${esc(r.summary ?? x.summary)}</div>
    <div class="m">${esc(x.rationale ?? "")}</div>
    ${r.reason ? `<div class="m">Agent's reason: ${esc(r.reason)}</div>` : ""}
    <details style="margin-top:6px"><summary>Details</summary><pre class="params">${esc(JSON.stringify(r.params ?? r.payload ?? {}, null, 2))}</pre></details>
    <div class="row" style="margin-top:10px;gap:8px">
      <button class="btn good small" data-decide="${esc(x.item_id)}" data-p="${esc(x.platform)}" data-a="1">Approve</button>
      <button class="btn bad small" data-decide="${esc(x.item_id)}" data-p="${esc(x.platform)}" data-a="0">${x.platform === "sokie" ? "Reject" : "Deny"}</button>
    </div></div>`;
}
const eventItem = (e) => h`<div class="item"><div class="row between"><div class="t">${esc(e.title)}</div>${e.platform ? plat(e.platform) : ""}</div>
  <div class="m">${esc(when(e.starts_at))}${e.location ? ` · ${esc(e.location)}` : ""}${e.source === "google" ? " · Google Calendar" : e.source === "social" ? ` · social (${esc(e.status)})` : ""}</div></div>`;
// Any decision Mela made can be vetoed by the founder (reversed where the system can).
const vetoable = (x) => !x.vetoed_at && !String(x.mode).startsWith("founder") && !String(x.outcome).startsWith("founder_") && x.item_type !== "veto";
const decisionItem = (x) => h`<div class="item"><div class="row between"><div>${plat(x.platform)} ${tag(x.outcome)} <span class="muted small">${esc(x.action)} · ${esc(x.mode)}</span></div><span class="muted small">${esc(ago(x.created_at))}</span></div>
  <div class="t" style="margin-top:6px">${esc(x.summary)}${Number(x.amount_usd) ? ` · $${Number(x.amount_usd).toFixed(2)}` : ""}</div>${x.rationale ? `<div class="m">${esc(x.rationale)}</div>` : ""}
  ${x.vetoed_at ? `<div class="m" style="margin-top:6px">${tag("failed", "Vetoed")} ${esc(x.veto_note ?? "")} ${x.veto_result ? `· ${esc(x.veto_result)}` : ""}</div>` : vetoable(x) ? `<div class="row" style="margin-top:8px"><button class="btn small" data-veto="${esc(x.id)}">Veto</button></div>` : ""}</div>`;
function wireVeto() {
  document.querySelectorAll("[data-veto]").forEach((b) => (b.onclick = async () => {
    const note = prompt("Veto this decision. Why? (Mela learns from it.)");
    if (note === null) return;
    b.disabled = true;
    try { const r = await api("veto", { id: b.dataset.veto, note }); toast(r.message); refresh(true); }
    catch (e) { toast(e.message); b.disabled = false; }
  }));
}

// ---------------------------------------------------------------- org (the pyramid)
function viewOrg(d) {
  const org = d.org ?? { departments: [], agents: [] }, sc = d.scorecard;
  const byDept = new Map((sc?.departments ?? []).map((x) => [x.key, x]));
  const chip = (st) => tag(st === "red" ? "failed" : st === "amber" ? "escalated" : "done", st ?? "–");
  const people = (dept, p) => {
    const a = org.agents.filter((x) => x.department === dept && x.platform === p);
    const head = a.find((x) => x.is_head);
    if (!a.length) return `<div class="m">No agent yet: Mela covers it directly.</div>`;
    const rest = a.filter((x) => !x.is_head).map((x) => esc(x.name));
    return `<div class="m"><b>Head:</b> ${esc(head?.name ?? "—")}${rest.length ? ` · ${rest.join(", ")}` : ""}</div>`;
  };
  const nums = (n) => Object.entries(n ?? {}).filter(([, v]) => v !== null && v !== undefined).map(([k, v]) => `${esc(k.replace(/_/g, " "))}: ${esc(v)}`).join(" · ");
  const side = (dept, p, label, cls) => {
    const s = byDept.get(dept)?.[p];
    const why = (s?.reasons ?? []).filter((r) => !r.startsWith("No agent"));
    return h`<div class="card ${cls}" style="margin:6px 0"><div class="row between"><div class="k">${label}</div>${chip(s?.status)}</div>
      ${people(dept, p)}
      ${why.length ? `<ul class="m" style="margin:6px 0 0 18px;padding:0">${why.map((r) => `<li>${esc(r)}</li>`).join("")}</ul>` : ""}
      ${nums(s?.numbers) ? `<div class="muted small" style="margin-top:6px">${nums(s.numbers)}</div>` : ""}</div>`;
  };
  const ng = sc?.not_green ?? [];
  const red = ng.filter((x) => x.status === "red").length, amber = ng.filter((x) => x.status === "amber").length;
  return h`<h2>The pyramid</h2>
    <div class="card"><div class="k">You (founder)</div><div>The only person who gets Mela's reports, and the only one who can veto its decisions. Veto any decision in Home or Log.</div></div>
    <div style="text-align:center" class="muted">▼</div>
    <div class="card"><div class="k">Mela — CEO of Sokie and Soki</div><div>Scores every department on both companies each run, works whatever is not green, and reports only the exceptions to you.</div>
      <div class="muted small" style="margin-top:6px">${sc ? `${red} red · ${amber} amber · scored ${esc(ago(sc.at))}` : "Not scored yet."}</div></div>
    <div style="text-align:center" class="muted">▼</div>
    ${org.departments.map((dp) => h`<h2>${esc(dp.name)}</h2><div class="muted small" style="margin:-4px 0 6px">${esc(dp.mission)}</div>
      ${side(dp.key, "sokie", "Sokie", "sokie")}${side(dp.key, "soki", "Soki", "soki")}`).join("")}`;
}

const wire = {};
wire.home = () => {
  document.getElementById("awayToggle").onchange = (e) => { if (e.target.checked) openAway(); else setMode(false); };
  wireDecide();
  wireVeto();
};
function wireDecide() {
  document.querySelectorAll("[data-decide]").forEach((b) => (b.onclick = async () => {
    const approve = b.dataset.a === "1";
    const note = approve ? "" : prompt("Reason (the agent and the log will see it):") ?? null;
    if (note === null) return;
    b.disabled = true;
    try { const r = await api("decide", { platform: b.dataset.p, id: b.dataset.decide, approve, note }); toast(r.message); await refresh(true); }
    catch (e) { toast(e.message); b.disabled = false; }
  }));
}
function openAway() {
  const m = modal(h`<h1>Turn on away mode</h1>
    <p class="muted small">Mela, your super agent, controls every AI agent and runs Sokie and Soki as you would: it settles everything the platforms let any approver settle, inside your away limits, and makes every decision while you're away (when unsure it decides again, then rejects rather than risk it); only its hard limits wait for you. It still never bans anyone, moves money outside the platforms' own flows, deletes data, changes keys, or turns ads on.</p>
    <label class="f">Back on (optional — away mode ends by itself then)</label><input type="datetime-local" id="until">
    <label class="f">Note for the agent (optional)</label><textarea id="note" rows="3" placeholder="e.g. On duty until the 30th. Keep Nashville runner approvals moving."></textarea>
    <div class="row" style="margin-top:16px;gap:8px"><button class="btn primary" id="ok">Turn on</button><button class="btn" id="cancel">Cancel</button></div>`);
  m.querySelector("#cancel").onclick = () => { m.remove(); render(); };
  m.querySelector("#ok").onclick = async () => { await setMode(true, fromLocal(m.querySelector("#until").value), m.querySelector("#note").value); m.remove(); };
}
async function setMode(away, until = null, note = "") {
  try { await api("set_mode", { away, until, note }); toast(away ? "Away mode on" : "Away mode off. Welcome back."); await refresh(true); }
  catch (e) { toast(e.message); render(); }
}
function modal(html) {
  const m = document.createElement("div"); m.className = "modal"; m.innerHTML = `<div class="sheet">${html}</div>`;
  m.onclick = (e) => { if (e.target === m) { m.remove(); render(); } };
  document.body.appendChild(m); return m;
}

// ---------------------------------------------------------------- CEO: strategy, protocols, charter, feedback
const isBackup = (via) => via && !String(via).startsWith("claude");
const kindLabel = { review: "Strategy review", alert: "Alert review", founder_request: "Your request" };
function reviewCard(r, open) {
  const sec = (label, text) => (text ? `<div class="k" style="margin-top:10px">${label}</div><div class="m" style="white-space:pre-wrap">${esc(text)}</div>` : "");
  const acts = (r.actions ?? []).map((a) => `<li>${esc(a.type.replace(/_/g, " "))}: ${esc(a.title ?? a.question ?? a.agent ?? "")}${a.assignee ? ` <span class="muted">(${esc(a.assignee)})</span>` : ""}${a.sent ? ` <span class="muted">sent to ${a.sent}</span>` : ""}${a.skipped ? ` <span class="muted">— ${esc(a.skipped)}</span>` : ""}${a.error || a.ok === false ? ` <span style="color:var(--bad)">— ${esc(a.error ?? a.message)}</span>` : ""}</li>`).join("");
  const kpis = (r.kpis ?? []).map((k) => `<tr><td>${plat(k.platform)}</td><td>${esc(k.name)}</td><td>${esc(k.now)}</td><td>${esc(k.target)}</td><td class="muted">${esc(k.by ?? "")}</td></tr>`).join("");
  const verdictTag = { real: "urgent", unclear: "held", false_positive: "done", not_reviewed: "urgent" };
  const tri = (r.security_triage ?? []).map((t) => `<li>${tag(verdictTag[t.verdict] ?? "normal", String(t.verdict).replace("_", " "))} <b>${esc(String(t.rule).replace(/_/g, " "))}</b> <span class="muted">${esc(t.subject ?? "")}</span><div class="m">${esc(t.outcome ?? "")}</div>${t.reasoning ? `<div class="m muted">${esc(t.reasoning)}</div>` : ""}${(t.actions ?? []).map((a) => `<div class="m">${esc(String(a.action ?? "").replace(/_/g, " "))}: ${a.approved ? "approved — " + esc(a.result ?? "") : a.rejected ? "turned down" : "not done — " + esc(a.why ?? "")}</div>`).join("")}</li>`).join("");
  const ideas = (r.growth_ideas ?? []).map((g) => `<li>${plat(g.platform)} <b>${esc(g.idea)}</b><div class="m">Why now: ${esc(g.why_now)}</div><div class="m">Impact: ${esc(g.expected_impact)}${g.cost ? ` · Cost: ${esc(g.cost)}` : ""}</div><div class="m">Mission: ${esc(g.mission_fit)}</div><div class="m">Next: ${esc(g.next_step)}</div></li>`).join("");
  const reps = (r.reports_requested ?? []).map((q) => `<li>${esc(q.name)} <span class="muted">(${q.days}d)</span> — ${esc(q.reason)}</li>`).join("");
  const opts = (r.options ?? []).map((o) => `<li><b>${esc(o.option)}</b><div class="m">+ ${esc(o.upside)}</div><div class="m">− ${esc(o.downside)}</div><div class="m">Mission: ${esc(o.mission_fit)}</div></li>`).join("");
  return h`<div class="item"><div class="row between"><div>${tag(r.kind === "alert" ? "urgent" : "normal", kindLabel[r.kind] ?? r.kind)} ${isBackup(r.via) ? tag("held", "backup AI") : ""}</div><span class="muted small">${esc(when(r.created_at))}</span></div>
    <div class="t" style="margin-top:6px">${esc(r.title)}</div>
    <div class="m"><b>Decision:</b> ${esc(r.decision)}</div>
    ${(r.security_triage ?? []).length ? `<div class="m">Security: ${r.security_triage.length} alerts given a verdict</div>` : ""}
    <details ${open ? "open" : ""}><summary>Security, staff, agents, growth, thinking and actions</summary>
      ${tri ? `<div class="k" style="margin-top:10px">Security triage (every alert)</div><ul class="small">${tri}</ul>` : ""}
      ${sec("Staff audit", r.staff_findings)}${sec("Agent audit", r.agent_findings)}
      ${ideas ? `<div class="k" style="margin-top:10px">Growth ideas</div><ul class="small">${ideas}</ul>` : ""}
      ${reps ? `<div class="k" style="margin-top:10px">Reports it asked for (read in a follow-up review 2h later)</div><ul class="small">${reps}</ul>` : ""}
      ${sec("Situation", r.situation)}${sec("Analysis", r.analysis)}
      ${opts ? `<div class="k" style="margin-top:10px">Options weighed</div><ul class="small">${opts}</ul>` : ""}
      ${sec("Why this option", r.reasoning)}${sec("Mission check", r.mission_check)}
      ${kpis ? `<div class="k" style="margin-top:10px">KPIs</div><table class="small kpi"><tr><th></th><th>Measure</th><th>Now</th><th>Target</th><th>By</th></tr>${kpis}</table>` : ""}
      ${sec("Risks", r.risks)}${sec("Questions for you", r.questions_for_founder)}
      ${acts ? `<div class="k" style="margin-top:10px">What it did</div><ul class="small">${acts}</ul>` : ""}
      <div class="k" style="margin-top:10px">Your feedback ${r.founder_feedback_at ? `<span class="muted">(${esc(ago(r.founder_feedback_at))})</span>` : ""}</div>
      <textarea rows="2" data-fbtext="${esc(r.id)}" placeholder="Agree? Disagree? The next review reads this.">${esc(r.founder_feedback ?? "")}</textarea>
      <button class="btn small" style="margin-top:6px" data-fb="${esc(r.id)}">Send feedback</button>
    </details></div>`;
}
function viewCeo(d) {
  const st = d.strategy ?? [], pr = (d.protocols ?? []).filter((p) => p.status === "active");
  const s = d.settings;
  const next = s.last_review_at ? new Date(Date.parse(s.last_review_at) + s.review_every_hours * 3600000) : null;
  return h`<div class="row between"><h1>Acting CEO</h1><button class="btn primary" id="reviewNow">Run a review</button></div>
    <p class="muted small">Mela reviews both platforms every ${s.review_every_hours}h and whenever something new breaks. Each review gives every security alert a verdict, audits every staff account and agent, reads the numbers and feedback, proposes growth ideas, asks for reports and features it needs, decides against your charter and writes down why.${next ? ` Next review ${esc(when(next.toISOString()))}.` : ""}</p>
    ${(d.security_queue ?? []).length ? h`<h2>Security alerts still open · ${d.security_queue.length}</h2><div class="list">${d.security_queue.map((q) => h`<div class="item"><div class="row between"><div>${tag(q.severity === "critical" || q.severity === "high" ? "urgent" : "normal", q.severity)} <b>${esc(q.rule.replace(/_/g, " "))}</b></div><span class="muted small">${esc(q.status.replace("_", " "))} · ${esc(ago(q.last_seen))}</span></div><div class="m">${esc(q.subject)}${q.pending ? ` · ${q.pending} sanction${q.pending > 1 ? "s" : ""} waiting` : ""}</div></div>`).join("")}</div>` : ""}
    <h2>Agent reports · ${(d.agent_reports ?? []).filter((r) => !r.reviewed_at).length} waiting</h2>
    <p class="muted small">Every action an agent takes on either platform is reported here and reviewed by Mela as it comes in.</p>
    <div class="list">${(d.agent_reports ?? []).slice(0, 30).map((r) => h`<div class="item"><div class="row between"><div>${plat(r.platform)} <b>${esc(r.agent_key)}</b> ${r.verdict ? tag(r.verdict === "ok" ? "done" : r.verdict === "concern" ? "held" : "urgent", r.verdict) : tag("normal", "reviewing")}</div><span class="muted small">${esc(ago(r.acted_at))}</span></div>
      <div class="m">${esc(r.action ?? "")}${r.outcome ? ` → ${esc(r.outcome)}` : ""}: ${esc(r.summary ?? "")}</div>${r.note ? `<div class="m muted">CEO: ${esc(r.note)}</div>` : ""}${(r.response ?? []).filter((x) => x.title || x.message).map((x) => `<div class="m">${esc(x.type)}: ${esc(x.title ?? x.message ?? x.agent ?? "")}</div>`).join("")}</div>`).join("") || `<div class="item muted">No reports yet.</div>`}</div>
    <h2>Strategy journal</h2>
    <div class="list">${st.map((r, i) => reviewCard(r, i === 0)).join("") || `<div class="item muted">No reviews yet. The first one runs within 10 minutes.</div>`}</div>
    <h2>Asked of engineering · ${(d.capabilities ?? []).filter((c) => !["done", "declined"].includes(c.status)).length} open</h2>
    <div class="list">${(d.capabilities ?? []).slice(0, 20).map((c) => h`<div class="item"><div class="row between"><div>${plat(c.platform)} ${tag(c.priority === "urgent" || c.priority === "high" ? "urgent" : "normal", c.priority)} ${tag(c.status === "done" ? "done" : c.status === "declined" ? "held" : "normal", c.status)}</div><span class="muted small">${esc(ago(c.created_at))}</span></div>
      <div class="t" style="margin-top:6px">${esc(c.title)}</div>${c.why ? `<div class="m">Why: ${esc(c.why)}</div>` : ""}${c.spec ? `<div class="m muted">${esc(c.spec)}</div>` : ""}${c.founder_note ? `<div class="m">You: ${esc(c.founder_note)}</div>` : ""}
      ${["done", "declined"].includes(c.status) ? "" : `<div class="row" style="gap:6px;margin-top:6px"><button class="btn small" data-cap="${esc(c.id)}" data-st="accepted">Accept</button><button class="btn small" data-cap="${esc(c.id)}" data-st="done">Done</button><button class="btn small bad" data-cap="${esc(c.id)}" data-st="declined">Decline</button></div>`}</div>`).join("") || `<div class="item muted">Nothing asked yet.</div>`}</div>
    <h2>Standing protocols · ${pr.length}</h2>
    <div class="list">${pr.map((p) => h`<div class="item"><div class="row between"><div>${plat(p.platform)} <span class="muted small">by ${esc(p.created_by)} · ${esc(ago(p.created_at))}</span></div><button class="btn small bad" data-retire="${esc(p.id)}">Retire</button></div>
      <div class="t" style="margin-top:6px">${esc(p.title)}</div><div class="m">${esc(p.rule)}</div>${p.reason ? `<div class="m muted">Why: ${esc(p.reason)}</div>` : ""}</div>`).join("") || `<div class="item muted">None yet.</div>`}</div>
    <button class="btn small" id="newProtocol" style="margin-top:8px">+ Protocol</button>
    <h2>Your charter</h2>
    <div class="list">${(d.charter ?? []).map((c) => h`<div class="item" data-charter="${esc(c.platform)}" style="cursor:pointer"><div class="row between">${plat(c.platform)}<span class="muted small">edit</span></div>
      <div class="t" style="margin-top:6px">${esc(c.mission)}</div>${c.north_star ? `<div class="m">North star: ${esc(c.north_star)}</div>` : ""}
      <div class="m">${c.principles.length} principles · ${c.red_lines.length} red lines</div></div>`).join("")}</div>
    <h2>What users are saying · Sokie</h2>
    ${(d.feedback_asks ?? []).length ? `<div class="list">${d.feedback_asks.slice(0, 3).map((a) => `<div class="item"><div class="m">Asked ${a.sent_count} ${esc(a.audience)} ${esc(ago(a.created_at))}:</div><div class="t">${esc(a.question)}</div><div class="m">${(d.feedback ?? []).filter((f) => f.screen === "ask:" + a.id).length} answers</div></div>`).join("")}</div>` : ""}
    <div class="list" style="margin-top:8px">${(d.feedback ?? []).slice(0, 15).map((f) => h`<div class="item"><div class="row between"><div>${tag(f.kind === "bug" ? "urgent" : f.kind === "praise" ? "done" : "normal", f.kind)}${f.rating ? ` <span class="muted small">${"★".repeat(f.rating)}</span>` : ""} <span class="muted small">${esc(f.role ?? "")}</span></div><span class="muted small">${esc(ago(f.created_at))}</span></div><div class="m" style="margin-top:4px">${esc(f.message)}</div></div>`).join("") || `<div class="item muted">No feedback yet.</div>`}</div>`;
}
wire.ceo = (d) => {
  document.getElementById("reviewNow").onclick = () => {
    const m = modal(h`<h1>Run a strategy review</h1><p class="muted small">It reads both platforms now and writes a documented review. Takes up to a minute or two.</p>
      <label class="f">Anything to focus on? (optional)</label><textarea id="focus" rows="3" placeholder="e.g. Should we open a second city before summer?"></textarea>
      <div class="row" style="margin-top:16px;gap:8px"><button class="btn primary" id="go">Run it</button><button class="btn" id="cancel">Cancel</button></div>`);
    m.querySelector("#cancel").onclick = () => { m.remove(); render(); };
    m.querySelector("#go").onclick = async (e) => {
      e.target.disabled = true; e.target.textContent = "Thinking…";
      try { const r = await api("strategy_now", { focus: m.querySelector("#focus").value }); m.remove(); toast(r?.error ? `Couldn't: ${r.error}` : `Done: ${r.title}`); await refresh(true); }
      catch (err) { toast(err.message); e.target.disabled = false; e.target.textContent = "Run it"; }
    };
  };
  document.querySelectorAll("[data-fb]").forEach((b) => (b.onclick = async () => {
    const note = document.querySelector(`[data-fbtext="${b.dataset.fb}"]`).value.trim(); if (!note) return toast("Write your feedback first.");
    try { await api("strategy_feedback", { id: b.dataset.fb, note }); toast("Thanks. The next review will act on it."); refresh(true); } catch (e) { toast(e.message); }
  }));
  document.querySelectorAll("[data-cap]").forEach((b) => (b.onclick = async () => {
    const note = b.dataset.st === "declined" ? prompt("Why decline? (the agent reads this)") : "";
    if (note === null) return;
    try { await api("capability_update", { id: b.dataset.cap, status: b.dataset.st, note }); toast("Saved"); refresh(true); } catch (e) { toast(e.message); }
  }));
  document.querySelectorAll("[data-retire]").forEach((b) => (b.onclick = async () => {
    const reason = prompt("Why retire this protocol?"); if (reason === null) return;
    try { await api("protocol_retire", { id: b.dataset.retire, reason }); toast("Retired"); refresh(true); } catch (e) { toast(e.message); }
  }));
  document.getElementById("newProtocol").onclick = () => {
    const m = modal(h`<h1>New protocol</h1><p class="muted small">A standing rule the agent follows in every later decision. It can't override your charter's red lines or the money limits.</p>
      <label class="f">Platform</label><select id="pf"><option>both</option><option>sokie</option><option>soki</option></select>
      <label class="f">Title</label><input type="text" id="pt"><label class="f">Rule</label><textarea id="pr" rows="3"></textarea><label class="f">Why</label><textarea id="pw" rows="2"></textarea>
      <div class="row" style="margin-top:16px;gap:8px"><button class="btn primary" id="save">Adopt</button><button class="btn" id="cancel">Cancel</button></div>`);
    const v = (id) => m.querySelector("#" + id).value;
    m.querySelector("#cancel").onclick = () => { m.remove(); render(); };
    m.querySelector("#save").onclick = async () => { try { const r = await api("protocol_save", { protocol: { platform: v("pf"), title: v("pt"), rule: v("pr"), reason: v("pw") } }); if (r?.[0]?.error) return toast(r[0].error); m.remove(); toast("Adopted"); refresh(true); } catch (e) { toast(e.message); } };
  };
  document.querySelectorAll("[data-charter]").forEach((el) => (el.onclick = () => charterForm(d.charter.find((c) => c.platform === el.dataset.charter))));
};
function charterForm(c) {
  const m = modal(h`<h1>Charter · ${c.platform === "both" ? "both companies" : c.platform === "sokie" ? "Sokie" : "Soki"}</h1>
    <p class="muted small">The agent checks every decision and review against this. It is yours: the agent can't change it.</p>
    <label class="f">Mission</label><textarea id="mi" rows="3">${esc(c.mission)}</textarea>
    <label class="f">North star (the one number that says we're winning)</label><input type="text" id="ns" value="${esc(c.north_star ?? "")}">
    <label class="f">Principles (one per line)</label><textarea id="pr" rows="6">${esc(c.principles.join("\n"))}</textarea>
    <label class="f">Red lines: never cross (one per line)</label><textarea id="rl" rows="5">${esc(c.red_lines.join("\n"))}</textarea>
    <div class="row" style="margin-top:16px;gap:8px"><button class="btn primary" id="save">Save</button><button class="btn" id="cancel">Close</button></div>`);
  const v = (id) => m.querySelector("#" + id).value;
  m.querySelector("#cancel").onclick = () => { m.remove(); render(); };
  m.querySelector("#save").onclick = async () => { try { await api("charter_save", { charter: { platform: c.platform, mission: v("mi"), north_star: v("ns"), principles: v("pr"), red_lines: v("rl") } }); m.remove(); toast("Charter saved"); refresh(true); } catch (e) { toast(e.message); } };
}

// ---------------------------------------------------------------- agents
function viewAgents(d) {
  const sk = d.sokie.agents, so = d.soki.agents ?? [];
  const stat = (o) => Object.entries(o).map(([k, v]) => `${v} ${k.replace(/_/g, " ")}`).join(" · ") || "no activity";
  return h`<h2>Sokie agents</h2><div class="card sokie">${sk.map((a) => h`<div class="agent-row"><div class="name"><div class="t">${esc(a.key.replace(/_/g, " "))}</div><div class="m">${esc(stat(a.last_24h))} (24h)${a.description ? ` — ${esc(a.description)}` : ""}</div></div>
      <label class="switch green"><input type="checkbox" data-agent="${esc(a.key)}" data-p="sokie" ${a.enabled ? "checked" : ""}><span></span></label></div>`).join("")}</div>
    <h2>Soki agents</h2><div class="card soki">${d.soki.configured === false ? `<p class="muted">Soki isn't connected to the backend yet.</p>` : so.map((a) => h`<div class="agent-row"><div class="name"><div class="t">${esc(a.agent_key.replace(/_/g, " "))}</div><div class="m">${esc(a.autonomy)} · ${a.last_24h.done} done, ${a.last_24h.failed} failed (24h)${a.reason ? ` — ${esc(a.reason)}` : ""}</div></div>
      <label class="switch green"><input type="checkbox" data-agent="${esc(a.agent_key)}" data-p="soki" ${a.status === "active" ? "checked" : ""} ${a.status === "retired" ? "disabled" : ""}><span></span></label></div>`).join("")}</div>
    ${(d.soki.reports ?? []).length ? `<h2>Soki agent reports · 7 days</h2><div class="list">${d.soki.reports.slice(0, 10).map((r) => h`<div class="item"><div class="row between"><div>${tag(r.severity === "high" ? "urgent" : "normal", r.severity)} <span class="muted small">${esc(r.domain)}</span></div><span class="muted small">${esc(ago(r.created_at))}</span></div><div class="t" style="margin-top:6px">${esc(r.title)}</div><details><summary>Read</summary><div class="m" style="white-space:pre-wrap">${esc(r.body)}</div></details></div>`).join("")}</div>` : ""}
    <h2>Sokie agents' recent actions</h2><div class="list">${d.sokie.recent_agent_actions.map((a) => h`<div class="item"><div class="row between"><div class="t">${esc(a.agent_key)}: ${esc(a.summary)}</div><span class="muted small">${esc(ago(a.created_at))}</span></div><div class="m">${esc(a.action)} · ${esc(a.outcome)}</div></div>`).join("")}</div>
    ${d.sokie.growth ? `<h2>Ads & growth</h2><div class="card sokie"><div class="k">Sokie growth agent</div><div>Monthly cap $${Number(d.sokie.growth.monthly_cap_usd).toFixed(0)} (set by Ads Hub, 70% share) · autopilot ${d.sokie.growth.autopilot ? "on" : "off"}</div><div class="muted small">${d.sokie.social.filter((p) => p.status === "needs_approval").length} social posts need approval in Sokie admin → Social.</div></div>` : ""}`;
}
wire.agents = () => {
  document.querySelectorAll("[data-agent]").forEach((el) => (el.onchange = async () => {
    try { const r = await api("set_agent", { platform: el.dataset.p, agent: el.dataset.agent, enabled: el.checked }); toast(r.message); if (!r.ok) el.checked = !el.checked; refresh(true); }
    catch (e) { toast(e.message); el.checked = !el.checked; }
  }));
};

// ---------------------------------------------------------------- tasks
function viewTasks(d) {
  const groups = { urgent: [], high: [], normal: [], low: [] };
  for (const t of d.tasks) groups[t.priority]?.push(t);
  const item = (t) => h`<div class="item" data-task="${esc(t.id)}" style="cursor:pointer"><div class="row between"><div class="row" style="gap:8px">${plat(t.platform)} ${t.status === "doing" ? tag("held", "doing") : ""} ${t.created_by === "control" ? `<span class="muted small">from agent</span>` : ""}</div>
    ${t.due_at ? `<span class="small ${Date.parse(t.due_at) < Date.now() ? "" : "muted"}" style="${Date.parse(t.due_at) < Date.now() ? "color:var(--bad)" : ""}">${esc(when(t.due_at))}</span>` : ""}</div>
    <div class="t" style="margin-top:6px">${esc(t.title)}</div>${t.notes ? `<div class="m">${esc(t.notes.slice(0, 160))}</div>` : ""}<div class="m">For: ${esc(t.assignee)}</div></div>`;
  return h`<div class="row between"><h1>Tasks</h1><button class="btn primary" id="newTask">+ Task</button></div>
    ${Object.entries(groups).filter(([, v]) => v.length).map(([k, v]) => `<h2>${k} · ${v.length}</h2><div class="list">${v.map(item).join("")}</div>`).join("") || `<p class="muted">No open tasks.</p>`}`;
}
wire.tasks = (d) => {
  document.getElementById("newTask").onclick = () => taskForm({});
  document.querySelectorAll("[data-task]").forEach((el) => (el.onclick = () => taskForm(d.tasks.find((t) => t.id === el.dataset.task))));
};
function taskForm(t) {
  const sel = (id, opts, v) => `<select id="${id}">${opts.map((o) => `<option ${o === v ? "selected" : ""}>${o}</option>`).join("")}</select>`;
  const m = modal(h`<h1>${t.id ? "Task" : "New task"}</h1>
    <label class="f">Title</label><input type="text" id="title" value="${esc(t.title)}">
    <label class="f">Notes</label><textarea id="notes" rows="4">${esc(t.notes)}</textarea>
    <div class="row"><div style="flex:1"><label class="f">Platform</label>${sel("platform", ["both", "sokie", "soki"], t.platform ?? "both")}</div>
    <div style="flex:1"><label class="f">Priority</label>${sel("priority", ["low", "normal", "high", "urgent"], t.priority ?? "normal")}</div></div>
    <div class="row"><div style="flex:1"><label class="f">Status</label>${sel("status", ["todo", "doing", "done"], t.status ?? "todo")}</div>
    <div style="flex:1"><label class="f">For</label><input type="text" id="assignee" value="${esc(t.assignee ?? "founder")}"></div></div>
    <label class="f">Due</label><input type="datetime-local" id="due" value="${localInput(t.due_at)}">
    <div class="row" style="margin-top:16px;gap:8px"><button class="btn primary" id="save">Save</button>${t.id ? `<button class="btn good" id="done">Mark done</button><button class="btn bad" id="del">Delete</button>` : ""}<span class="spacer"></span><button class="btn" id="cancel">Close</button></div>`);
  const v = (id) => m.querySelector("#" + id).value;
  const save = async (extra = {}) => {
    try { await api("task_save", { task: { id: t.id, title: v("title"), notes: v("notes"), platform: v("platform"), priority: v("priority"), status: v("status"), assignee: v("assignee"), due_at: fromLocal(v("due")), ...extra } }); m.remove(); toast("Saved"); refresh(true); }
    catch (e) { toast(e.message); }
  };
  m.querySelector("#save").onclick = () => save();
  m.querySelector("#cancel").onclick = () => { m.remove(); render(); };
  if (t.id) {
    m.querySelector("#done").onclick = () => save({ status: "done" });
    m.querySelector("#del").onclick = async () => { if (!confirm("Delete this task? This can't be undone.")) return; await api("task_delete", { id: t.id }); m.remove(); refresh(true); };
  }
}

// ---------------------------------------------------------------- calendar
function viewCalendar(d) {
  const days = new Map();
  for (const e of d.calendar) {
    const k = new Date(e.starts_at).toLocaleDateString([], { timeZone: TZ, weekday: "long", month: "long", day: "numeric" });
    if (!days.has(k)) days.set(k, []); days.get(k).push(e);
  }
  const dueTasks = d.tasks.filter((t) => t.due_at).slice(0, 8);
  return h`<div class="row between"><h1>Calendar</h1><button class="btn primary" id="newEvent">+ Event</button></div>
    <p class="muted small">Your Control Center events, both brands' scheduled social posts${d.calendar.some((e) => e.source === "google") ? ", and your Google Calendar" : ""}. Next 30 days.</p>
    ${[...days.entries()].map(([k, es]) => `<div class="day">${esc(k)}</div><div class="list">${es.map((e) => `<div data-ev="${esc(e.id)}" style="${e.source === "control" ? "cursor:pointer" : ""}">${eventItem(e)}</div>`).join("")}</div>`).join("") || `<p class="muted">Nothing scheduled.</p>`}
    ${dueTasks.length ? `<h2>Task deadlines</h2><div class="list">${dueTasks.map((t) => `<div class="item"><div class="t">${esc(t.title)}</div><div class="m">${esc(when(t.due_at))}</div></div>`).join("")}</div>` : ""}`;
}
wire.calendar = (d) => {
  document.getElementById("newEvent").onclick = () => eventForm({});
  document.querySelectorAll("[data-ev]").forEach((el) => { const e = d.calendar.find((x) => x.id === el.dataset.ev); if (e?.source === "control") el.onclick = () => eventForm(e); });
};
function eventForm(e) {
  const m = modal(h`<h1>${e.id ? "Event" : "New event"}</h1>
    <label class="f">Title</label><input type="text" id="title" value="${esc(e.title)}">
    <label class="f">Platform</label><select id="platform">${["both", "sokie", "soki"].map((o) => `<option ${o === (e.platform ?? "both") ? "selected" : ""}>${o}</option>`).join("")}</select>
    <div class="row"><div style="flex:1"><label class="f">Starts</label><input type="datetime-local" id="start" value="${localInput(e.starts_at)}"></div><div style="flex:1"><label class="f">Ends</label><input type="datetime-local" id="end" value="${localInput(e.ends_at)}"></div></div>
    <label class="f">Where</label><input type="text" id="loc" value="${esc(e.location)}">
    <label class="f">Notes</label><textarea id="notes" rows="3">${esc(e.notes)}</textarea>
    <div class="row" style="margin-top:16px;gap:8px"><button class="btn primary" id="save">Save</button>${e.id ? `<button class="btn bad" id="del">Delete</button>` : ""}<span class="spacer"></span><button class="btn" id="cancel">Close</button></div>`);
  const v = (id) => m.querySelector("#" + id).value;
  m.querySelector("#save").onclick = async () => {
    if (!v("start")) return toast("Pick a start time.");
    try { await api("event_save", { event: { id: e.id, title: v("title"), platform: v("platform"), starts_at: fromLocal(v("start")), ends_at: fromLocal(v("end")), location: v("loc"), notes: v("notes") } }); m.remove(); toast("Saved"); refresh(true); }
    catch (err) { toast(err.message); }
  };
  m.querySelector("#cancel").onclick = () => { m.remove(); render(); };
  if (e.id) m.querySelector("#del").onclick = async () => { if (!confirm("Delete this event?")) return; await api("event_delete", { id: e.id }); m.remove(); refresh(true); };
}

// ---------------------------------------------------------------- chat
function viewChat(d) {
  return h`<h1>Mela <span class="muted small">super agent</span></h1><p class="muted small">Ask about either platform or tell it what to do: “What needs me today?”, “Pause Soki's marketing analytics agent”, “Add a task to renew the Nashville business license by Friday”.</p>
    <div class="chat" id="chat">${d.messages.map((m) => `<div class="msg ${m.role}">${esc(m.content)}</div>`).join("") || `<div class="muted small">No messages yet.</div>`}</div>
    <form class="composer" id="composer"><input type="text" id="msg" placeholder="Message Mela…" autocomplete="off" ${state.chatBusy ? "disabled" : ""}><button class="btn primary" ${state.chatBusy ? "disabled" : ""}>Send</button></form>`;
}
wire.chat = () => {
  const box = document.getElementById("chat"); box.lastElementChild?.scrollIntoView({ block: "end" });
  document.getElementById("composer").onsubmit = async (e) => {
    e.preventDefault();
    const input = document.getElementById("msg"); const text = input.value.trim(); if (!text) return;
    state.chatBusy = true;
    box.insertAdjacentHTML("beforeend", `<div class="msg user">${esc(text)}</div><div class="msg assistant muted" id="typing">Thinking…</div>`);
    input.value = ""; input.disabled = true; document.getElementById("typing").scrollIntoView({ block: "end" });
    try {
      const r = await api("chat", { message: text });
      document.getElementById("typing").outerHTML = `<div class="msg assistant">${esc(r.reply)}${r.actions?.length ? `<div class="acts">Did: ${esc(r.actions.join(" · "))}</div>` : ""}</div>`;
      state.chatBusy = false; await refresh(true);
    } catch (err) {
      state.chatBusy = false; document.getElementById("typing").textContent = "Error: " + err.message; input.disabled = false;
    }
  };
};

// ---------------------------------------------------------------- log
function viewLog(d) {
  return h`<div class="row between"><h1>Decision log</h1><button class="btn" id="runNow">Run agent now</button></div>
    <p class="muted small">Everything Mela and you have decided here, newest first.</p>
    <div class="list">${d.decisions.map(decisionItem).join("") || `<p class="muted">Nothing yet.</p>`}</div>`;
}
wire.log = () => {
  wireVeto();
  document.getElementById("runNow").onclick = async (e) => {
    e.target.disabled = true;
    try { const r = await api("run_now"); toast(r.skipped ? `Skipped: ${r.skipped}` : `Done: ${r.settled.length} item(s) reviewed`); await refresh(true); }
    catch (err) { toast(err.message); } finally { e.target.disabled = false; }
  };
};

// ---------------------------------------------------------------- settings
function openSettings() {
  const s = state.data?.settings; if (!s) return;
  const L = s.limits;
  const num = (id, v, step = "1") => `<input type="number" id="${id}" value="${v}" step="${step}" min="0">`;
  const m = modal(h`<h1>Control settings</h1>
    <div class="row between" style="margin-top:12px"><div><div class="t">Mela (super agent)</div><div class="muted small">Off: it decides nothing; everything stays in each platform's queue.</div></div>
      <label class="switch green"><input type="checkbox" id="enabled" ${s.agent_enabled ? "checked" : ""}><span></span></label></div>
    <h2>Within limits (normal)</h2>
    <div class="row"><div style="flex:1"><label class="f">Max per item ($)</label>${num("n_item", L.normal.per_item_usd)}</div><div style="flex:1"><label class="f">Max per day ($)</label>${num("n_day", L.normal.daily_usd)}</div><div style="flex:1"><label class="f">Min confidence</label>${num("n_conf", L.normal.min_confidence, "0.05")}</div></div>
    <h2>Away mode</h2>
    <div class="row"><div style="flex:1"><label class="f">Max per item ($)</label>${num("a_item", L.away.per_item_usd)}</div><div style="flex:1"><label class="f">Max per day ($)</label>${num("a_day", L.away.daily_usd)}</div><div style="flex:1"><label class="f">Min confidence</label>${num("a_conf", L.away.min_confidence, "0.05")}</div></div>
    <h2>Nothing waits forever</h2>
    <label class="f">If nobody decides within (hours)</label>${num("fb", s.fallback_hours ?? 12)}
    <p class="muted small" style="margin-top:4px">…the agent settles it by its no-AI rules (retry failed payouts; follow the requesting agent when it was confident enough), still inside your limits. Otherwise it reminds you again. If Claude is out of credit it switches to Cloudflare AI automatically, and to the rules if both are down.</p>
    <label class="f">Daily brief at (hour, ${esc(s.timezone)})</label>${num("hour", s.digest_hour)}
    <label class="f">CEO review every (hours; 12 = twice a day, minimum 6)</label>${num("rev", s.review_every_hours ?? 12)}
    <p class="muted small">Sokie's own master switch and per-agent limits (Sokie admin → AI agents → Limits) still apply on top of these.</p>
    <div class="row" style="margin-top:16px;gap:8px"><button class="btn primary" id="save">Save</button><button class="btn" id="cancel">Close</button><span class="spacer"></span><button class="btn bad" id="signout">Sign out</button></div>`);
  const n = (id) => Number(m.querySelector("#" + id).value);
  m.querySelector("#save").onclick = async () => {
    try {
      await api("set_settings", { agent_enabled: m.querySelector("#enabled").checked, digest_hour: Math.round(n("hour")), fallback_hours: Math.round(n("fb")), review_every_hours: Math.round(n("rev")),
        limits: { normal: { per_item_usd: n("n_item"), daily_usd: n("n_day"), min_confidence: n("n_conf") }, away: { per_item_usd: n("a_item"), daily_usd: n("a_day"), min_confidence: n("a_conf") } } });
      m.remove(); toast("Saved"); refresh(true);
    } catch (e) { toast(e.message); }
  };
  m.querySelector("#cancel").onclick = () => { m.remove(); render(); };
  m.querySelector("#signout").onclick = async () => { m.remove(); await sb.auth.signOut(); boot(); };
}

boot();

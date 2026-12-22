// Public dashboard: reads straight from the hosted database (read-only anon
// key), no login. One profile per Showdown username: ?user=<name>
(() => {
  "use strict";
  const CONFIG = window.SDH_CONFIG;
  const app = document.getElementById("app");
  const SPRITES = "https://play.pokemonshowdown.com/sprites/gen5/";
  const SEARCH_URL = "https://replay.pokemonshowdown.com/search.json";

  // ------------------------------------------------------------------ helpers
  const toID = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "");
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function h(tag, props, ...children) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v === undefined || v === null || v === false) continue;
      if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
      else if (k in node && k !== "list") node[k] = v;
      else node.setAttribute(k, v);
    }
    node.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
    return node;
  }
  const SVG_NS = "http://www.w3.org/2000/svg";
  function s(tag, attrs, ...children) {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs || {})) node.setAttribute(k, v);
    node.append(...children);
    return node;
  }

  async function rest(table, params) {
    const url = new URL(`${CONFIG.SUPABASE_URL}/rest/v1/${table}`);
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== "") url.searchParams.set(k, v);
    const res = await fetch(url, {
      headers: { apikey: CONFIG.SUPABASE_ANON_KEY, Authorization: `Bearer ${CONFIG.SUPABASE_ANON_KEY}` },
    });
    if (!res.ok) throw new Error(`Database request failed (${res.status})`);
    return res.json();
  }

  const dateFmt = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
  const dayFmt = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
  const dayYearFmt = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "2-digit" });
  const timeFmt = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
  const rel = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
  function ago(date) {
    const sec = (date - Date.now()) / 1000;
    const abs = Math.abs(sec);
    if (abs < 3600) return rel.format(Math.round(sec / 60), "minute");
    if (abs < 86400) return rel.format(Math.round(sec / 3600), "hour");
    if (abs < 86400 * 14) return rel.format(Math.round(sec / 86400), "day");
    return dayYearFmt.format(date);
  }
  const signed = (n) => (n > 0 ? "+" : n < 0 ? "−" : "±") + Math.abs(n);

  // ------------------------------------------------------------------ sprites
  // Showdown sprite IDs are "<base id>-<forme id>". These species have a
  // hyphen in the base name itself.
  const HYPHENATED = ["ho-oh", "jangmo-o", "hakamo-o", "kommo-o", "porygon-z", "nidoran-f", "nidoran-m", "wo-chien", "chien-pao", "ting-lu", "chi-yu"];
  function spriteId(species) {
    const name = species.replace(/-\*$/, "");
    const lower = name.toLowerCase();
    const base = HYPHENATED.find((b) => lower === b || lower.startsWith(b + "-"));
    const cut = base ? base.length : name.indexOf("-");
    if (cut < 0 || cut >= name.length) return toID(name);
    return toID(name.slice(0, cut)) + "-" + toID(name.slice(cut + 1));
  }

  function monIcon(species) {
    const id = spriteId(species);
    const label = species.replace(/-\*$/, "");
    const img = h("img", { className: "mon", alt: label, title: label, loading: "lazy", decoding: "async", width: 40, height: 34, src: `${SPRITES}${id}.png` });
    img.addEventListener("error", () => {
      const baseId = id.split("-")[0];
      if (id !== baseId && !img.dataset.retried) { // unknown forme: fall back to the base species
        img.dataset.retried = "1";
        img.src = `${SPRITES}${baseId}.png`;
      } else {
        img.replaceWith(h("span", { className: "mon text", title: label }, label.slice(0, 3)));
      }
    });
    return img;
  }

  // Decision: slots the replay never revealed are drawn as dashed "?" placeholders.
  function teamRow(team, size, who) {
    const known = Array.isArray(team) ? team : [];
    const hidden = Math.max(0, (size || 6) - known.length);
    return h("span", { className: "team", role: "img", "aria-label": `${who}: ${known.join(", ") || "nothing revealed"}${hidden ? `, ${hidden} not revealed` : ""}` },
      known.map(monIcon),
      Array.from({ length: hidden }, () => h("span", { className: "mon unknown", title: "Not revealed in this replay" }, "?")));
  }

  // -------------------------------------------------------------------- state
  const params = new URLSearchParams(location.search);
  const state = {
    user: toID(params.get("user")),
    typed: params.get("user") || "",
    format: toID(params.get("format")),
    outcome: "", opponent: "", sort: "newest",
    games: [], hasMore: false, loading: false,
    stats: [], displayName: "",
  };
  const SORTS = {
    newest: "played_at.desc",
    oldest: "played_at.asc",
    opponent: "opponent_id.asc,played_at.desc",
    format: "format_id.asc,played_at.desc",
    result: "outcome.desc,played_at.desc",
  };
  const els = {}; // live nodes: list, more, chart, count

  document.getElementById("q").value = state.typed;
  document.getElementById("search").addEventListener("submit", (e) => {
    e.preventDefault();
    const id = toID(document.getElementById("q").value);
    if (id) location.search = "?user=" + encodeURIComponent(id);
  });

  function syncUrl() {
    const p = new URLSearchParams({ user: state.user });
    if (state.format) p.set("format", state.format);
    history.replaceState(null, "", "?" + p);
  }

  // ------------------------------------------------------------------ screens
  const HOW_IT_WORKS = () => h("ol", { className: "muted" },
    h("li", {}, "Install the Showdown Game History browser extension (desktop Chrome or Firefox) and play as normal."),
    h("li", {}, "When a battle ends, the extension saves it as an official Showdown replay and tells this site the replay ID."),
    h("li", {}, "The game then shows up here for both players. No account or login is needed."));

  function renderHome() {
    document.title = "Showdown Game History";
    app.replaceChildren(h("section", { className: "panel empty" },
      h("h1", {}, "Every battle, saved automatically"),
      h("p", { className: "muted" }, "Pokémon Showdown only keeps a battle if someone uploads the replay. This keeps all of yours, with rating changes and teams. Search any username above."),
      HOW_IT_WORKS()));
  }

  function renderError(err) {
    app.replaceChildren(h("section", { className: "panel empty error" },
      h("h2", {}, "Couldn't load game history"),
      h("p", { className: "muted" }, String(err.message || err)),
      h("button", { type: "button", onclick: () => location.reload() }, "Try again")));
  }

  function importBox(text) {
    const status = h("p", { className: "muted small" }, text);
    const button = h("button", { type: "button", onclick: () => runImport(button, status) }, "Import past replays");
    return h("div", { className: "import" }, status, button);
  }

  function renderUnknown() {
    document.title = `${state.typed || state.user} – Showdown Game History`;
    app.replaceChildren(h("section", { className: "panel empty" },
      h("h1", {}, `No saved games for “${state.typed || state.user}” yet`),
      h("p", { className: "muted" }, "Games appear here once this player, or any of their opponents, uses the capture extension:"),
      HOW_IT_WORKS(),
      importBox("Already have public replays on Showdown? Import them. This is best-effort: Showdown's search only goes back so far, and old or private replays can't be imported.")));
  }

  async function load() {
    if (!state.user) return renderHome();
    app.replaceChildren(h("p", { className: "muted" }, "Loading…"));
    try {
      state.stats = await rest("player_format_stats", { player_id: `eq.${state.user}`, order: "games.desc" });
      if (!state.stats.length) return renderUnknown();
      if (state.format && !state.stats.some((f) => f.format_id === state.format)) state.format = "";
      renderProfile();
      await Promise.all([loadGames(true), loadChart()]);
    } catch (err) {
      renderError(err);
    }
  }

  function renderProfile() {
    const total = state.stats.reduce((a, f) => ({ games: a.games + f.games, wins: a.wins + f.wins, losses: a.losses + f.losses, ties: a.ties + f.ties }),
      { games: 0, wins: 0, losses: 0, ties: 0 });
    const record = (f) => `${f.wins}W ${f.losses}L` + (f.ties ? ` ${f.ties}T` : "");
    const name = h("h1", {}, state.displayName || state.typed || state.user);
    els.name = name;

    const chip = (id, title, sub) => h("button", {
      type: "button", className: "chip", "aria-pressed": String(state.format === id),
      onclick: () => setFormat(id),
    }, h("b", {}, title), h("span", {}, sub));
    els.chips = h("div", { className: "chips" },
      chip("", "All formats", `${total.games} games`),
      state.stats.map((f) => chip(f.format_id, f.format, record(f))));

    const select = (label, key, options) => h("label", {}, label,
      h("select", { onchange: (e) => { state[key] = e.target.value; if (key === "format") setFormat(state.format); else loadGames(true); } },
        options.map(([value, text]) => h("option", { value, selected: state[key] === value }, text))));
    let debounce = 0;
    els.formatSelect = select("Format", "format", [["", "All formats"], ...state.stats.map((f) => [f.format_id, f.format])]);

    els.chart = h("section", { className: "panel chart", hidden: true });
    els.list = h("ol", { className: "games" });
    els.count = h("span", { className: "muted small" });
    els.more = h("button", { type: "button", className: "more", hidden: true, onclick: () => loadGames(false) }, "Load more games");

    app.replaceChildren(
      h("section", { className: "panel profile" },
        h("div", { className: "profile-head" }, name,
          h("a", { className: "small", href: `https://pokemonshowdown.com/users/${state.user}`, rel: "noopener" }, "Showdown profile")),
        h("p", { className: "totals muted" }, `${total.games} saved games · ${record(total)}`),
        els.chips,
        importBox("Missing older games? Importing public replays from Showdown is best-effort.")),
      els.chart,
      h("section", {},
        h("div", { className: "list-head" }, h("h2", {}, "Games"), els.count),
        h("div", { className: "filters" },
          els.formatSelect,
          select("Result", "outcome", [["", "Any result"], ["win", "Wins"], ["loss", "Losses"], ["tie", "Ties"]]),
          h("label", {}, "Opponent", h("input", {
            type: "search", placeholder: "Username", autocapitalize: "none", spellcheck: false,
            oninput: (e) => {
              clearTimeout(debounce);
              debounce = setTimeout(() => { state.opponent = toID(e.target.value); loadGames(true); }, 300);
            },
          })),
          select("Sort by", "sort", [["newest", "Newest first"], ["oldest", "Oldest first"], ["opponent", "Opponent A–Z"], ["format", "Format"], ["result", "Result"]])),
        els.list, els.more));
  }

  function setFormat(id) {
    state.format = id;
    for (const c of els.chips.children) c.setAttribute("aria-pressed", "false");
    const index = id ? state.stats.findIndex((f) => f.format_id === id) + 1 : 0;
    els.chips.children[index]?.setAttribute("aria-pressed", "true");
    els.formatSelect.querySelector("select").value = id;
    syncUrl();
    loadGames(true);
    loadChart();
  }

  // -------------------------------------------------------------------- games
  let gamesRequest = 0;
  async function loadGames(reset) {
    const request = ++gamesRequest;
    if (reset) state.games = [];
    els.more.disabled = true;
    try {
      const rows = await rest("player_games", {
        player_id: `eq.${state.user}`,
        format_id: state.format && `eq.${state.format}`,
        outcome: state.outcome && `eq.${state.outcome}`,
        opponent_id: state.opponent && `like.${state.opponent}*`,
        order: SORTS[state.sort],
        offset: state.games.length,
        limit: CONFIG.PAGE_SIZE + 1, // one extra row tells us whether there is more
      });
      if (request !== gamesRequest) return;
      state.hasMore = rows.length > CONFIG.PAGE_SIZE;
      const page = rows.slice(0, CONFIG.PAGE_SIZE);
      if (reset) els.list.replaceChildren();
      state.games.push(...page);
      els.list.append(...page.map(gameCard));
      if (!state.displayName && state.games[0]) {
        state.displayName = state.games[0].player_name;
        els.name.textContent = state.displayName;
        document.title = `${state.displayName} – Showdown Game History`;
      }
      if (!state.games.length) els.list.append(h("li", { className: "panel muted" }, "No games match these filters."));
      els.count.textContent = state.games.length ? `Showing ${state.games.length}${state.hasMore ? "+" : ""}` : "";
      els.more.hidden = !state.hasMore;
    } catch (err) {
      if (request === gamesRequest) els.list.append(h("li", { className: "panel error" }, String(err.message || err)));
    } finally {
      els.more.disabled = false;
    }
  }

  function gameCard(g) {
    const date = new Date(g.played_at);
    const label = { win: "Win", loss: "Loss", tie: "Tie" }[g.outcome];
    let rating = h("span", { className: "muted small" }, g.rated ? "Rated" : "Unrated");
    if (g.rating_after !== null && g.rating_before !== null) {
      const delta = g.rating_after - g.rating_before;
      rating = h("span", {}, `${g.rating_before} → `, h("b", {}, String(g.rating_after)), " ",
        h("span", { className: delta > 0 ? "up" : delta < 0 ? "down" : "muted" }, `(${signed(delta)})`));
    }
    return h("li", { className: `game ${g.outcome}` },
      h("div", { className: "line1" },
        h("span", { className: "badge" }, label),
        h("a", { className: "stretch", href: `https://replay.pokemonshowdown.com/${g.id}`, target: "_blank", rel: "noopener", title: "Open replay" }, g.format),
        h("span", { className: "muted" }, " vs "),
        h("a", { className: "opp", href: `?user=${encodeURIComponent(g.opponent_id)}`, title: "View this player's history" }, g.opponent_name)),
      h("div", { className: "side" },
        h("time", { className: "when", dateTime: g.played_at, title: dateFmt.format(date) }, ago(date)),
        h("div", { className: "rating" }, rating)),
      h("div", { className: "teams" },
        teamRow(g.team, g.team_size, g.player_name),
        h("span", { className: "vs" }, "vs"),
        teamRow(g.opponent_team, g.opponent_team_size, g.opponent_name)));
  }

  // -------------------------------------------------------------------- chart
  // Post-game rating of rated games in one format. Consecutive points are
  // joined only when the later game started at the rating the earlier one
  // ended on; anything else means a game is missing, and the line breaks.
  let chartRequest = 0;
  let chartData = null;
  async function loadChart() {
    const request = ++chartRequest;
    const rated = state.stats.filter((f) => f.rated_games > 0);
    const format = state.format
      ? rated.find((f) => f.format_id === state.format)
      : [...rated].sort((a, b) => b.rated_games - a.rated_games)[0];
    if (!format) { els.chart.hidden = true; chartData = null; return; }
    try {
      const rows = await rest("player_games", {
        select: "id,played_at,rating_before,rating_after,outcome,opponent_name",
        player_id: `eq.${state.user}`, format_id: `eq.${format.format_id}`,
        rating_after: "not.is.null", order: "played_at.desc", limit: 1000,
      });
      if (request !== chartRequest) return;
      chartData = { format, points: rows.reverse().map((r) => ({ ...r, t: new Date(r.played_at).getTime() })) };
      drawChart();
    } catch {
      if (request === chartRequest) els.chart.hidden = true;
    }
  }

  function niceTicks(min, max, target) {
    const span = max - min || 1;
    const raw = span / target;
    const pow = 10 ** Math.floor(Math.log10(raw));
    const step = [1, 2, 5, 10].map((m) => m * pow).find((st) => span / st <= target) || 10 * pow;
    const ticks = [];
    for (let v = Math.ceil(min / step) * step; v <= max + 1e-9; v += step) ticks.push(Math.round(v));
    return ticks;
  }

  function drawChart() {
    const panel = els.chart;
    if (!chartData || !chartData.points.length) { panel.hidden = true; return; }
    panel.hidden = false;
    const { format, points } = chartData;
    const box = h("div", { className: "chart-box" });
    const tip = h("div", { className: "tip", hidden: true });
    const last = points[points.length - 1];
    panel.replaceChildren(
      h("div", { className: "chart-head" },
        h("h2", {}, `${format.format} rating`),
        h("span", { className: "muted small" }, `Now ${last.rating_after} · ${points.length} rated game${points.length === 1 ? "" : "s"}`)),
      box,
      h("p", { className: "muted small", style: "margin: 6px 0 0" }, "Each point is the rating after a saved game. The line breaks where games in between weren't captured."));

    const W = Math.max(280, box.clientWidth || 600);
    const H = W < 480 ? 190 : 230;
    const m = { l: 42, r: 12, t: 10, b: 24 };
    const values = points.map((p) => p.rating_after);
    let lo = Math.min(...values), hi = Math.max(...values);
    const pad = Math.max(10, (hi - lo) * 0.12);
    lo -= pad; hi += pad;
    const t0 = points[0].t, t1 = last.t;
    const x = (t) => (t1 === t0 ? (m.l + W - m.r) / 2 : m.l + ((t - t0) / (t1 - t0)) * (W - m.l - m.r));
    const y = (v) => m.t + (1 - (v - lo) / (hi - lo)) * (H - m.t - m.b);

    const svg = s("svg", { viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: "img", "aria-label": `${format.format} rating over time, currently ${last.rating_after}` });
    for (const v of niceTicks(lo, hi, 4)) {
      svg.append(s("line", { class: "grid", x1: m.l, x2: W - m.r, y1: y(v), y2: y(v) }),
        s("text", { class: "tick", x: m.l - 8, y: y(v) + 4, "text-anchor": "end" }, String(v)));
    }
    const spanDays = (t1 - t0) / 86400000;
    const xLabel = (t) => (spanDays < 2 ? timeFmt : spanDays > 300 ? dayYearFmt : dayFmt).format(new Date(t));
    if (t1 === t0) {
      svg.append(s("text", { class: "tick", x: x(t0), y: H - 6, "text-anchor": "middle" }, dayFmt.format(new Date(t0))));
    } else {
      const n = W < 480 ? 3 : 5;
      for (let i = 0; i < n; i++) {
        const t = t0 + ((t1 - t0) * i) / (n - 1);
        svg.append(s("text", { class: "tick", x: x(t), y: H - 6, "text-anchor": i === 0 ? "start" : i === n - 1 ? "end" : "middle" }, xLabel(t)));
      }
    }

    let d = "";
    const joined = points.map((p, i) => i > 0 && p.rating_before === points[i - 1].rating_after);
    points.forEach((p, i) => { d += `${joined[i] ? "L" : "M"}${x(p.t).toFixed(1)},${y(p.rating_after).toFixed(1)}`; });
    svg.append(s("path", { class: "series", d }));
    // Markers: every point on small charts; otherwise only points the line doesn't reach.
    points.forEach((p, i) => {
      const isolated = !joined[i] && !joined[i + 1];
      if (points.length <= 40 || isolated) svg.append(s("circle", { class: "pt", cx: x(p.t), cy: y(p.rating_after), r: points.length <= 40 ? 4 : 3 }));
    });

    const cross = s("line", { class: "cross", y1: m.t, y2: H - m.b, visibility: "hidden" });
    const focus = s("circle", { class: "pt", r: 5, visibility: "hidden" });
    svg.append(cross, focus);
    box.append(svg, tip);

    function show(ev) {
      const rect = svg.getBoundingClientRect();
      const px = ((ev.clientX - rect.left) / rect.width) * W;
      let best = 0;
      points.forEach((p, i) => { if (Math.abs(x(p.t) - px) < Math.abs(x(points[best].t) - px)) best = i; });
      const p = points[best];
      const cx = x(p.t), cy = y(p.rating_after);
      cross.setAttribute("x1", cx); cross.setAttribute("x2", cx); cross.setAttribute("visibility", "visible");
      focus.setAttribute("cx", cx); focus.setAttribute("cy", cy); focus.setAttribute("visibility", "visible");
      const delta = p.rating_after - p.rating_before;
      tip.replaceChildren(h("b", {}, String(p.rating_after)), ` (${signed(delta)})`, h("br"),
        `${{ win: "Win", loss: "Loss", tie: "Tie" }[p.outcome]} vs ${p.opponent_name}`, h("br"), dateFmt.format(new Date(p.t)));
      tip.hidden = false;
      const scale = rect.width / W;
      const left = Math.min(Math.max(0, cx * scale - tip.offsetWidth / 2), rect.width - tip.offsetWidth);
      const above = cy * scale - tip.offsetHeight - 12;
      tip.style.transform = `translate(${left}px, ${above < 0 ? cy * scale + 14 : above}px)`;
    }
    function hide() {
      tip.hidden = true;
      cross.setAttribute("visibility", "hidden");
      focus.setAttribute("visibility", "hidden");
    }
    svg.addEventListener("pointermove", show);
    svg.addEventListener("pointerdown", show);
    svg.addEventListener("pointerleave", hide);
  }

  let resizeTimer = 0;
  let lastWidth = window.innerWidth;
  window.addEventListener("resize", () => {
    if (window.innerWidth === lastWidth) return; // ignore mobile URL-bar resizes
    lastWidth = window.innerWidth;
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => { if (els.chart && !els.chart.hidden) drawChart(); }, 150);
  });

  // ------------------------------------------------------------------- import
  // Best-effort backfill: page through Showdown's replay search for this user
  // and feed each ID through the normal ingest path, slowly.
  async function ingest(id) {
    const res = await fetch(CONFIG.INGEST_URL, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id }) });
    let body = {};
    try { body = await res.json(); } catch { /* ignore */ }
    return { http: res.status, ...body };
  }

  async function runImport(button, status) {
    button.disabled = true;
    let added = 0, found = 0, failed = 0, before = null, more = true, stopped = "";
    const say = (text) => { status.textContent = text; };
    try {
      for (let page = 0; page < CONFIG.IMPORT_MAX_PAGES && more && !stopped; page++) {
        say(`Searching Showdown for public replays… (page ${page + 1})`);
        const res = await fetch(`${SEARCH_URL}?user=${encodeURIComponent(state.user)}` + (before ? `&before=${before}` : ""));
        if (!res.ok) throw new Error("Showdown's replay search is unavailable right now.");
        const list = await res.json();
        more = list.length > 50; // a 51st result means another page exists
        const ids = list.slice(0, 50).filter((r) => /^[a-z0-9]+-[0-9]+$/.test(r.id)).map((r) => r.id);
        if (!list.length) break;
        before = list[Math.min(list.length, 50) - 1].uploadtime;
        found += ids.length;
        if (!ids.length) continue;

        const have = new Set((await rest("games", { select: "id", id: `in.(${ids.join(",")})` })).map((g) => g.id));
        for (const id of ids.filter((i) => !have.has(i))) {
          say(`Importing… ${added} added so far (${found} replays found)`);
          let r = await ingest(id);
          if (r.http === 429) { // be patient once, then stop
            say("Rate limited – waiting a minute…");
            await sleep(((r.retry_after || 60) + 1) * 1000);
            r = await ingest(id);
            if (r.http === 429) { stopped = "The import was rate limited; try again later."; break; }
          }
          if (r.http === 200) added++; else failed++;
          await sleep(CONFIG.IMPORT_DELAY_MS);
        }
        await sleep(CONFIG.IMPORT_DELAY_MS);
      }
      const capped = more && !stopped ? ` Stopped at the ${CONFIG.IMPORT_MAX_PAGES * 50}-replay limit per import.` : "";
      say(`Import finished: ${added} added, ${found - added - failed} already saved` + (failed ? `, ${failed} couldn't be imported` : "") +
        `. ${stopped}${capped} Only public replays that still exist on Showdown can be imported.`);
      if (added) { await sleep(1500); load(); return; }
    } catch (err) {
      say(`Import stopped: ${err.message || err}`);
    }
    button.disabled = false;
  }

  load();
})();

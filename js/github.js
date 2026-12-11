/* Live GitHub knowledge for the ChatGPT app (and the Finder "Projects" folder).
   Loads repos + READMEs from /api/github (Vercel function, CDN-cached), falls back to
   GitHub directly from the browser, and caches the result for an hour in localStorage.
   Answers are built only from what's on GitHub: nothing is made up. */
(() => {
  "use strict";
  const USER = (window.SITE?.socials?.github?.handle) || "ayushiii2707";
  const CACHE_KEY = "ar:gh:v1", CACHE_MS = 60 * 60 * 1000;
  const EXTRA = window.GITHUB_EXTRA || { aliases: {}, hide: [] };

  /* ---------- loading ---------- */
  const readCache = () => { try { const c = JSON.parse(localStorage.getItem(CACHE_KEY)); return c && Date.now() - c.t < CACHE_MS ? c.d : null; } catch { return null; } };
  const writeCache = (d) => { try { localStorage.setItem(CACHE_KEY, JSON.stringify({ t: Date.now(), d })); } catch {} };
  const getJSON = async (url, ms = 8000) => {
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), ms);
    try { const r = await fetch(url, { signal: ctl.signal }); if (!r.ok) throw new Error(r.status); return await r.json(); } finally { clearTimeout(t); }
  };
  const getText = async (url) => { const r = await fetch(url); return r.ok ? r.text() : ""; };

  async function fromProxy() {
    const d = await getJSON("/api/github");
    if (!d || !Array.isArray(d.repos)) throw new Error("bad proxy payload");
    return d;
  }
  async function fromGitHub() {
    // 1 API call for the list; READMEs come from raw.githubusercontent.com, which isn't rate limited
    const list = await getJSON(`https://api.github.com/users/${USER}/repos?per_page=100&sort=pushed`);
    const own = list.filter((r) => !r.fork && !r.archived && r.name.toLowerCase() !== USER.toLowerCase());
    const repos = await Promise.all(own.map(async (r) => {
      const base = `https://raw.githubusercontent.com/${USER}/${r.name}/${r.default_branch}/`;
      let readme = await getText(base + "README.md").catch(() => "");
      if (!readme) readme = await getText(base + "readme.md").catch(() => "");
      return { name: r.name, url: r.html_url, homepage: r.homepage || "", description: r.description || "", language: r.language || "", languages: r.language ? [r.language] : [], topics: r.topics || [], stars: r.stargazers_count, forks: r.forks_count, createdAt: r.created_at, pushedAt: r.pushed_at, readme: readme.slice(0, 60000) };
    }));
    return { user: { login: USER, url: `https://github.com/${USER}` }, fetchedAt: new Date().toISOString(), source: "github", repos };
  }

  let loading = null;
  const GH = { data: null, repos: [], listeners: [] };
  GH.load = () => loading ||= (async () => {
    let d = readCache();
    if (!d) {
      try { d = await fromProxy(); } catch { try { d = await fromGitHub(); } catch { d = null; } }
      if (d) writeCache(d);
    }
    if (d) {
      GH.data = d;
      GH.repos = d.repos.filter((r) => !(EXTRA.hide || []).includes(r.name)).map(prep).sort((a, b) => b.pushedAt.localeCompare(a.pushedAt));
      GH.listeners.forEach((f) => { try { f(GH); } catch {} });
    }
    return GH.repos.length ? GH : null;
  })();
  GH.onLoad = (f) => { GH.listeners.push(f); if (GH.repos.length) f(GH); };

  /* ---------- README parsing ---------- */
  const cleanInline = (s) => s
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")              // images / badges
    .replace(/\[!\[[^\]]*\]\([^)]*\)\]\([^)]*\)/g, "")
    .replace(/\[([^\]]*)\]\(([^)]*)\)/g, (_, t, u) => /^https?:/.test(u) && !t.trim() ? u : t) // links → text
    .replace(/`([^`]*)`/g, "$1").replace(/\*\*|__/g, "").replace(/(^|[\s(])[*_]([^*_\n]+)[*_](?=[\s.,;:!?)]|$)/g, "$1$2")
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{1F000}-\u{1F2FF}]/gu, "")
    .replace(/\s+/g, " ").trim();
  const cleanHeading = (s) => cleanInline(s).replace(/^[^\w"(]+/, "").replace(/^\d+(\.\d+)*[.)]?\s+/, "").replace(/\s*\{#[^}]*\}$/, "").trim();

  function parseReadme(md) {
    md = (md || "").replace(/\r/g, "").replace(/<!--[\s\S]*?-->/g, "")
      .replace(/<br\s*\/?>/gi, "\n").replace(/<\/(p|div|h\d|li)>/gi, "\n").replace(/<(https?:\/\/[^>\s]+)>/g, "$1").replace(/<\/?[a-zA-Z][^<>\n]*>/g, " ");
    const sections = []; let cur = { heading: "", level: 0, blocks: [] }, para = [];
    const flush = () => { if (para.length) { const t = cleanInline(para.join(" ")); if (t) cur.blocks.push(t); para = []; } };
    let table = null, fence = null;
    for (const raw of md.split("\n")) {
      const line = raw.trim();
      const fm = /^(?:>\s*)?(`{3,}|~{3,})/.exec(line);   // code fences only count at the start of a line
      if (fm) { if (!fence) { flush(); fence = fm[1][0]; } else if (fm[1][0] === fence) fence = null; continue; }
      if (fence) continue;
      const hm = /^(#{1,6})\s+(.*?)\s*#*$/.exec(line);
      if (hm) { flush(); table = null; sections.push(cur); cur = { heading: cleanHeading(hm[2]), level: hm[1].length, blocks: [] }; continue; }
      if (/^\|.*\|$/.test(line)) {                       // tables → "a: b" rows
        flush();
        const cells = line.slice(1, -1).split("|").map((c) => cleanInline(c));
        if (cells.every((c) => /^:?-{2,}:?$/.test(c) || !c)) continue;
        if (!table) { table = cells; continue; }
        if (!cells.some(Boolean)) continue;
        cur.tab = (cur.tab || 0) + 1;
        cur.blocks.push(cells.length === table.length && cells.length > 1
          ? `${cells[0]}: ${table.slice(1).map((h, i) => { const c = (cells[i + 1] || "").replace(/\.$/, ""); return !c || /^why\b/i.test(h) ? "" : i === 0 || !h || /^(description|details?|notes?|summary|what it does|value)$/i.test(h) ? c : `${h} ${c}`; }).filter(Boolean).join(", ")}.`
          : cells.filter(Boolean).join(" — ") + ".");
        continue;
      }
      table = null;
      if (!line || /^([-*_]\s*){3,}$/.test(line) || /^>\s*$/.test(line)) { flush(); continue; }
      const li = /^(?:[-*+]|\d+[.)])\s+(.*)$/.exec(line);
      if (li) {
        flush();
        if (/^\[[^\]]+\]\(#[^)]*\)$/.test(li[1].trim())) continue;   // table-of-contents entries
        const t = cleanInline(li[1]); if (t && t.length > 2) cur.blocks.push(/[.!?:]$/.test(t) ? t : t + ".");
        continue;
      }
      para.push(line.replace(/^>\s?/, ""));
    }
    flush(); sections.push(cur);
    const out = sections.filter((s) => s.blocks.length || s.heading).map((s) => ({ ...s, text: s.blocks.join(" "), tabular: (s.tab || 0) * 2 > s.blocks.length }));
    const h1 = out.find((s) => s.level === 1);
    return { title: h1?.heading || "", sections: out.filter((s) => s.text && !/^(table of )?contents$/i.test(s.heading)) };
  }

  // split on sentence ends only (not "three.js" or "app.py")
  const sentences = (t) => t.split(/(?<=[.!?]["”’)]?)\s+(?=["“(]?[A-Z0-9])/).map((s) => s.trim()).filter(Boolean);
  const clip = (t, max = 420) => {
    let out = "";
    for (const s of sentences(t)) { if (out && (out + " " + s).length > max) break; out = out ? out + " " + s : s; }
    if (out.length > max + 80) out = out.slice(0, max).replace(/\s+\S*$/, "") + "…";
    return out;
  };

  /* ---------- per-repo prep ---------- */
  const GENERIC = new Set("ai llm llms code project system app application platform the through across and for with of to v1 v2 v3 mini cc hub tool tools based data model web site".split(" "));
  const splitName = (n) => n.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const isProse = (b) => b.length >= 60 && /[a-z]{3,}\s+[a-z]{2,}\s+[a-z]{2,}/i.test(b) && !/^(https?:|\[)/.test(b);

  function prep(r) {
    const { title: h1, sections } = parseReadme(r.readme);
    let title = h1.split(/\s*[:—–(]\s*|\s+-\s+/)[0].trim();
    if (!title || title.length > 40) title = r.name.replace(/[-_]+/g, " ");
    title = title.replace(/\s+v\d+(\.\d+)*$/i, "");
    // summary: first real prose in the README (or its overview section), else the GitHub description
    const prose = sections.flatMap((s) => s.blocks.filter(isProse).map((b) => ({ s, b })));
    const overview = sections.find((s) => /^(project )?(overview|tl;?dr|summary|about|introduction)|what (is|even is) this/i.test(s.heading) && s.blocks.some(isProse));
    let summary = prose[0]?.b || "";
    if (summary.length < 150 && overview) summary = overview.blocks.find(isProse);
    if (!summary) summary = r.description;
    summary = (summary || "").replace(/^(question|one sentence|tl;?dr|in short|summary)\s*[.:]\s*/i, "");
    summary = summary.charAt(0).toUpperCase() + summary.slice(1);
    const nameToks = splitName(r.name), titleToks = splitName(title);
    const strong = new Set([r.name.toLowerCase().split(/[-_]/)[0], title.toLowerCase().replace(/[^a-z0-9]/g, ""), title.toLowerCase().split(/\s+/)[0].replace(/[^a-z0-9]/g, ""), ...(EXTRA.aliases[r.name] || []).map((a) => a.toLowerCase())].filter((t) => t && t.length > 2 && !GENERIC.has(t)));
    const words = [...new Set([...nameToks, ...titleToks])].filter((t) => t.length > 2 && !GENERIC.has(t));
    const bigrams = []; for (const toks of [nameToks, titleToks]) for (let i = 0; i < toks.length - 1; i++) if (!GENERIC.has(toks[i]) || !GENERIC.has(toks[i + 1])) bigrams.push(toks[i] + " " + toks[i + 1]);
    return { ...r, title, summary: clip(summary || "", 380), sections, strong, words, bigrams, own: new Set([...words, r.name.toLowerCase().split(/[-_]/)[0]]) };
  }

  /* ---------- answering ---------- */
  const month = (iso) => new Date(iso).toLocaleDateString("en-US", { month: "long", year: "numeric" });
  const ago = (iso) => { const d = Math.round((Date.now() - new Date(iso)) / 864e5); return d <= 0 ? "today" : d === 1 ? "yesterday" : d < 30 ? `${d} days ago` : d < 60 ? "about a month ago" : `in ${month(iso)}`; };
  const langs = (r) => (r.languages?.length ? r.languages : r.language ? [r.language] : []).slice(0, 4);
  const listJoin = (a) => a.length < 2 ? a.join("") : a.slice(0, -1).join(", ") + " and " + a[a.length - 1];
  const links = (r) => `Code: ${r.url}` + (r.homepage && !/github\.com/.test(r.homepage) ? ` · live: ${r.homepage}` : "");
  const firstSentence = (t, max = 160) => { const s = sentences(t)[0] || t; return s.length > max ? s.slice(0, max).replace(/\s+\S*$/, "") + "…" : s; };

  const INTENTS = [
    { id: "links", re: /\b(link|url|demo|live|deployed|hosted|source|repo|github link|where can i (see|find|try))\b/, heads: /demo|deploy|live/i },
    { id: "stack", re: /\b(stack|tech|technolog|language|framework|librar|built with|made with|written in|tools?|uses?|using|dependenc)/, heads: /tech|stack|built with|dependenc|requirement|architecture|metrics/i },
    { id: "when", re: /\b(when|updated|last commit|recent|started|created|how old)\b/ },
    { id: "run", re: /\b(run|install|setup|set up|get started|getting started|start it|use it|how (do|can) i (use|start|try)|deploy it|quick ?start)\b/, heads: /quick ?start|getting started|install|setup|usage|how to run|running/i },
    { id: "results", re: /\b(result|accuracy|score|metric|performance|find|found|finding|outcome|conclu|numbers|benchmark|evaluation|did it work|learn|discover|show)/, heads: /result|finding|evaluation|metric|benchmark|pilot|conclusion|numbers/i },
    { id: "features", re: /\b(feature|what can it do|what does it do|capabilit|highlight|functionalit)/, heads: /feature|highlight|capabilit|what it can|what it does/i },
    { id: "how", re: /\bhow (does|do|did|is) .*\b(work|built|made|function)|\bhow it works|architecture|pipeline|under the hood|design|workflow|approach|method/, heads: /architecture|pipeline|how it works|design|workflow|method|approach|experimental/i },
    { id: "why", re: /\b(why|problem|motivation|purpose|goal|objective)\b/, heads: /problem|motivation|why|objective|goal|question/i },
    { id: "team", re: /\b(team|teammates|who (built|made|worked)|collaborat|contributors?)\b/, heads: /team|contributors|authors|credits/i },
    { id: "status", re: /\b(status|done|finished|complete|still|roadmap|next|todo|future)\b/, heads: /status|roadmap|milestone|future|next|todo|limitations/i },
  ];
  // drop dangling "…as follows:" lines whose content was a code block
  const sectionExcerpt = (s, max = 430) => clip(sentences(s.text).filter((x) => !x.endsWith(":")).join(" "), max);

  function bestSection(r, T, prefer) {
    let best = null, top = 0;
    for (const s of r.sections) {
      const ht = new Set(T.filter((t) => s.heading.toLowerCase().includes(t)));
      const body = s.text.toLowerCase();
      let sc = ht.size * 3 + T.filter((t) => t.length > 2 && new RegExp(`\\b${t.replace(/[^a-z0-9]/g, "")}`).test(body)).length;
      if (prefer && prefer.test(s.heading)) sc += 4 + (/\b(results|findings|team|architecture|tech stack|quick ?start|getting started)\b/i.test(s.heading) ? 3 : 0) - (s.text.length < 80 ? 5 : 0);
      if (prefer && /result/i.test(String(prefer))) sc += Math.min(2, (s.text.match(/\d+(\.\d+)?%/g) || []).length) - (s.tabular ? 2 : 0);
      if (s.level === 1 && !prefer) sc -= 1;
      if (sc > top) { top = sc; best = s; }
    }
    return top > 0 ? { s: best, score: top } : null;
  }

  function overview(r) {
    const L = langs(r);
    const lead = r.summary.slice(0, 40);
    const more = r.sections.find((s) => !s.tabular && /feature|highlight|what it can|key|capabilit|tl;?dr|overview/i.test(s.heading) && !s.text.includes(lead)) || r.sections.find((s) => !s.tabular && s.level > 1 && !s.text.includes(lead) && s.text.length > 120);
    return {
      a: `${r.title} — ${r.summary}${L.length ? ` It's mostly ${listJoin(L)}.` : ""} Last updated ${ago(r.pushedAt)}. ${links(r)}`,
      more: more ? `From the "${more.heading || "readme"}" part of the README: ${sectionExcerpt(more)} Ask me about its tech stack, results or how to run it.` : `That's most of what's in the README — the full thing is at ${r.url}`,
    };
  }

  function repoAnswer(r, q, T) {
    const ql = q.toLowerCase();
    const QT = T.filter((t) => !r.own.has(t));
    const intent = INTENTS.find((i) => i.re.test(ql));
    if (intent?.id === "links") return { a: `${r.title}: ${links(r)}` };
    if (intent?.id === "when") return { a: `I started ${r.title} in ${month(r.createdAt)} and last pushed to it ${ago(r.pushedAt)}. ${links(r)}` };
    if (intent?.id === "stack") {
      const sec = r.sections.find((s) => /tech|stack|built with/i.test(s.heading)) || r.sections.find((s) => /dependenc|requirement|metrics/i.test(s.heading));
      const L = langs(r);
      return { a: `${r.title} is built with ${L.length ? listJoin(L) : "a mix of things"}${r.topics.length ? ` (tags: ${r.topics.slice(0, 8).join(", ")})` : ""}.${sec ? ` From the README: ${sectionExcerpt(sec, 380)}` : ""} ${links(r)}` };
    }
    if (intent && intent.heads) {
      const hit = bestSection(r, QT, intent.heads);
      if (hit && intent.heads.test(hit.s.heading) && sectionExcerpt(hit.s).length >= 80) return { a: `From the "${hit.s.heading}" part of the ${r.title} README: ${sectionExcerpt(hit.s)} ${links(r)}`, more: nextSection(r, hit.s) };
    }
    const generic = QT.filter((t) => !["tell", "about", "what", "explain", "describe", "project", "repo", "is", "it"].includes(t));
    if (generic.length) {
      const hit = bestSection(r, generic);
      if (hit && hit.score >= 2 && sectionExcerpt(hit.s).length >= 60) return { a: `From the "${hit.s.heading || r.title}" part of the ${r.title} README: ${sectionExcerpt(hit.s)} ${links(r)}`, more: nextSection(r, hit.s) };
    }
    return overview(r);
  }
  const nextSection = (r, s) => { const i = r.sections.indexOf(s), n = r.sections.slice(i + 1).find((x) => !x.tabular && x.text.length > 80); return n ? `Next up in the README, "${n.heading}": ${sectionExcerpt(n)}` : `The full README is at ${r.url}`; };

  // which repo is the question about? (by name, title, aliases)
  GH.matchRepo = (q, T) => {
    if (!GH.repos.length) return null;
    const joined = " " + T.join(" ") + " ", raw = " " + q.toLowerCase().replace(/[^a-z0-9]+/g, " ") + " ";
    let best = null, top = 0;
    for (const r of GH.repos) {
      let sc = 0;
      for (const s of r.strong) if (T.includes(s) || raw.includes(" " + s + " ")) sc += 3;
      for (const b of r.bigrams) if (joined.includes(" " + b + " ") || raw.includes(" " + b + " ")) sc += 2;
      if (raw.includes(" " + r.name.toLowerCase().replace(/[^a-z0-9]+/g, " ") + " ")) sc += 4;
      if (sc > top) { top = sc; best = r; }
    }
    return top >= 2 ? best : null;
  };
  GH.repoAnswer = repoAnswer;

  // answers for whole-profile questions
  GH.topic = (kind, base) => {
    const R = GH.repos;
    if (!R.length) return null;
    if (kind === "projects") {
      const lines = R.map((r) => `${r.title} — ${firstSentence(r.summary || r.description, 150)}`);
      return {
        a: `Straight from my GitHub (${GH.data.user?.url || "https://github.com/" + USER}), newest first: ${lines.join(" · ")} Ask me about any of them!`,
        more: R.map((r) => `${r.title}: ${links(r)}`).join(" · "),
      };
    }
    if (kind === "latest") {
      const r = R[0], o = overview(r);
      return { a: `The one I've touched most recently is ${r.title} (last push ${ago(r.pushedAt)}). ${r.summary} ${links(r)}`, more: o.more };
    }
    if (kind === "count") return { a: `There are ${R.length} projects of mine on GitHub right now: ${listJoin(R.map((r) => r.title))}. All at ${GH.data.user?.url || "https://github.com/" + USER}` };
    if (kind === "languages") {
      const n = {}; R.forEach((r) => langs(r).forEach((l) => (n[l] = (n[l] || 0) + 1)));
      const top = Object.entries(n).sort((a, b) => b[1] - a[1]).map(([l, c]) => `${l} (${c} repo${c > 1 ? "s" : ""})`);
      return { a: `${base ? base + " " : ""}On my GitHub right now: ${listJoin(top.slice(0, 8))}.` };
    }
    return null;
  };

  // last resort: search every README for the question's words
  GH.search = (T, q = "") => {
    const terms = T.filter((t) => t.length > 2 && !GENERIC.has(t));
    if (!terms.length || !GH.repos.length) return null;
    const re = (t) => new RegExp(`\\b${t.replace(/[^a-z0-9+]/g, "")}`, "i");
    // tech-ish one-word questions ("do you know docker?") → which repos use it
    if (terms.length <= 2 && /\b(know|used?|using|work(ed)? with|experience|familiar|tried|built .* with|skills? in|any)\b/i.test(q)) {
      const t = terms[terms.length - 1];
      const users = GH.repos.filter((r) => langs(r).some((l) => l.toLowerCase() === t) || r.topics.includes(t) || re(t).test(r.readme));
      if (users.length && users.length < GH.repos.length + 1 && terms.every((x) => GH.repos.some((r) => re(x).test(r.readme)))) {
        const ex = users.slice(0, 4).map((r) => { const s = r.sections.find((s) => re(t).test(s.text)); const line = s ? sentences(s.text).find((x) => re(t).test(x)) : ""; return `${r.title}${line ? ` ("${line.length > 150 ? line.slice(0, 150).replace(/\s+\S*$/, "") + "…" : line}")` : ""}`; });
        return { a: `"${t}" shows up in ${users.length === 1 ? "my" : users.length + " of my"} GitHub project${users.length === 1 ? "" : "s"}: ${ex.join(" · ")}. ${users.length === 1 ? links(users[0]) : "All at https://github.com/" + USER}` };
      }
    }
    if (terms.length < 2) return null;
    let best = null, top = 0;
    for (const r of GH.repos) for (const s of r.sections) {
      const hits = terms.filter((t) => re(t).test(s.text) || s.heading.toLowerCase().includes(t));
      const sc = hits.length + terms.filter((t) => s.heading.toLowerCase().includes(t)).length;
      if (hits.length >= Math.min(2, terms.length) && sc > top) { top = sc; best = { r, s }; }
    }
    if (!best || top < Math.max(2, Math.ceil(terms.length * 0.6))) return null;
    return { a: `That comes up in my ${best.r.title} repo — "${best.s.heading}": ${sectionExcerpt(best.s, 380)} ${links(best.r)}`, more: nextSection(best.r, best.s) };
  };

  window.GH = GH;
  // warm up in the background so the first answer is instant
  (window.requestIdleCallback || ((f) => setTimeout(f, 1500)))(() => GH.load());
})();

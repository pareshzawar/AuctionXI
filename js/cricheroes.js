// Player stats from CricHeroes, fetched in the organiser's own browser, slowly.
//
// A page on GitHub Pages cannot read cricheroes.com (the browser blocks it), and a server that
// fetches many profiles quickly gets blocked. So the work happens in a CricHeroes tab that the
// organiser opens from here, with their own normal session: a small helper (a bookmark, or code
// pasted in the browser console) runs on cricheroes.com, opens one profile at a time with a pause
// of several seconds between them, backs off if CricHeroes pushes back, reads the numbers, and
// sends them back to this page with postMessage. Nothing is saved until the organiser has checked
// the numbers. Once a player's profile link is saved, later visits only refresh the stats.

import { $, $$, esc, toast } from './ui.js';

const CH_ORIGIN = /^https:\/\/(www\.)?cricheroes\.(com|in)$/;
const WINDOW = 'auctionxi-cricheroes';
export const isProfileUrl = (u) => /^https:\/\/(www\.)?cricheroes\.(com|in)\/player-profile\/\d+/i.test(String(u || '').trim());
const STAT_KEYS = ['matches', 'runs', 'wickets', 'strikeRate', 'highest', 'economy'];
const STAT_LABELS = { matches: 'Mat', runs: 'Runs', wickets: 'Wkts', strikeRate: 'SR', highest: 'HS', economy: 'Eco' };

/* ---------------- the helper, run on cricheroes.com ---------------- */
// Self-contained: it is turned into a bookmark and into code to paste in the console, so it uses
// nothing from this file, only block comments, and a semicolon after every statement.
function HELPER() {
  if (window.__axHelper) { window.__axHelper.again(); return; }
  var opener = window.opener;
  var box = document.createElement('div');
  box.style.cssText = 'position:fixed;z-index:2147483647;right:16px;bottom:16px;width:360px;max-height:60vh;overflow:auto;padding:14px 16px;border-radius:10px;background:#101820;color:#f4f1ea;font:14px/1.45 system-ui,sans-serif;box-shadow:0 8px 30px rgba(0,0,0,.45);border:2px solid #f2b84b';
  box.innerHTML = '<b style="color:#f2b84b">AuctionXI stats helper</b><div data-s style="margin:8px 0;white-space:pre-wrap"></div><button data-stop>Stop</button> <button data-copy>Copy this page\'s stats</button> <button data-close>Close</button>';
  document.body.appendChild(box);
  var say = function (t) { box.querySelector('[data-s]').textContent = t; };
  var stopped = false;
  var send = function (msg) { msg.ax = 'auctionxi-ch'; try { if (opener && !opener.closed) opener.postMessage(msg, '*'); } catch (e) { /* the AuctionXI tab was closed */ } };
  var sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };

  var KEYS = {
    matches: ['matches', 'match', 'totalmatch', 'totalmatches', 'matchesplayed', 'mat', 'mts'],
    runs: ['runs', 'totalruns', 'run', 'totalrun'],
    wickets: ['wickets', 'wicket', 'totalwickets', 'totalwicket', 'wkts', 'wkt'],
    strikeRate: ['strikerate', 'sr', 'battingstrikerate'],
    highest: ['highestrun', 'highestruns', 'highestscore', 'highest', 'hs', 'best'],
    economy: ['economy', 'eco', 'economyrate', 'econ'],
  };
  var norm = function (k) { return String(k).toLowerCase().replace(/[^a-z]/g, ''); };
  var keyOf = function (k) { var n = norm(k); var out = null; Object.keys(KEYS).forEach(function (x) { if (!out && KEYS[x].indexOf(n) >= 0) out = x; }); return out; };
  var isNum = function (v) { return typeof v === 'number' || (typeof v === 'string' && /^\s*\d[\d,]*(\.\d+)?\*?\s*$/.test(v)); };

  /* Numbers from the page's data (Next.js __NEXT_DATA__ and similar), batting and bowling apart. */
  var fromJSON = function (root) {
    var f = { bat: {}, bowl: {}, any: {} };
    var seen = [];
    var put = function (sec, k, v) { var key = keyOf(k); if (key && isNum(v) && f[sec][key] == null) f[sec][key] = String(v).trim(); };
    var walk = function (o, sec, depth) {
      if (!o || typeof o !== 'object' || depth > 16 || seen.indexOf(o) >= 0) return;
      seen.push(o);
      if (Array.isArray(o)) { o.forEach(function (x) { walk(x, sec, depth + 1); }); return; }
      var label = o.title != null ? o.title : o.label != null ? o.label : o.name != null ? o.name : o.stat_name != null ? o.stat_name : o.key;
      var val = o.value != null ? o.value : o.val != null ? o.val : o.count != null ? o.count : o.stat_value;
      var here = sec;
      if (typeof label === 'string' && val == null) here = /bowl/i.test(label) ? 'bowl' : /bat/i.test(label) ? 'bat' : sec;
      if (typeof o.type === 'string') here = /bowl/i.test(o.type) ? 'bowl' : /bat/i.test(o.type) ? 'bat' : here;
      if (typeof label === 'string' && val != null) put(here, label, val);
      Object.keys(o).forEach(function (k) {
        var v = o[k];
        var s2 = /bowl/i.test(k) ? 'bowl' : /bat/i.test(k) ? 'bat' : here;
        if (v && typeof v === 'object') walk(v, s2, depth + 1);
        else put(here, k, v);
      });
    };
    walk(root, 'any', 0);
    return f;
  };
  /* Numbers shown on the page: a label (Matches, Runs…) next to a number. The first one wins:
     batting comes first on CricHeroes, so runs and strike rate are not the bowling ones. */
  var fromDOM = function (doc) {
    var f = {};
    var LABELS = [['matches', /^(matches|mat|matches played|match)$/i], ['runs', /^(runs|total runs)$/i], ['wickets', /^(wickets|wkts|total wickets)$/i],
      ['strikeRate', /^(strike rate|sr|s\/r|strike-rate)$/i], ['highest', /^(highest( runs| score)?|hs|best score|best)$/i], ['economy', /^(economy|eco|econ|economy rate)$/i]];
    var val = function (x) { return x && x.children.length < 3 && isNum((x.textContent || '').trim()) ? x.textContent.trim() : null; };
    var near = function (el) {
      var p = el.parentElement;
      var cands = [el.nextElementSibling, el.previousElementSibling];
      if (p) { cands.push(p.nextElementSibling, p.previousElementSibling); Array.prototype.forEach.call(p.children, function (c) { if (c !== el) cands.push(c); }); }
      for (var i = 0; i < cands.length; i++) { var v = val(cands[i]); if (v != null) return v; }
      return null;
    };
    var all = doc.body ? doc.body.querySelectorAll('*') : [];
    for (var i = 0; i < all.length; i++) {
      var el = all[i];
      if (el.children.length || /^(SCRIPT|STYLE|NOSCRIPT)$/.test(el.tagName)) continue;
      var t = (el.textContent || '').trim();
      if (!t || t.length > 24) continue;
      for (var j = 0; j < LABELS.length; j++) {
        if (f[LABELS[j][0]] == null && LABELS[j][1].test(t)) { var v = near(el); if (v != null) f[LABELS[j][0]] = v; }
      }
    }
    return f;
  };
  var nameOf = function (doc) {
    var m = doc.querySelector('meta[property="og:title"]');
    var t = (m && m.getAttribute('content')) || doc.title || '';
    var h = doc.querySelector('h1');
    t = t.replace(/\s*[|\-–]\s*CricHeroes.*$/i, '').replace(/\s*(cricket )?(player )?profile.*$/i, '').replace(/'s\s*$/i, '').trim();
    return t || (h ? h.textContent.trim() : '');
  };
  var parse = function (doc, win) {
    var data = [];
    try { if (win && win.__NEXT_DATA__) data.push(win.__NEXT_DATA__); } catch (e) { /* none */ }
    Array.prototype.forEach.call(doc.querySelectorAll('script#__NEXT_DATA__, script[type="application/json"], script[type="application/ld+json"]'), function (s) {
      try { data.push(JSON.parse(s.textContent)); } catch (e) { /* not JSON */ }
    });
    var j = { bat: {}, bowl: {}, any: {} };
    data.forEach(function (d) { var x = fromJSON(d); ['bat', 'bowl', 'any'].forEach(function (s) { Object.keys(x[s]).forEach(function (k) { if (j[s][k] == null) j[s][k] = x[s][k]; }); }); });
    var d = fromDOM(doc);
    var pick = function () { for (var i = 0; i < arguments.length; i++) if (arguments[i] != null) return arguments[i]; return null; };
    var stats = {
      matches: pick(j.bat.matches, j.any.matches, j.bowl.matches, d.matches),
      runs: pick(j.bat.runs, j.any.runs, d.runs),
      strikeRate: pick(j.bat.strikeRate, j.any.strikeRate, d.strikeRate),
      highest: pick(j.bat.highest, j.any.highest, d.highest),
      wickets: pick(j.bowl.wickets, j.any.wickets, d.wickets),
      economy: pick(j.bowl.economy, j.any.economy, d.economy),
    };
    var any = Object.keys(stats).some(function (k) { return stats[k] != null; });
    return { name: nameOf(doc), stats: stats, found: any };
  };
  var candidates = function (url) {
    var base = url.split('?')[0].replace(/\/(stats|matches|teams|awards|photos|profile|badges)?\/?$/i, '');
    return [url, base + '/stats'].filter(function (u, i, a) { return a.indexOf(u) === i; });
  };
  /* The profile as served; if it has no numbers (drawn by the page's own scripts), open it in a
     hidden frame on this site, let it draw, and read that. */
  var read = async function (url) {
    var list = candidates(url);
    for (var i = 0; i < list.length; i++) {
      var res = await fetch(list[i], { credentials: 'include' });
      if (res.status === 429 || res.status === 403) { var e = new Error('CricHeroes asked us to slow down (' + res.status + ')'); e.slow = true; throw e; }
      if (!res.ok) continue;
      var doc = new DOMParser().parseFromString(await res.text(), 'text/html');
      var r = parse(doc, null);
      if (r.found) { r.url = list[i]; return r; }
      if (i < list.length - 1) await sleep(2500);
    }
    var frame = document.createElement('iframe');
    frame.style.cssText = 'position:fixed;left:-3000px;top:0;width:1280px;height:900px;opacity:0;pointer-events:none';
    frame.src = list[list.length - 1];
    document.body.appendChild(frame);
    try {
      for (var t = 0; t < 20; t++) {
        await sleep(1000);
        try {
          var fd = frame.contentDocument;
          if (fd && fd.body) { var fr = parse(fd, frame.contentWindow); if (fr.found) { fr.url = url; return fr; } }
        } catch (e) { break; }
      }
    } finally { frame.remove(); }
    return { name: '', stats: {}, found: false, url: url };
  };

  var thisPage = function () { var r = parse(document, window); r.url = location.href.split('?')[0]; r.profile = /\/player-profile\/\d+/i.test(location.pathname); return r; };
  var running = false;
  var run = async function (jobs, gap) {
    running = true; stopped = false;
    for (var i = 0; i < jobs.length && !stopped; i++) {
      var job = jobs[i];
      say('Reading ' + (i + 1) + ' of ' + jobs.length + ': ' + job.name + '…');
      var tries = 0;
      for (;;) {
        try {
          var r = await read(job.url);
          send({ type: 'result', id: job.id, url: r.url || job.url, name: r.name, stats: r.stats, found: r.found });
          break;
        } catch (e) {
          if (e.slow && tries === 0) { tries++; say('CricHeroes asked us to slow down. Waiting 2 minutes, then trying ' + job.name + ' again…'); await sleep(120000); if (stopped) break; continue; }
          send({ type: 'result', id: job.id, url: job.url, error: String(e.message || e) });
          if (e.slow) { stopped = true; send({ type: 'done', stopped: true, reason: 'CricHeroes is limiting requests. Try the rest later (an hour or so), or with a longer pause.' }); say('Stopped: CricHeroes is limiting requests. Try again later.'); running = false; return; }
          break;
        }
      }
      if (i < jobs.length - 1 && !stopped) {
        var wait = Math.round(gap * 1000 * (0.8 + Math.random() * 0.6));
        say('Done ' + (i + 1) + ' of ' + jobs.length + '. Pausing ' + Math.round(wait / 1000) + ' s so CricHeroes is not rushed…');
        await sleep(wait);
      }
    }
    send({ type: 'done', stopped: stopped });
    say(stopped ? 'Stopped. The stats read so far are in AuctionXI.' : 'Finished. Check the numbers in AuctionXI and save them there.');
    running = false;
  };

  window.addEventListener('message', function (e) {
    if (!opener || e.source !== opener || !e.data || e.data.ax !== 'auctionxi') return;
    if (e.data.type === 'jobs' && !running) run(e.data.jobs || [], Math.max(4, Number(e.data.gap) || 8));
    if (e.data.type === 'stop') { stopped = true; say('Stopping after this player…'); }
  });
  box.querySelector('[data-stop]').onclick = function () { stopped = true; send({ type: 'stopped' }); say('Stopping after this player…'); };
  box.querySelector('[data-close]').onclick = function () { stopped = true; box.remove(); window.__axHelper = null; };
  box.querySelector('[data-copy]').onclick = function () {
    var r = thisPage();
    var text = 'AUCTIONXI-STATS ' + JSON.stringify({ url: r.url, name: r.name, stats: r.stats });
    navigator.clipboard.writeText(text).then(function () { say('Copied. In AuctionXI, paste it into "Paste from the helper".'); }, function () { window.prompt('Copy this and paste it in AuctionXI:', text); });
  };
  var hello = function () {
    var r = thisPage();
    if (!opener || opener.closed) {
      say('This tab was not opened from AuctionXI, so the helper cannot send stats back.\n\nIn AuctionXI: Players → Stats from CricHeroes → Open CricHeroes, then click the helper there. Or use "Copy this page\'s stats" on a player\'s profile.');
      return;
    }
    send({ type: 'hello', page: r });
    say(r.profile ? (r.found ? 'Sent this profile to AuctionXI: ' + (r.name || 'player') + '. Choose the player it belongs to there.' : 'This profile shows no numbers yet. Open its Stats tab and click the helper again.') : 'Connected to AuctionXI. Start the stats from there, or open a player\'s profile and click the helper again.');
  };
  window.__axHelper = { again: function () { if (!document.body.contains(box)) document.body.appendChild(box); if (!running) hello(); } };
  hello();
}

// The helper as a bookmark (drag it to the bookmarks bar), and as code to paste in the console.
export const helperCode = () => `(${HELPER.toString()})();`;
export const helperBookmarklet = () => `javascript:${encodeURIComponent(helperCode())}`;

/* ---------------- this side: the "Stats from CricHeroes" card ---------------- */

let win = null; // the CricHeroes tab opened from here
let connected = false;
let running = false;
let queue = []; // [{ id, url, name }]
let results = {}; // playerId -> { url, name, stats, found, error, at, tick }
let page = null; // a profile sent from the CricHeroes tab, waiting to be given to a player
let ctx = null; // { getA, save(updates), refresh() }
let listening = false;

const GAP_KEY = 'auctionxi:chgap';
const gap = () => Number(localStorage.getItem(GAP_KEY)) || 10;

function onMessage(e) {
  if (!CH_ORIGIN.test(e.origin) || (win && e.source !== win) || e.data?.ax !== 'auctionxi-ch') return;
  const m = e.data;
  if (m.type === 'hello') {
    win = e.source; // also after this page was reloaded: the CricHeroes tab still knows us
    connected = true;
    if (m.page?.profile && m.page.found) page = { url: m.page.url, name: m.page.name || '', stats: clean(m.page.stats) };
    toast(m.page?.profile ? 'CricHeroes profile received: choose the player it belongs to' : 'Connected to the CricHeroes tab', 'ok');
  } else if (m.type === 'result') {
    const p = ctx?.getA()?.players[m.id];
    results[m.id] = { url: m.url, name: m.name || '', stats: clean(m.stats), found: !!m.found, error: m.error || '', at: Date.now(), tick: !!m.found && !m.error && !!p };
  } else if (m.type === 'done') {
    running = false;
    if (m.reason) toast(m.reason, 'error');
    else toast(m.stopped ? 'Stopped. Check what was read and save it.' : 'CricHeroes stats read. Check them and save.', m.stopped ? 'info' : 'ok');
  } else if (m.type === 'stopped') running = false;
  ctx?.refresh();
}

// Numbers as AuctionXI keeps them: whole matches, runs and wickets; strike rate and economy with
// decimals; the highest score as written ("82*").
function clean(s = {}) {
  const n = (v) => { const x = parseFloat(String(v ?? '').replace(/,/g, '')); return Number.isFinite(x) ? x : null; };
  const out = {
    matches: n(s.matches), runs: n(s.runs), wickets: n(s.wickets),
    strikeRate: n(s.strikeRate), economy: n(s.economy),
    highest: s.highest != null && /^\d+\*?$/.test(String(s.highest).replace(/,/g, '').trim()) ? String(s.highest).replace(/,/g, '').trim() : null,
  };
  for (const k of ['matches', 'runs', 'wickets']) if (out[k] != null) out[k] = Math.round(out[k]);
  if (out.strikeRate != null) out.strikeRate = Math.round(out.strikeRate * 100) / 100;
  if (out.economy != null) out.economy = Math.round(out.economy * 100) / 100;
  return out;
}

const ago = (t) => {
  if (!t) return 'never';
  const d = Math.floor((Date.now() - t) / 86400000);
  return d <= 0 ? 'today' : d === 1 ? 'yesterday' : `${d} days ago`;
};
const fmt = (v) => (v == null || v === '' ? '—' : esc(String(v)));

function openTab(url = 'https://cricheroes.com/') {
  win = window.open(url, WINDOW);
  if (!win) throw new Error('The browser blocked the new tab. Allow pop-ups for this site and try again.');
  connected = false;
}

export function cricheroesCard(a) {
  const list = Object.entries(a.players).sort(([x], [y]) => x.localeCompare(y, undefined, { numeric: true }));
  const withUrl = list.filter(([, p]) => isProfileUrl(p.cricheroesUrl));
  const without = list.filter(([, p]) => !isProfileUrl(p.cricheroesUrl));
  const stale = withUrl.filter(([, p]) => !p.statsAt || Date.now() - p.statsAt > 3 * 86400000);
  const got = Object.entries(results).filter(([id]) => a.players[id]);
  return `<div class="card" style="margin-top:var(--space-4)" id="ch-card">
    <div class="section-title"><h2>Stats from CricHeroes</h2><small class="muted">${withUrl.length} of ${list.length} have a profile link${connected ? ' · CricHeroes tab connected' : ''}</small></div>
    <details ${connected || got.length ? '' : 'open'}><summary style="cursor:pointer"><b>How it works</b> (once per laptop: add the helper button)</summary>
      <ol class="ch-steps">
        <li>Drag this button to your browser's bookmarks bar: <a class="btn btn-sm ch-bookmark" href="${esc(helperBookmarklet())}" onclick="event.preventDefault();alert('Drag this button to the bookmarks bar (do not click it here). Then click it on a CricHeroes page.')">AuctionXI stats helper</a>
          <small class="muted">No bookmarks bar? <button class="btn-sm btn-ghost" data-ch="copycode">Copy the helper code</button> and paste it in that tab's console (F12 → Console).</small></li>
        <li><button class="btn-sm" data-ch="open">Open CricHeroes</button> here, and sign in there if you want to: the helper uses that tab, as you, like browsing by hand.</li>
        <li>In the CricHeroes tab, click the <b>AuctionXI stats helper</b> bookmark. A small gold box appears there and this card says <i>connected</i>.</li>
        <li>Press <b>Read stats</b> below. The helper opens one profile every ${gap()} seconds or so (never in a rush, so CricHeroes does not block it), and waits 2 minutes if CricHeroes asks it to slow down.</li>
        <li>Check the numbers below and press <b>Save ticked</b>. Next time, the saved links only need <b>Read stats</b> again to refresh.</li>
      </ol>
      <p class="hint">Players without a link: press <b>Find</b> to search for them in the CricHeroes tab, open the right profile there and click the helper bookmark: the profile comes back here and you choose whose it is. You can also paste a link with <b>Edit</b>.</p>
    </details>
    <div class="row" style="margin-top:var(--space-3)">
      <button class="btn-primary" data-ch="read" ${running || !withUrl.length ? 'disabled' : ''}>Read stats: ${stale.length && stale.length < withUrl.length ? `${stale.length} not refreshed in 3 days` : `all ${withUrl.length} with a link`}</button>
      ${stale.length && stale.length < withUrl.length ? `<button class="btn-sm" data-ch="readall" ${running ? 'disabled' : ''}>All ${withUrl.length}</button>` : ''}
      ${running ? '<button class="btn-sm btn-danger" data-ch="stop">Stop</button><span class="muted">Reading… keep both tabs open.</span>' : ''}
      <label style="margin:0;display:flex;gap:6px;align-items:center">Pause between players
        <select data-ch="gap" style="width:auto">${[6, 10, 15, 20, 30].map((s) => `<option value="${s}" ${s === gap() ? 'selected' : ''}>${s} s</option>`).join('')}</select></label>
    </div>
    ${page ? `<div class="notice notice-info" style="margin-top:var(--space-3)">From the CricHeroes tab: <b>${esc(page.name || 'a profile')}</b>
      <small class="muted">${STAT_KEYS.map((k) => `${STAT_LABELS[k]} ${fmt(page.stats[k])}`).join(' · ')}</small><br>
      <select data-ch="pagefor" style="width:auto;margin-top:var(--space-2)"><option value="">Whose profile is this?</option>${list.map(([id, p]) => `<option value="${esc(id)}" ${sameName(p.name, page.name) ? 'selected' : ''}>${esc(p.name)} (${esc(id)})</option>`).join('')}</select>
      <button class="btn-sm btn-primary" data-ch="pagesave">Save link and stats</button> <button class="btn-sm btn-ghost" data-ch="pagedrop">Ignore</button></div>` : ''}
    ${got.length ? `<h3 style="margin:var(--space-4) 0 var(--space-2)">Read from CricHeroes <small class="muted">(${got.filter(([, r]) => r.found).length} with numbers)</small></h3>
      <div class="table-wrap"><table class="grid-table"><thead><tr><th><input type="checkbox" data-ch="tickall" aria-label="Tick all"></th><th>Player</th>${STAT_KEYS.map((k) => `<th>${STAT_LABELS[k]}</th>`).join('')}<th>Name on CricHeroes</th></tr></thead><tbody>
      ${got.map(([id, r]) => {
        const p = a.players[id];
        const cell = (k) => {
          const now = r.stats?.[k];
          const was = p[k];
          const changed = now != null && String(now) !== String(was ?? '');
          return `<td class="num">${now == null ? `<span class="muted">${fmt(was)}</span>` : changed ? `<b>${fmt(now)}</b>${was != null && was !== '' ? `<br><small class="muted">was ${fmt(was)}</small>` : ''}` : fmt(now)}</td>`;
        };
        return `<tr><td><input type="checkbox" data-chtick="${esc(id)}" ${r.tick ? 'checked' : ''} ${r.found ? '' : 'disabled'}></td>
          <td><b>${esc(p.name)}</b> <small class="muted">${esc(id)}</small></td>
          ${r.error ? `<td colspan="${STAT_KEYS.length}" class="muted">${esc(r.error)}</td>` : r.found ? STAT_KEYS.map(cell).join('') : `<td colspan="${STAT_KEYS.length}" class="muted">No numbers found on this profile. Open it in the CricHeroes tab, check the link, or type the stats with Edit.</td>`}
          <td>${r.name ? `${esc(r.name)}${sameName(p.name, r.name) ? '' : ' <span class="hint" style="display:inline;color:var(--danger)">different name: check the link</span>'}` : ''}</td></tr>`;
      }).join('')}
      </tbody></table></div>
      <p class="row"><button class="btn-primary" data-ch="save">Save ticked</button><button class="btn-sm btn-ghost" data-ch="clear">Clear this list</button>
        <span class="hint" style="margin:0">Bold = new or changed. Only numbers that were found are saved; the rest stay as they are.</span></p>` : ''}
    ${without.length ? `<details style="margin-top:var(--space-3)"><summary style="cursor:pointer">${without.length} player${without.length === 1 ? '' : 's'} without a CricHeroes link</summary>
      <div class="stack" style="gap:var(--space-1);margin-top:var(--space-2)">${without.map(([id, p]) => `<div class="row"><code>${esc(id)}</code> <b>${esc(p.name)}</b> <small class="muted">${esc(p.locality || '')}</small><span class="spacer"></span><button class="btn-sm" data-chfind="${esc(id)}">Find</button></div>`).join('')}</div></details>` : ''}
    <p class="row" style="margin-top:var(--space-3)"><input data-ch="paste" placeholder="Paste from the helper (AUCTIONXI-STATS …), if this tab could not be reached" style="flex:1;min-width:240px"><button class="btn-sm" data-ch="pasteok">Use it</button></p>
    <span class="hint">Last refreshed: ${withUrl.length ? `${withUrl.filter(([, p]) => p.statsAt).length} of ${withUrl.length} players, oldest ${ago(Math.min(...withUrl.map(([, p]) => p.statsAt || 0)))}` : 'no links yet'}.
      Stats are shown on the stage, phones, slides and in the introduction when a player comes up.</span>
  </div>`;
}

const sameName = (a, b) => {
  const w = (s) => String(s || '').toLowerCase().replace(/[^a-z\s]/g, ' ').split(/\s+/).filter((x) => x.length > 1);
  const x = w(a);
  const y = new Set(w(b));
  return !!x.length && !!y.size && x.filter((t) => y.has(t)).length >= Math.min(2, x.length, y.size);
};

// ctx: { getA() → auction, save(updates under the auction) → Promise, refresh() → re-draw the card }
export function wireCricheroes(el, context) {
  ctx = context;
  if (!listening) { window.addEventListener('message', onMessage); listening = true; }
  const card = $('#ch-card', el);
  if (!card) return;
  const a = ctx.getA();
  const fail = (e) => toast(e.message || String(e), 'error');
  const start = (all) => {
    if (!win || win.closed) throw new Error('Open CricHeroes first (step 2), then click the helper bookmark in that tab');
    if (!connected) throw new Error('Click the AuctionXI stats helper bookmark in the CricHeroes tab first');
    const list = Object.entries(a.players).filter(([, p]) => isProfileUrl(p.cricheroesUrl))
      .filter(([, p]) => all || !p.statsAt || Date.now() - p.statsAt > 3 * 86400000);
    queue = list.map(([id, p]) => ({ id, url: p.cricheroesUrl.trim(), name: p.name }));
    if (!queue.length) throw new Error('No players with a CricHeroes link');
    win.postMessage({ ax: 'auctionxi', type: 'jobs', jobs: queue, gap: gap() }, '*');
    running = true;
    toast(`Reading ${queue.length} profiles, one every ${gap()} s or so: about ${Math.ceil((queue.length * (gap() + 4)) / 60)} min`, 'ok');
    win.focus?.();
  };
  const act = {
    open: () => { openTab(); },
    copycode: () => navigator.clipboard.writeText(helperCode()).then(() => toast('Helper code copied. Paste it in the CricHeroes tab\'s console (F12 → Console) and press Enter.', 'ok'), fail),
    read: () => start(false),
    readall: () => start(true),
    stop: () => { win?.postMessage({ ax: 'auctionxi', type: 'stop' }, '*'); running = false; },
    clear: () => { results = {}; },
    pagedrop: () => { page = null; },
    pagesave: async () => {
      const id = $('[data-ch="pagefor"]', card).value;
      if (!id) throw new Error('Choose whose profile this is');
      await ctx.save(statsUpdate(id, page.stats, page.url));
      toast(`${a.players[id].name}: CricHeroes link and stats saved`, 'ok');
      page = null;
    },
    tickall: () => {},
    save: async () => {
      const ids = $$('[data-chtick]:checked', card).map((x) => x.dataset.chtick);
      if (!ids.length) throw new Error('Tick the players to save');
      const upd = Object.assign({}, ...ids.map((id) => statsUpdate(id, results[id].stats, results[id].url)));
      await ctx.save(upd);
      ids.forEach((id) => delete results[id]);
      toast(`Stats saved for ${ids.length} player${ids.length === 1 ? '' : 's'}`, 'ok');
    },
    pasteok: async () => {
      const raw = $('[data-ch="paste"]', card).value.trim().replace(/^AUCTIONXI-STATS\s*/, '');
      let d;
      try { d = JSON.parse(raw); } catch { throw new Error('That is not what the helper copied'); }
      page = { url: String(d.url || ''), name: String(d.name || ''), stats: clean(d.stats) };
      if (!isProfileUrl(page.url)) { page = null; throw new Error('That is not a CricHeroes player profile'); }
    },
  };
  card.onclick = async (e) => {
    const find = e.target.closest('[data-chfind]');
    try {
      if (find) {
        const p = a.players[find.dataset.chfind];
        openTab(`https://www.google.com/search?q=${encodeURIComponent(`site:cricheroes.com/player-profile "${p.name}"`)}`);
        toast(`Open ${p.name}'s profile in that tab, then click the helper bookmark there`, 'ok');
        return;
      }
      const k = e.target.closest('button[data-ch]')?.dataset.ch;
      if (!k || !act[k]) return;
      await act[k]();
      ctx.refresh();
    } catch (err) { fail(err); }
  };
  card.onchange = (e) => {
    const k = e.target.dataset.ch;
    if (k === 'gap') { localStorage.setItem(GAP_KEY, e.target.value); ctx.refresh(); }
    if (k === 'tickall') $$('[data-chtick]:not(:disabled)', card).forEach((x) => { x.checked = e.target.checked; });
    if (e.target.dataset.chtick && results[e.target.dataset.chtick]) results[e.target.dataset.chtick].tick = e.target.checked;
    e.stopPropagation();
  };
}

// Paths under the auction: the numbers that were found, the link, and when.
function statsUpdate(id, stats, url) {
  const out = {};
  for (const k of STAT_KEYS) if (stats?.[k] != null) out[`players/${id}/${k}`] = stats[k];
  if (isProfileUrl(url)) out[`players/${id}/cricheroesUrl`] = url.split('?')[0];
  out[`players/${id}/statsAt`] = Date.now();
  out[`players/${id}/statsFrom`] = 'cricheroes';
  return out;
}

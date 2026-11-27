#!/usr/bin/env node
// Import a Hudl "Athletes - Totals" CSV export into public/stats.json.
//
//   node scripts/import-hudl.js <export.csv> --date 2026-11-16 --opponent "Jubilee San Antonio" --away --them 31
//
// Options
//   --team vb|jvg        which team in stats.json (default vb)
//   --date YYYY-MM-DD    game date (required)
//   --opponent "Name"    opponent as the league lists it (required)
//   --home | --away      where it was played (required)
//   --them N             opponent's final score (required)
//   --us N               our official final score; defaults to Hudl's team total.
//                        Points Hudl didn't credit to a player become "unassigned".
//   --nondiv             non-division game (shown in stats, left out of division standings)
//   --quarters "a,b,c,d/e,f,g,h"   optional quarter scores, ours/theirs
//   --time "7:30 PM"     tip-off time (shown for non-league games, which aren't on texascharter.org)
//   --venue "Gym name"   where it was played (same reason)
//   --note "text"        optional note shown under the box score
//   --dry-run            print the game instead of saving
//
// Re-running for the same date + opponent replaces that game.
const fs = require('fs');
const path = require('path');

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith('--') && !isOptValue(a));
function isOptValue(a) { const i = args.indexOf(a); return i > 0 && /^--(team|date|opponent|them|us|quarters|note|time|venue)$/.test(args[i - 1]); }
const opt = (k) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : undefined; };
const flag = (k) => args.includes(`--${k}`);
const die = (m) => { console.error(`import-hudl: ${m}`); process.exit(1); };

if (!file) die('give the Hudl CSV file as the first argument');
const team = opt('team') || 'vb';
const date = opt('date'); const opponent = opt('opponent'); const them = opt('them');
if (!/^\d{4}-\d\d-\d\d$/.test(date || '')) die('--date YYYY-MM-DD is required');
if (!opponent) die('--opponent is required');
if (flag('home') === flag('away')) die('say --home or --away');
if (them == null || isNaN(+them)) die('--them <opponent score> is required');

// --- parse CSV (Hudl quotes fields only when needed) ---
function parseCSV(text) {
  const rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(cur); cur = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cur); rows.push(row); row = []; cur = ''; }
    else cur += c;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  return rows.filter((r) => r.some((x) => x.trim()));
}
const [header, ...lines] = parseCSV(fs.readFileSync(file, 'utf8').replace(/^﻿/, ''));
const col = (name) => { const i = header.findIndex((h) => h.trim().toLowerCase() === name.toLowerCase()); return i; };
const need = ['Athletes', 'Points', 'FGM', 'FGA', '3 FGM', '3 FGA', 'FTM', 'FTA'];
for (const n of need) if (col(n) < 0) die(`column "${n}" missing - is this a Hudl "Athletes - Totals" export?`);
const num = (r, n) => { const i = col(n); if (i < 0) return 0; const v = parseFloat((r[i] || '').replace('%', '')); return isNaN(v) ? 0 : v; };

const statsPath = path.join(__dirname, '..', 'public', 'stats.json');
const stats = JSON.parse(fs.readFileSync(statsPath, 'utf8'));
if (!stats[team]) die(`no team "${team}" in stats.json`);
const roster = stats[team].players || {};

let teamPts = null; let teamRow = null; let unknownPts = 0; const box = []; const notes = [];
for (const r of lines) {
  const who = (r[col('Athletes')] || '').trim();
  const m = who.match(/^#(\d+)\s*(.*)$/);
  if (!m) {
    if (/unknown/i.test(who)) unknownPts += num(r, 'Points');
    else { teamPts = num(r, 'Points'); teamRow = r; }   // the team totals row
    continue;
  }
  const [, no, hudlName] = m;
  if (!roster[no]) notes.push(`#${no}${hudlName ? ' ' + hudlName : ''} isn't on the roster in stats.json`);
  const fgm = num(r, 'FGM'), fga = num(r, 'FGA'), f3m = num(r, '3 FGM'), f3a = num(r, '3 FGA');
  const line = {
    no,
    fg2: [fgm - f3m, fga - f3a],
    fg3: [f3m, f3a],
    ft: [num(r, 'FTM'), num(r, 'FTA')],
    pts: num(r, 'Points'),
    reb: num(r, 'Total'),
    ast: num(r, 'Assists'),
    stl: num(r, 'Steals'),
    blk: num(r, 'Blocks'),
  };
  box.push(line);
}
const credited = box.reduce((a, x) => a + x.pts, 0) + unknownPts;
const us = opt('us') != null ? +opt('us') : (teamPts ?? credited);
const unassigned = Math.max(0, us - box.reduce((a, x) => a + x.pts, 0));

const game = { date, opponent, home: flag('home'), us, them: +them, source: 'hudl' };
if (flag('nondiv')) game.nondiv = true;
if (opt('time')) game.time = opt('time');
if (opt('venue')) game.venue = opt('venue');
if (opt('quarters')) {
  const [u, t] = opt('quarters').split('/').map((s) => s.split(',').map(Number));
  game.quarters = { us: u, them: t || u.map(() => null) };
}
if (unassigned) game.unassigned = unassigned;
// Stats Hudl gives the team but no named player ("Unknown Athlete", team rebounds): keep them so team totals match Hudl.
if (teamRow) {
  const sum = (f) => box.reduce((a, x) => a + f(x), 0);
  const extra = {
    fgm: num(teamRow, 'FGM') - sum((x) => x.fg2[0] + x.fg3[0]), fga: num(teamRow, 'FGA') - sum((x) => x.fg2[1] + x.fg3[1]),
    fg3m: num(teamRow, '3 FGM') - sum((x) => x.fg3[0]), fg3a: num(teamRow, '3 FGA') - sum((x) => x.fg3[1]),
    ftm: num(teamRow, 'FTM') - sum((x) => x.ft[0]), fta: num(teamRow, 'FTA') - sum((x) => x.ft[1]),
    reb: num(teamRow, 'Total') - sum((x) => x.reb), ast: num(teamRow, 'Assists') - sum((x) => x.ast),
    stl: num(teamRow, 'Steals') - sum((x) => x.stl), blk: num(teamRow, 'Blocks') - sum((x) => x.blk),
  };
  for (const k of Object.keys(extra)) if (extra[k] <= 0) delete extra[k];
  if (Object.keys(extra).length) game.extra = extra;
}
const autoNote = unassigned && us !== teamPts ? `Hudl's stats add up to ${credited} of the ${us} points.` : '';
const note = [opt('note'), autoNote].filter(Boolean).join(' ');
if (note) game.note = note;
game.box = box.sort((a, b) => b.pts - a.pts);

if (flag('dry-run')) { console.log(JSON.stringify(game, null, 2)); process.exit(0); }
const games = stats[team].games;
const i = games.findIndex((g) => g.date === date && g.opponent === opponent);
if (i >= 0) {
  // replacing a game entered from the scorebook: keep what Hudl doesn't have (quarter scores, who played, venue/time)
  const old = games[i];
  if (!game.quarters && old.quarters) game.quarters = old.quarters;
  for (const k of ['played', 'time', 'venue']) if (game[k] == null && old[k] != null) game[k] = old[k];
  if (old.box && !old.source) {
    const diffs = old.box.filter((ob) => { const nb = box.find((x) => x.no === ob.no); return (ob.pts ?? 0) !== (nb ? nb.pts : 0); })
      .map((ob) => `#${ob.no} ${ob.pts ?? 0}`);
    if (diffs.length) game.note = [game.note, `Hudl's player points differ from the scorebook (scorebook had ${diffs.join(', ')}).`].filter(Boolean).join(' ');
  }
  games[i] = game;
} else games.push(game);
games.sort((a, b) => a.date.localeCompare(b.date));
fs.writeFileSync(statsPath, JSON.stringify(stats, null, 2));   // same 2-space style as the hand-edited file
console.log(`${i >= 0 ? 'Updated' : 'Added'} ${date} ${game.home ? 'vs' : '@'} ${opponent}: ${us}-${them} (${box.length} players${unassigned ? `, ${unassigned} unassigned pts` : ''})`);
notes.forEach((n) => console.log('  note: ' + n));

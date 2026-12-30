"use strict";
// Checks a machine file for risky moves. It follows the tool's centre line only: it knows nothing about
// clamps, the machine or the cutter's shape, so a clean result never replaces a look at the job.
const fs = require("node:fs");

// Both readers yield { line, kind: "rapid" | "feed" | "cw" | "ccw", x, y, z, i, j } in mm; i and j are relative.
function* readHelios(lines, info) {
  const kinds = { RAPIDO: "rapid", LINEA: "feed", ORARIO: "cw", ANTIORARIO: "ccw" };
  for (let n = 0; n < lines.length; n++) {
    const word = /^[A-Z]+/.exec(lines[n])?.[0];
    if (word === "UTENSILE") info.tools.push(lines[n].slice(9).trim());
    if (word === "PERCORSO") info.toolpaths.push(lines[n].slice(9).trim());
    if (!kinds[word]) continue;
    const m = { line: n + 1, kind: kinds[word] };
    for (const [, k, v] of lines[n].matchAll(/([XYZIJ])(-?[\d.]+)/g)) m[k.toLowerCase()] = Number(v);
    yield m;
  }
}
function* readGcode(lines, info) {
  let unit = 1, relative = false, absoluteCentre = false, motion = null, plane = 17, p = {};
  const skip = (n, why) => info.not_checked.push(`line ${n + 1}: ${why}`);
  for (let n = 0; n < lines.length; n++) {
    const text = lines[n].replace(/\([^)]*\)/g, "").replace(/;.*/, "").toUpperCase();
    const words = [...text.matchAll(/([A-Z])\s*([-+]?(?:\d+\.?\d*|\.\d+))/g)].map((w) => [w[1], Number(w[2])]);
    const v = {}, g = [];
    for (const [k, x] of words) if (k === "G") g.push(x); else v[k] = x;
    if (/[#[=]/.test(text)) { skip(n, "variables or formulas"); continue; }
    for (const x of g) {
      if (x === 20) unit = 25.4; else if (x === 21) unit = 1;
      else if (x === 90) relative = false; else if (x === 91) relative = true;
      else if (x === 90.1) absoluteCentre = true; else if (x === 91.1) absoluteCentre = false;
      else if (x >= 17 && x <= 19) plane = x;
      else if (x >= 0 && x <= 3 && Number.isInteger(x)) motion = x;
      else if (x === 80) motion = null;
      else if ((x >= 73 && x < 90) || x === 5) { motion = null; skip(n, `G${x} cycle`); }
      else if (x === 92 || x === 10 || x === 68 || x === 51) skip(n, `G${x} changes the coordinates`);
    }
    if (v.M === 6 || (v.T !== undefined && !info.tools.includes("T" + v.T))) info.tools.push("T" + (v.T ?? "?"));
    if (v.M === 98 || v.M === 97) skip(n, "subprogram");
    if (["A", "B", "C"].some((k) => v[k] !== undefined)) skip(n, "rotary axis");
    if (g.includes(28) || g.includes(30) || g.includes(53)) { p = {}; continue; } // machine position: unknown from here
    if (motion === null || g.includes(4) || g.includes(10) || g.includes(92) || !["X", "Y", "Z", "I", "J"].some((k) => v[k] !== undefined)) continue;
    const to = { line: n + 1, kind: ["rapid", "feed", "cw", "ccw"][motion] };
    for (const k of ["x", "y", "z"]) {
      const c = v[k.toUpperCase()];
      if (c === undefined) continue;
      if (relative && p[k] === undefined) { skip(n, "relative move from an unknown position"); continue; }
      to[k] = c * unit + (relative ? p[k] : 0);
    }
    if (motion >= 2) {
      if (plane !== 17) { skip(n, "arc outside the XY plane"); to.kind = "feed"; }
      else if (v.R !== undefined && v.I === undefined && v.J === undefined) {
        const dx = (to.x ?? p.x) - p.x, dy = (to.y ?? p.y) - p.y, d = Math.hypot(dx, dy), r = v.R * unit;
        const h = Math.sqrt(Math.max(0, r * r - d * d / 4)) * ((motion === 2) === (r > 0) ? -1 : 1);
        if (!(d > 0)) { skip(n, "arc without a centre"); to.kind = "feed"; }
        else { to.i = dx / 2 - h * dy / d; to.j = dy / 2 + h * dx / d; }
      } else {
        to.i = (v.I ?? (absoluteCentre ? p.x / unit : 0)) * unit - (absoluteCentre ? p.x : 0);
        to.j = (v.J ?? (absoluteCentre ? p.y / unit : 0)) * unit - (absoluteCentre ? p.y : 0);
      }
    }
    for (const k of ["x", "y", "z"]) if (to[k] !== undefined) p[k] = to[k];
    yield to;
  }
}

function checkFile(file, { max_per_pass, surface_z = 0, allow_plunge = false } = {}) {
  if (fs.statSync(file).size > 200e6) throw new Error("the file is over 200 MB");
  const lines = fs.readFileSync(file, "latin1").split(/\r?\n/);
  const helios = lines[0].startsWith("HELIOS-ASPIRE");
  const info = { tools: [], toolpaths: [], not_checked: [] };
  const moves = [...(helios ? readHelios : readGcode)(lines, info)];

  // Break every move into short steps; from here on everything is a list of points.
  const STEP = 0.25, CORE = 0.6;
  let x, y, z, box = [Infinity, -Infinity, Infinity, -Infinity], top = -Infinity, minZ = Infinity, cutting = 0;
  const steps = function* (visit) {
    x = y = z = undefined;
    for (const m of moves) {
      const nx = m.x ?? x, ny = m.y ?? y, nz = m.z ?? z;
      if ([x, y, z].every((v) => v !== undefined)) {
        let at = (t) => [x + (nx - x) * t, y + (ny - y) * t], flat = Math.hypot(nx - x, ny - y);
        if (m.kind === "cw" || m.kind === "ccw") {
          const cx = x + (m.i ?? 0), cy = y + (m.j ?? 0), r = Math.hypot(x - cx, y - cy), a = Math.atan2(y - cy, x - cx);
          let b = Math.atan2(ny - cy, nx - cx);
          if (Math.abs(r - Math.hypot(nx - cx, ny - cy)) > 0.1) { if (visit) info.not_checked.push(`line ${m.line}: arc centre does not fit its end`); }
          else {
            if (m.kind === "cw") while (b > a - 1e-9) b -= 2 * Math.PI; else while (b < a + 1e-9) b += 2 * Math.PI;
            at = (t) => [cx + r * Math.cos(a + (b - a) * t), cy + r * Math.sin(a + (b - a) * t)]; flat = Math.abs(b - a) * r;
          }
        }
        yield { m, at, flat, z0: z, z1: nz };
      }
      x = nx; y = ny; z = nz;
    }
  };
  for (const { m, at, flat, z0, z1 } of steps(false)) {
    const n = Math.max(1, Math.ceil(flat / 5));
    for (let i = 0; i <= n; i++) { const [a, b] = at(i / n); box = [Math.min(box[0], a), Math.max(box[1], a), Math.min(box[2], b), Math.max(box[3], b)]; }
    top = Math.max(top, z0, z1); minZ = Math.min(minZ, z0, z1);
    if (m.kind !== "rapid") cutting += Math.hypot(flat, z1 - z0);
  }
  if (!moves.length) throw new Error("no readable moves: this is neither G-code nor a Helios .hel file");

  if (minZ === Infinity) { box = [0, 0, 0, 0]; minZ = top = z ?? surface_z; } // no complete move, only positions
  const cell = Math.max(STEP, Math.sqrt(((box[1] - box[0]) * (box[3] - box[2])) / 16e6));
  const w = Math.ceil((box[1] - box[0]) / cell) + 12, h = Math.ceil((box[3] - box[2]) / cell) + 12;
  const ground = new Float32Array(w * h).fill(surface_z), reach = Math.max(1, Math.round(CORE / cell)), disc = [];
  for (let j = -reach; j <= reach; j++) for (let i = -reach; i <= reach; i++) if (Math.hypot(i, j) <= reach) disc.push(j * w + i);
  const index = (a, b) => (Math.round((b - box[2]) / cell) + 6) * w + Math.round((a - box[0]) / cell) + 6;
  const height = (a, b) => { const c = index(a, b); let v = surface_z; for (const d of disc) if (ground[c + d] < v) v = ground[c + d]; return v; };

  const plunges = { count: 0, deepest: 0, lines: [] }, rapids = { count: 0, deepest: 0, lines: [] };
  const pass = { depth: 0, line: null }, ramp = { degrees: 0, line: null };
  // Points are marked as cut only after the tool has moved on, or a step would hide the next one.
  const recent = queue(); let travelled = 0;
  const settle = (all = false) => { while (recent.length && (all || travelled - recent.first.s > 2 * CORE + cell)) { const q = recent.take(); if (ground[q.c] > q.z) ground[q.c] = q.z; } };
  const note = (o, depth, line) => { o.count++; o.deepest = Math.max(o.deepest, depth); if (o.lines.length < 5) o.lines.push(line); };
  let heading = [0, 0];
  for (const { m, at, flat, z0, z1 } of steps(true)) {
    const low = Math.min(z0, z1) < surface_z - 1e-6, length = Math.hypot(flat, z1 - z0);
    if (!low) { travelled += length; settle(); continue; }
    const n = Math.max(1, Math.ceil(length / STEP)), down = z1 < z0 - 1e-6, vertical = flat < 0.01;
    let worst = 0;
    if (!vertical) { // turning back runs over ground that is already cut, and so may a rapid move
      const go = (t, u) => { const p = at(t), q = at(u); return [q[0] - p[0], q[1] - p[1]]; }, first = go(0, 0.01);
      if (m.kind === "rapid" || first[0] * heading[0] + first[1] * heading[1] < 0) settle(true);
      heading = go(0.99, 1);
    }
    if (vertical) { // up never cuts; down counts as one cut to its end
      settle();
      const [a, b] = at(1);
      if (down) { worst = height(a, b) - z1; recent.push({ c: index(a, b), z: z1, s: travelled }); }
      travelled += length;
    } else for (let i = 0; i <= n; i++) {
      const [a, b] = at(i / n), c = z0 + (z1 - z0) * (i / n);
      if (i) travelled += length / n;
      settle();
      if (c < surface_z) {
        worst = Math.max(worst, height(a, b) - c);
        recent.push({ c: index(a, b), z: c, s: travelled });
      }
    }
    if (m.kind === "rapid") { if (worst > 0.02) note(rapids, worst, m.line); continue; }
    if (worst > pass.depth) Object.assign(pass, { depth: worst, line: m.line });
    if (!down || worst <= 0.02) continue;
    if (vertical) note(plunges, worst, m.line);
    else { const deg = Math.atan2(z0 - z1, flat) * 180 / Math.PI; if (deg > ramp.degrees) Object.assign(ramp, { degrees: deg, line: m.line }); }
  }

  const r2 = (v) => Math.round(v * 100) / 100, warnings = [];
  for (const o of [plunges, rapids]) o.deepest = r2(o.deepest);
  if (minZ >= surface_z) warnings.push("the file never goes below the surface: check surface_z");
  if (rapids.count) warnings.push(`${rapids.count} rapid moves pass through material, up to ${rapids.deepest} mm deep`);
  if (plunges.count && !allow_plunge) warnings.push(`${plunges.count} straight plunges into material, up to ${plunges.deepest} mm: only for cutters that cut at the centre`);
  if (max_per_pass && pass.depth > max_per_pass + 0.05) warnings.push(`one pass removes ${r2(pass.depth)} mm, more than ${max_per_pass}`);
  if (info.not_checked.length) warnings.push("some lines could not be checked, see not_checked");
  return {
    passed: warnings.length === 0, warnings, format: helios ? "Helios" : "G-code", tools: info.tools, toolpaths: info.toolpaths,
    min_z: r2(minZ), top_z: r2(top), cutting_metres: r2(cutting / 1000), straight_plunges: plunges, rapids_in_material: rapids,
    deepest_pass: { depth: r2(pass.depth), line: pass.line }, steepest_ramp: { degrees: r2(ramp.degrees), line: ramp.line },
    not_checked: info.not_checked.slice(0, 20),
    note: "All values in mm. Follows the tool's centre line only; it does not replace the 3D preview and a check at the machine.",
  };
}
function queue() { // first in, first out without moving the array each time
  const a = []; let head = 0;
  return { push: (v) => a.push(v), get length() { return a.length - head; }, get first() { return a[head]; },
    take() { const v = a[head++]; if (head > 65536) { a.splice(0, head); head = 0; } return v; } };
}
module.exports = { checkFile };

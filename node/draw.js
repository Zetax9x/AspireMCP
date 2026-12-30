"use strict";
// Ready shapes and text for Aspire. Everything becomes contours: { start, closed, segs }, where a segment
// is [end] for a line or [control1, control2, end] for a curve. Lengths are in job units, from the
// bottom left corner of the material.
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { PRELUDE, luaStr } = require("./toolpaths.js");

const K = 0.5522847498; // control distance that makes a quarter circle
function powershell(input) {
  if (process.platform !== "win32") throw new Error("text needs Windows");
  const r = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", path.join(__dirname, "text.ps1")],
    { input: JSON.stringify(input), encoding: "utf8", windowsHide: true, timeout: 60_000, maxBuffer: 64e6 });
  if (r.status !== 0) throw new Error("text outlines failed: " + (r.error?.message || r.stderr || "").trim().split("\n")[0]);
  const out = JSON.parse(r.stdout);
  if (out.error) throw new Error(out.error + "; see list_fonts");
  return out;
}
const listFonts = (query = "") => powershell({ list: query }).fonts;

const bad = (m) => { throw new Error(m); };
const need = (s, keys, positive = []) => {
  for (const k of keys) if (!Number.isFinite(s[k])) bad(`${s.type} needs the number ${k}`);
  for (const k of positive) if (s[k] !== undefined && !(Number.isFinite(s[k]) && s[k] > 0)) bad(`${s.type}: ${k} must be above 0`);
};
function ellipse(x, y, w, h) {
  const a = w / 2, b = h / 2, p = (u, v) => [x + u * a, y + v * b];
  return { closed: true, start: p(1, 0), segs: [[p(1, K), p(K, 1), p(0, 1)], [p(-K, 1), p(-1, K), p(-1, 0)], [p(-1, -K), p(-K, -1), p(0, -1)], [p(K, -1), p(1, -K), p(1, 0)]] };
}
// Lines through the points, with every corner rounded to the radius.
function polyline(points, closed, radius = 0) {
  const n = points.length, out = { closed, start: null, segs: [] };
  const go = (p, corner) => { if (!out.start) out.start = p; else out.segs.push([p]); if (corner) out.segs.push(corner); };
  const used = new Array(n).fill(0); // length of side i taken by its corners
  for (let i = 0; i < n; i++) {
    const p = points[i], a = points[(i + n - 1) % n], b = points[(i + 1) % n];
    if (!radius || (!closed && (i === 0 || i === n - 1))) { go(p); continue; }
    const la = Math.hypot(a[0] - p[0], a[1] - p[1]), lb = Math.hypot(b[0] - p[0], b[1] - p[1]);
    const u = [(a[0] - p[0]) / la, (a[1] - p[1]) / la], v = [(b[0] - p[0]) / lb, (b[1] - p[1]) / lb];
    const angle = Math.acos(Math.max(-1, Math.min(1, u[0] * v[0] + u[1] * v[1])));
    if (Math.PI - angle < 1e-4) { go(p); continue; }
    if (angle < 1e-3) bad("polyline turns back on itself");
    const t = radius / Math.tan(angle / 2), k = 4 / 3 * Math.tan((Math.PI - angle) / 4) * radius;
    used[(i + n - 1) % n] += t; used[i] += t;
    const from = [p[0] + u[0] * t, p[1] + u[1] * t], to = [p[0] + v[0] * t, p[1] + v[1] * t];
    go(from, [[from[0] - u[0] * k, from[1] - u[1] * k], [to[0] - v[0] * k, to[1] - v[1] * k], to]);
  }
  for (let i = 0; i < n; i++) {
    const b = points[(i + 1) % n];
    if (used[i] > Math.hypot(b[0] - points[i][0], b[1] - points[i][1]) + 1e-9) bad("the radius is too large for the shortest side");
  }
  return out;
}
const near = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-6;
function close(c) { // a closed contour must end exactly where it starts, without a zero-length side
  c.segs = c.segs.filter((s, i) => s.length === 3 || !near(s[0], i ? c.segs[i - 1].at(-1) : c.start));
  if (!c.closed) return c;
  const last = c.segs.at(-1);
  if (near(last.at(-1), c.start)) last[last.length - 1] = c.start; else c.segs.push([c.start]);
  return c;
}
function bounds(contours) {
  let b = [Infinity, Infinity, -Infinity, -Infinity];
  const add = (x, y) => { b = [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x), Math.max(b[3], y)]; };
  for (const c of contours) {
    let p = c.start; add(...p);
    for (const s of c.segs) {
      if (s.length === 1) add(...s[0]);
      else for (let i = 1; i <= 24; i++) { const t = i / 24, q = 1 - t, m = (k) => q * q * q * p[k] + 3 * q * q * t * s[0][k] + 3 * q * t * t * s[1][k] + t * t * t * s[2][k]; add(m(0), m(1)); }
      p = s.at(-1);
    }
  }
  return b;
}
const map = (contours, f) => contours.map((c) => ({ closed: c.closed, start: f(c.start), segs: c.segs.map((s) => s.map(f)) }));

function build(shapes) {
  if (!Array.isArray(shapes) || !shapes.length) bad("shapes must list at least one shape");
  const texts = shapes.filter((s) => s.type === "text");
  for (const s of texts) {
    need(s, ["x", "y", "height"], ["height", "max_width", "thicken"]);
    if (typeof s.text !== "string" || !s.text.trim() || /[\x00-\x1f]/.test(s.text)) bad("text must be one line; use one shape for each line");
    if (typeof s.font !== "string") bad("text needs a font; see list_fonts");
    if (s.align !== undefined && !["left", "center", "right"].includes(s.align)) bad("align must be left, center or right");
  }
  const outlines = texts.length ? powershell({ texts: texts.map((s) => ({ text: s.text, font: s.font, bold: !!s.bold, italic: !!s.italic, thicken: (s.thicken || 0) * 100 / s.height })) }).texts : [];
  return shapes.map((s) => {
    let contours;
    if (s.type === "rectangle") {
      need(s, ["x", "y", "width", "height"], ["width", "height", "radius"]);
      const { x, y, width: w, height: h } = s;
      contours = [polyline([[x, y], [x + w, y], [x + w, y + h], [x, y + h]], true, s.radius)];
    } else if (s.type === "ellipse") {
      need(s, ["x", "y", "width"], ["width", "height"]);
      contours = [ellipse(s.x, s.y, s.width, s.height ?? s.width)];
    } else if (s.type === "polyline") {
      const pts = s.points, closed = s.closed !== false;
      if (!Array.isArray(pts) || pts.length < (closed ? 3 : 2) || pts.some((p) => !Array.isArray(p) || p.length !== 2 || !p.every(Number.isFinite))) bad("polyline needs points like [[0,0],[10,0],[10,5]]");
      if (pts.some((p, i) => (i || closed) && near(p, pts[(i + pts.length - 1) % pts.length]))) bad("polyline has two equal points in a row; a closed one must not repeat the first");
      need(s, [], ["radius"]);
      contours = [polyline(pts, closed, s.radius)];
    } else if (s.type === "text") {
      const raw = outlines.shift().map((c) => ({ ...c, closed: true })), b = bounds(raw);
      const fit = Math.min(s.height / 100, s.max_width ? s.max_width / (b[2] - b[0]) : Infinity);
      const anchor = { left: b[0], center: (b[0] + b[2]) / 2, right: b[2] }[s.align || "left"];
      contours = map(raw, (p) => [(p[0] - anchor) * fit + s.x, p[1] * fit + s.y]);
    } else bad("type must be rectangle, ellipse, polyline or text");
    contours.forEach(close);
    const b = bounds(contours), r = (v) => Math.round(v * 1000) / 1000;
    return { contours, summary: { type: s.type, ...(s.text && { text: s.text }), vectors: contours.length, x: r(b[0]), y: r(b[1]), width: r(b[2] - b[0]), height: r(b[3] - b[1]) } };
  });
}
function drawCode({ job_name, layer, replace }, built) {
  if (typeof layer !== "string" || !layer.trim() || layer.length > 60 || /[\x00-\x1f]/.test(layer)) bad("layer must be a name of 1-60 characters");
  const pt = (p) => `{${p.map((v) => +v.toFixed(5)).join(",")}}`;
  const all = built.flatMap((b) => b.contours).map((c) => `{${c.closed},${pt(c.start)},${c.segs.map((s) => `{${s.map(pt).join(",")}}`).join(",")}}`);
  return PRELUDE(job_name) + `local layer = job.LayerManager:GetLayerWithName(${luaStr(layer)})
local ox, oy = job.MinX, job.MinY
local function P(t) return Point2D(t[1] + ox, t[2] + oy) end
local new = {}
for _, c in ipairs({
${all.join(",\n")}
}) do
  local k = Contour(0.0)
  k:AppendPoint(P(c[2]))
  for i = 3, #c do local s = c[i]
    if #s == 3 then k:BezierTo(P(s[3]), P(s[1]), P(s[2])) else k:LineTo(P(s[1])) end
  end
  if k.IsOpen == c[1] then error("a shape was not closed as expected, nothing drawn", 0) end
  new[#new + 1] = CreateCadContour(k)
end
local old, p = {}, layer:GetHeadPosition()
while p ~= nil do local o; o, p = layer:GetNext(p); old[#old + 1] = o end
if ${replace === true} then job.Selection:Clear(); for _, o in ipairs(old) do layer:RemoveObject(o) end end
for _, o in ipairs(new) do layer:AddObject(o, true) end
job:Refresh2DView()
return table.concat({ #new, ${replace === true} and #old or 0, job.XLength, job.YLength }, "\\t")`;
}
function describe(output, built) {
  const [drawn, removed, w, h] = output.split("\t").map(Number), shapes = built.map((b) => b.summary);
  const outside = shapes.filter((s) => s.x < -1e-3 || s.y < -1e-3 || s.x + s.width > w + 1e-3 || s.y + s.height > h + 1e-3);
  return { vectors_drawn: drawn, vectors_removed: removed, shapes, warnings: outside.map((s) => `${s.text || s.type} goes outside the material (${w} x ${h})`) };
}
module.exports = { build, drawCode, describe, listFonts };

"use strict";
const test = require("node:test"), assert = require("node:assert");
const draw = require("./draw.js");
const one = (s) => draw.build([s])[0];
const windows = { skip: process.platform !== "win32" };
const length = (c) => { let p = c.start, sum = 0; for (const s of c.segs) { let q = p; for (let i = 1; i <= 200; i++) { const t = i / 200, u = 1 - t, m = (k) => s.length === 1 ? p[k] * u + s[0][k] * t : u ** 3 * p[k] + 3 * u * u * t * s[0][k] + 3 * u * t * t * s[1][k] + t ** 3 * s[2][k]; const n = [m(0), m(1)]; sum += Math.hypot(n[0] - q[0], n[1] - q[1]); q = n; } p = s.at(-1); } return sum; };

test("sizes and closed ends", () => {
  const r = one({ type: "rectangle", x: 10, y: 20, width: 100, height: 50 });
  assert.deepEqual([r.summary.x, r.summary.y, r.summary.width, r.summary.height, r.contours[0].segs.length], [10, 20, 100, 50, 4]);
  const round = one({ type: "rectangle", x: 0, y: 0, width: 100, height: 50, radius: 10 });
  assert.ok(Math.abs(length(round.contours[0]) - (300 - 80 + 20 * Math.PI)) < 0.05); assert.equal(round.summary.width, 100);
  const circle = one({ type: "ellipse", x: 0, y: 0, width: 20 });
  assert.ok(Math.abs(length(circle.contours[0]) - 20 * Math.PI) < 0.03); assert.equal(circle.summary.height, 20);
  for (const c of [r, round, circle]) assert.deepEqual(c.contours[0].segs.at(-1).at(-1), c.contours[0].start);
  // a full round end leaves no zero-length side
  assert.ok(one({ type: "rectangle", x: 0, y: 0, width: 100, height: 20, radius: 10 }).contours[0].segs.every((s) => s.length === 3 || s[0]));
});
test("polylines: inside and outside corners, open lines", () => {
  const L = one({ type: "polyline", points: [[0, 0], [30, 0], [30, 10], [10, 10], [10, 30], [0, 30]], radius: 3 }).contours[0];
  assert.equal(L.segs.filter((s) => s.length === 3).length, 6);
  const open = one({ type: "polyline", points: [[0, 0], [30, 0], [30, 10]], closed: false }).contours[0];
  assert.deepEqual([open.closed, open.segs.length], [false, 2]);
});
test("refusals", () => {
  for (const s of [{ type: "star" }, { type: "rectangle", x: 0, y: 0, width: 10 }, { type: "rectangle", x: 0, y: 0, width: 10, height: 10, radius: 6 }, { type: "ellipse", x: 0, y: 0, width: -1 },
    { type: "polyline", points: [[0, 0], [1, 1]] }, { type: "polyline", points: [[0, 0], [9, 0], [9, 9], [0, 0]] }, { type: "text", x: 0, y: 0, height: 5, text: "a\nb", font: "Arial" }, { type: "text", x: 0, y: 0, height: 5, text: "a" }])
    assert.throws(() => one(s), Error, JSON.stringify(s));
  assert.throws(() => draw.build([]));
  assert.throws(() => draw.drawCode({ job_name: "", layer: " " }, []));
});
test("text: height, alignment, fitting, holes", windows, () => {
  const [a, b, c] = draw.build([{ type: "text", x: 100, y: 50, height: 20, text: "H", font: "Arial", align: "center" },
    { type: "text", x: 100, y: 0, height: 20, text: "Però è così", font: "arial", align: "right", max_width: 40 }, { type: "text", x: 0, y: 0, height: 20, text: "O", font: "Arial", thicken: 1 }]);
  assert.ok(Math.abs(a.summary.height - 20) < 0.05 && Math.abs(a.summary.y - 50) < 0.05 && Math.abs(a.summary.x + a.summary.width / 2 - 100) < 0.01);
  assert.ok(Math.abs(b.summary.width - 40) < 0.05 && Math.abs(b.summary.x + b.summary.width - 100) < 0.01);
  assert.equal(c.summary.vectors, 2);
  assert.throws(() => one({ type: "text", x: 0, y: 0, height: 5, text: "a", font: "No Such Font" }), /not installed/);
  assert.ok(draw.listFonts("arial").includes("Arial"));
});
test("what goes outside the material is reported", () => {
  const built = draw.build([{ type: "ellipse", x: 0, y: 50, width: 20 }]);
  assert.equal(draw.describe("1\t0\t100\t100", built).warnings.length, 1);
  assert.match(draw.drawCode({ job_name: "", layer: "A" }, built), /if false then job\.Selection/);
});

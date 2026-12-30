"use strict";
const test = require("node:test"), assert = require("node:assert"), fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const { checkFile } = require("./checkfile.js"), paths = require("./toolpaths.js");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aspire-check-"));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
const check = (text, options) => { const f = path.join(dir, "a.nc"); fs.writeFileSync(f, text); return checkFile(f, options); };
const START = "G21 G90\nG0 Z5\nG0 X0 Y0\n";

test("a ramped cut passes, a straight plunge does not", () => {
  const good = check(START + "G1 Z0 F200\nG1 X40 Z-1\nG1 X0\nG0 Z5\n");
  assert.equal(good.passed, true, good.warnings.join()); assert.equal(good.min_z, -1);
  assert.ok(Math.abs(good.steepest_ramp.degrees - 1.43) < 0.02);
  const bad = check(START + "G1 Z-2 F200\nG1 X40\nG0 Z5\n");
  assert.deepEqual([bad.passed, bad.straight_plunges.count, bad.straight_plunges.deepest, bad.straight_plunges.lines[0]], [false, 1, 2, 4]);
  assert.equal(check(START + "G1 Z-2 F200\nG1 X40\nG0 Z5\n", { allow_plunge: true }).passed, true);
});
test("depth of each pass counts only new material", () => {
  const two = START + "G1 Z0 F200\nG1 X40 Z-1\nG1 X0\nG1 X40 Z-2\nG1 X0\nG0 Z5\n";
  assert.ok(Math.abs(check(two).deepest_pass.depth - 1) < 0.06);
  assert.equal(check(two, { max_per_pass: 1 }).passed, true);
  assert.equal(check(two, { max_per_pass: 0.5 }).passed, false);
  // many short moves must not hide the depth of the groove they cut
  let short = START + "G1 X-1 Z0 F200\n"; for (let i = 0; i <= 200; i++) short += `G1 X${i / 5} Z-3\n`;
  assert.ok(check(short + "G0 Z5\n").deepest_pass.depth > 2.9);
});
test("rapid moves: through material warned, inside a finished groove or straight up allowed", () => {
  const cut = START + "G1 Z0 F200\nG1 X40 Z-1\nG1 X0\n";
  assert.equal(check(cut + "G0 X40\nG0 Z5\n").passed, true);
  const r = check(cut + "G0 Y30\nG0 Z5\n");
  assert.equal(r.rapids_in_material.count, 1); assert.equal(r.passed, false);
});
test("G-code: inches, relative moves, arcs, cycles", () => {
  assert.equal(check("G20\nG0 Z1 X0 Y0\nG1 Z0\nG1 X4 Z-0.1\n").min_z, -2.54);
  assert.equal(check("G21\nG0 X0 Y0 Z5\nG91\nG1 Z-5\nG1 X30 Z-1\nG1 X-30\n").min_z, -1);
  const half = Math.PI * 10 / 1000;
  for (const arc of ["G2 X20 Y0 I10 J0", "G3 X20 Y0 R10", "G90.1\nG2 X20 Y0 I10 J0"])
    assert.ok(Math.abs(check(START + "G1 Z0\n" + arc + "\n").cutting_metres - half - 0.005) < 0.006, arc);
  assert.match(check(START + "G81 X5 Y5 Z-3 R1\n").not_checked[0], /G81/);
  assert.equal(check(START + "G1 Z0\nG1 X#1 Z-1\n").passed, false);
  assert.throws(() => check("hello\n"), /no readable moves/);
});
test("Helios files and zero on the bed", () => {
  const h = "HELIOS-ASPIRE 1\nUTENSILE 1 V90\nPERCORSO Prova\nRAPIDO X0.0 Y0.0 Z5.0\nLINEA X0.0 Y0.0 Z0.0 F200.0\nLINEA X40.0 Y0.0 Z-1.0 F200.0\nANTIORARIO X40.0 Y20.0 Z-1.0 I0.0 J10.0 F200.0\n";
  const r = check(h);
  assert.deepEqual([r.passed, r.format, r.tools[0], r.toolpaths[0]], [true, "Helios", "1 V90", "Prova"]);
  assert.match(check(START + "G0 X0 Y0\nG1 Z18\n").warnings[0], /surface_z/);
  assert.equal(check("G21\nG0 Z25\nG0 X0 Y0\nG1 Z18\n", { surface_z: 20 }).straight_plunges.deepest, 2);
});
const tool = { tool_type: 3, units: 0, diameter: 10, included_angle: 90, name_format: "V90",
  cutting_data: [{ machine: "M", material: "Stone", feed_rate: 200, plunge_rate: 100, rate_units: 1, spindle_speed: 6000, stepdown: 1, stepover: 0.3, length_units: 0 },
    { machine: "M", material: "Wood", feed_rate: 60, plunge_rate: 30, rate_units: 4, spindle_speed: 6000, stepdown: 0.1, stepover: 0.01, length_units: 1 }] };
const base = { job_name: "", kind: "vcarve", name: "Text", material: "Stone" };
test("toolpath requests: values, units and refusals", () => {
  assert.match(paths.createCode(tool, base), /Stepdown = 1, .*FeedRate = 200/);
  assert.match(paths.createCode(tool, { ...base, material: "Wood" }), /Stepdown = 2\.54, .*RateUnits = 4, FeedRate = 60/);
  assert.match(paths.createCode(tool, { ...base, kind: "pocket", depth: 4, ramp: 60 }), /DoRamping = true, RampDistance = 60/);
  assert.match(paths.createCode(tool, { ...base, layers: ['a"\nb'] }), /"a\\034\\010b"/);
  for (const bad of [{ material: undefined }, { material: "Nope" }, { kind: "drill" }, { kind: "pocket" }, { depth: -1 }, { depth: "1" }, { name: "a[b]" },
    { kind: "profile", depth: 1 }, { layers: [] }, { stepdown: 0 }, { stepover: 11 }, { ramp: 10 }])
    assert.throws(() => paths.createCode(tool, { ...base, ...bad }), Error, JSON.stringify(bad));
  assert.throws(() => paths.createCode({ ...tool, tool_type: 6 }, { ...base, kind: "pocket", depth: 1 }), /not supported/);
  assert.throws(() => paths.createCode({ ...tool, tool_type: 1 }, base), /V-bit/);
  assert.match(paths.createCode({ ...tool, tool_type: 5, included_angle: 30, tip_radius: 1 }, base), /Tool\("V90", 5\).*[\s\S]*VBit_Angle = 30, Tip_Radius = 1/);
  assert.match(paths.createCode({ ...tool, tool_type: 4, flat_diameter: 0.5 }, base), /Flat_Diameter = 0\.5/);
});
test("saving never overwrites by itself", () => {
  const f = path.join(dir, "b.nc"); fs.writeFileSync(f, "x");
  assert.throws(() => paths.checkSavePath(f, false), /exists/);
  assert.throws(() => paths.checkSavePath("b.nc", true), /full path/);
  assert.throws(() => paths.checkSavePath(path.join(dir, "no", "b.nc"), true), /folder/);
  paths.checkSavePath(f, true); paths.checkSavePath(path.join(dir, "c.nc"), false);
});

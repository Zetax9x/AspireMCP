"use strict";
// Lua chunks for creating, listing, deleting and saving toolpaths in Aspire 12.5.
const fs = require("node:fs"), path = require("node:path");

// Quotes a JS string as a Lua literal; Lua 5.2 has no \u escapes, so write bytes as \ddd.
const luaStr = (s) => '"' + [...Buffer.from(String(s), "utf8")].map((b) =>
  b >= 32 && b < 127 && b !== 34 && b !== 92 ? String.fromCharCode(b) : "\\" + String(b).padStart(3, "0")).join("") + '"';

// Aspire ignores a misspelled property without an error, so set() reads it first.
const PRELUDE = (job) => `local job = VectricJob()
if not job.Exists then error("no job open", 0) end
if job.Name ~= ${luaStr(job)} then error("the open job is '" .. tostring(job.Name) .. "', nothing done", 0) end
local tm = ToolpathManager()
local function set(o, values)
  for k, v in pairs(values) do
    if o[k] == nil then error("this Aspire version has no property " .. k, 0) end
    o[k] = v
  end
  return o
end
local function named(name)
  local found, pos = {}, tm:GetHeadPosition()
  while pos ~= nil do
    local tp; tp, pos = tm:GetNext(pos)
    if tp.Name == name or tp.Name:sub(1, #name + 1) == name .. "[" then found[#found + 1] = tp end
  end
  return found
end
local function describe(tp)
  local s = tp:Statistics()
  local function n(v) return string.format("%.4f", tonumber(v) or 0) end
  return table.concat({ (tp.Name:gsub("%c", " ")), (tp.Tool.Name:gsub("%c", " ")), n(tp.Tool.ToolDia), tostring(tp.Tool.InMM), n(s.MinimumZ),
    n(s.FeedLength), n(s.PlungeLength), n(s.RapidLength), n(tp:MachiningTime(false)) }, "\\t")
end
`;
const parse = (r) => {
  if (!r.ok) throw new Error(r.output);
  return r.output.split("\n").filter(Boolean).map((l) => {
    const [name, tool, dia, mm, z, feed, plunge, rapid, time] = l.split("\t");
    const minutes = Math.round(Number(time) / 6) / 10;
    return { name, tool, tool_diameter: +dia, tool_units: mm === "true" ? "mm" : "inch", min_z: +z, feed_length: +feed, plunge_length: +plunge, rapid_length: +rapid, estimated_minutes: minutes };
  });
};

const listCode = (job) => PRELUDE(job) + `local out, pos = {}, tm:GetHeadPosition()
while pos ~= nil do local tp; tp, pos = tm:GetNext(pos); out[#out + 1] = describe(tp) end
return table.concat(out, "\\n")`;

const postsCode = `local s, out = ToolpathSaver(), {}
for i = 0, s:GetNumPosts() - 1 do out[#out + 1] = tostring(s:GetPostAtIndex(i).Name) end
return table.concat(out, "\\n")`;

const deleteCode = ({ job_name, name }) => PRELUDE(job_name) + `local found = {}
for _, tp in ipairs(named(${luaStr(name)})) do if tp.Name == ${luaStr(name)} then found[#found + 1] = tp end end
if #found ~= 1 then error("expected one toolpath with this name, found " .. #found, 0) end
if tm:DeleteToolpath(found[1]) == false then error("Aspire did not delete it", 0) end
local out, pos = {}, tm:GetHeadPosition()
while pos ~= nil do local tp; tp, pos = tm:GetNext(pos); out[#out + 1] = describe(tp) end
return table.concat(out, "\\n")`;

const saveCode = ({ job_name, name, post, file }) => PRELUDE(job_name) + `local found = {}
for _, tp in ipairs(named(${luaStr(name)})) do if tp.Name == ${luaStr(name)} then found[#found + 1] = tp end end
if #found ~= 1 then error("expected one toolpath with this name, found " .. #found, 0) end
local saver = ToolpathSaver()
local post = saver:GetPostWithFilename(${luaStr(post)}) or saver:GetPostWithName(${luaStr(post)})
if post == nil then error("Aspire does not offer this post processor; see in_aspire from list_postprocessors", 0) end
saver:AddToolpath(found[1])
if not saver:SaveToolpaths(post, ${luaStr(file)}, false) then error("Aspire could not save the file", 0) end
return describe(found[1])`;

// Ball nose, end mill, radiused end mill, V-bit, engraving, tapered ball nose. The database and VBit_Angle both
// hold the full angle, while Aspire's window shows the side angle, half of it, for the last two.
const TYPES = [0, 1, 2, 3, 4, 5];
// Picks the cutting values of a database tool and converts them to the tool's own units.
function toolValues(tool, { machine, material, stepdown, stepover, feed_rate, plunge_rate, spindle_speed }) {
  if (!TYPES.includes(tool.tool_type)) throw new Error("drills, form tools and special tools are not supported here; create this toolpath in Aspire");
  const ready = tool.cutting_data.filter((c) => c.feed_rate && c.stepdown &&
    (machine === undefined || c.machine === machine) && (material === undefined || c.material === material));
  if (ready.length !== 1) throw new Error((ready.length ? "several cutting settings match" : "no cutting settings match") + "; give machine and material from: " +
    JSON.stringify(tool.cutting_data.filter((c) => c.feed_rate && c.stepdown).map((c) => [c.machine, c.material])));
  const c = ready[0], k = c.length_units === tool.units ? 1 : c.length_units === 1 ? 25.4 : 1 / 25.4;
  const v = { stepdown: stepdown ?? c.stepdown * k, stepover: stepover ?? c.stepover * k, feed_rate: feed_rate ?? c.feed_rate, plunge_rate: plunge_rate ?? c.plunge_rate,
    spindle_speed: spindle_speed ?? c.spindle_speed ?? 0, rate_units: c.rate_units, number: c.tool_number || 1 };
  for (const n of ["stepdown", "stepover", "feed_rate", "plunge_rate"]) if (!(v[n] > 0)) throw new Error(n + " must be above 0");
  if (v.stepover > tool.diameter) throw new Error("stepover is wider than the tool");
  const name = /[{}]/.test(tool.name_format) ? `${["Ball nose", "End mill", "Radiused end mill", "V-bit", "Engraving", "Tapered ball nose"][tool.tool_type]} ${tool.included_angle ? tool.included_angle + " deg " : ""}${tool.diameter}${tool.units ? "in" : "mm"}` : tool.name_format;
  return { ...v, name };
}
const lua = (o) => "{ " + Object.entries(o).filter(([, v]) => v !== undefined && v !== null).map(([k, v]) => `${k} = ${v}`).join(", ") + " }";

function createCode(tool, a) {
  const bad = (m) => { throw new Error(m); };
  const pos = (k, need) => { if (a[k] === undefined && !need) return; if (!(Number.isFinite(a[k]) && a[k] > 0)) bad(k + " must be a number above 0"); };
  const kind = a.kind;
  if (!["pocket", "vcarve", "profile"].includes(kind)) bad("kind must be pocket, vcarve or profile");
  if (!/^[^\x00-\x1f[\]]{1,60}$/.test(a.name || "") || a.name !== a.name.trim()) bad("name must be 1-60 characters, without [ ] or outer spaces");
  pos("depth", kind !== "vcarve"); pos("ramp"); pos("safe_z");
  if (a.start_depth !== undefined && !(a.start_depth >= 0)) bad("start_depth must be 0 or more");
  if (a.layers !== undefined && (!Array.isArray(a.layers) || !a.layers.length)) bad("layers must list at least one layer, or be left out to use the current selection");
  if (kind === "vcarve" && ![3, 4, 5].includes(tool.tool_type)) bad("V-carving needs a V-bit, engraving or tapered ball nose tool");
  if (kind === "vcarve" && a.ramp && !a.depth) bad("ramp in a V-carve works only on a flat bottom: give depth too");
  const side = a.side ?? (kind === "profile" ? bad("a profile needs side: outside, inside or on") : undefined);
  if (kind === "profile" && !["outside", "inside", "on"].includes(side)) bad("side must be outside, inside or on");
  const v = toolValues(tool, a), start = a.start_depth ?? 0, climb = "ProfileParameterData." + (a.direction === "conventional" ? "CONVENTIONAL_DIRECTION" : "CLIMB_DIRECTION");

  return PRELUDE(a.job_name) + `local name = ${luaStr(a.name)}
local old = named(name)
if #old > 0 and not ${a.replace === true} then error("a toolpath with this name exists; use another name or replace=true", 0) end
local picked = 0
${a.layers ? `job.Selection:Clear()
for _, wanted in ipairs({ ${a.layers.map(luaStr).join(", ")} }) do
  local layer, pos = nil, job.LayerManager:GetHeadPosition()
  while pos ~= nil do local l; l, pos = job.LayerManager:GetNext(pos); if l.Name == wanted then layer = l end end
  if not layer then error("layer not found: " .. wanted, 0) end
  local p = layer:GetHeadPosition()
  while p ~= nil do local o; o, p = layer:GetNext(p); job.Selection:Add(o, true, true); picked = picked + 1 end
end
if picked == 0 then error("these layers are empty", 0) end` : `if job.Selection.IsEmpty then error("nothing is selected in Aspire and no layers were given", 0) end`}
local mm = job.InMM and 1 or 1 / 25.4
local tool = set(Tool(${luaStr(v.name)}, ${tool.tool_type}), { InMM = ${tool.units === 0}, ToolDia = ${tool.diameter} })
set(tool, ${lua({ Stepdown: v.stepdown, Stepover: v.stepover, ClearStepover: v.stepover, RateUnits: v.rate_units, FeedRate: v.feed_rate, PlungeRate: v.plunge_rate,
    SpindleSpeed: v.spindle_speed, ToolNumber: v.number, VBit_Angle: tool.included_angle, Tip_Radius: tool.tip_radius || undefined, Flat_Diameter: tool.flat_diameter || undefined })})
local place = ToolpathPosData()
place:SetHomePosition(0, 0, ${a.safe_z ? a.safe_z * 2 : "10 * mm"})
set(place, { SafeZGap = ${a.safe_z ?? "5 * mm"} })
local pocket = set(PocketParameterData(), { StartDepth = ${start}, CutDepth = ${a.depth ?? 1}, CutDirection = ${climb}, Allowance = 0,
  DoRasterClearance = ${a.raster === true}, UseAreaClearTool = false, DoRamping = ${!!a.ramp}${a.ramp ? `, RampDistance = ${a.ramp}` : ""} })
local id
${{
    pocket: `id = tm:CreatePocketingToolpath(name, tool, nil, pocket, place, GeometrySelector(), true, false)`,
    vcarve: `local carve = set(VCarveParameterData(), { StartDepth = ${start}, DoFlatBottom = ${!!a.depth}${a.depth ? `, FlatDepth = ${a.depth}` : ""} })
id = tm:CreateVCarvingToolpath(name, tool, nil, carve, pocket, place, GeometrySelector(), true, false)`,
    profile: `local cut = set(ProfileParameterData(), { StartDepth = ${start}, CutDepth = ${a.depth}, CutDirection = ${climb}, Allowance = 0, UseTabs = false,
  ProfileSide = ProfileParameterData.PROFILE_${String(side).toUpperCase()} })
local ramp = set(RampingData(), { DoRamping = ${!!a.ramp}${a.ramp ? `, RampType = RampingData.RAMP_ZIG_ZAG, RampDistance = ${a.ramp}` : ""} })
local lead = set(LeadInOutData(), { DoLeadIn = false, DoLeadOut = false })
id = tm:CreateProfilingToolpath(name, tool, cut, ramp, lead, place, GeometrySelector(), true, false)`,
  }[kind]}
${a.layers ? "job.Selection:Clear()\n" : ""}if id == nil then error("Aspire did not create the toolpath: check that the vectors are closed and wide enough for the tool", 0) end
for _, tp in ipairs(old) do tm:DeleteToolpath(tp) end
job:Refresh2DView()
local out = {}
for _, tp in ipairs(named(name)) do out[#out + 1] = describe(tp) end
return table.concat(out, "\\n")`;
}

function checkSavePath(file, overwrite) {
  if (!path.isAbsolute(file)) throw new Error("give the full path of the file");
  if (!fs.existsSync(path.dirname(file))) throw new Error("this folder does not exist: " + path.dirname(file));
  if (fs.existsSync(file) && !overwrite) throw new Error("the file exists; use another name, or overwrite=true if the user agreed");
}
module.exports = { PRELUDE, luaStr, postsCode, listCode, createCode, deleteCode, saveCode, parse, checkSavePath };

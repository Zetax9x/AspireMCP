"use strict";
// Aspire MCP server for Aspire 12.5: stdio, plain Node, no dependencies.
const readline = require("node:readline");
const { Bridge } = require("./bridge.js");
const files = require("./files.js");
const { editTool, renameTools, organizeTools, FIELDS } = require("./toolwrite.js");
const { luaStr, ...paths } = require("./toolpaths.js");
const { checkFile } = require("./checkfile.js");
const draw = require("./draw.js");

const bridge = new Bridge({ port: Number(process.env.ASPIRE_MCP_PORT || 8765) });

const JOB_INFO = `local job = VectricJob()
if not job.Exists then return "no job open" end
local out = {}
for _, k in ipairs({ "Name", "InMM", "XLength", "YLength" }) do
  local ok, v = pcall(function() return job[k] end)
  out[#out + 1] = k .. "=" .. tostring(ok and v)
end
local lm = job.LayerManager
local pos = lm:GetHeadPosition()
while pos ~= nil do
  local layer; layer, pos = lm:GetNext(pos)
  local n, p = 0, layer:GetHeadPosition()
  while p ~= nil do local o; o, p = layer:GetNext(p); n = n + 1 end
  out[#out + 1] = "layer " .. tostring(layer.Name) .. ": " .. n .. " objects"
end
return table.concat(out, "\\n")`;
const importCode = (file, job) => `local job = VectricJob()
if not job.Exists then error("no job open") end
if tostring(job.Name) ~= ${luaStr(job)} then error("the open job is '" .. tostring(job.Name) .. "', nothing imported") end
local r = job:ImportDxfDwg(${luaStr(file)})
job:Refresh2DView()
return tostring(r)`;

const str = (description) => ({ type: "string", description });
const num = (description) => ({ type: "number", description });
const JOB = str("Expected Name from job_info; empty string for a never-saved job");
const CHECK = { max_per_pass: num("Warn if one pass removes more than this many mm"), surface_z: num("Z of the material's top in the file, in mm; default 0. Set it if Z zero is on the machine bed"),
  allow_plunge: { type: "boolean", description: "True only if the cutter can plunge straight down" } };
const RO = { readOnlyHint: true };
const tools = {
  aspire_connect: {
    description: "Open the link to Aspire and wait for the user to click Gadget > mcp_bridge in Aspire 12.5. Tell the user to click BEFORE calling this. One click must be enough for the whole job: prepare everything first, then do all the steps on the same link. Aspire's window is frozen while linked, so always call aspire_release yourself as the last step, before you reply to the user, also when something failed or you need to ask them a question. As a safety net the link closes after 15 idle minutes.",
    props: { wait_seconds: num("How long to wait for the click (default 60, max 300). The link stays open for a later click."),
      stay_minutes: num("Idle minutes before the link closes by itself (default 15, max 480). Longer only if the user asked for it") },
    run: async (a) => {
      const ok = await bridge.connect(Math.min(Math.max(a.wait_seconds ?? 60, 1), 300) * 1000,
        Math.min(Math.max(a.stay_minutes ?? (bridge.connected ? bridge.idleMs / 60_000 : 15), 1), 480) * 60_000);
      return { ...bridge.status(), closes_after_idle_minutes: bridge.idleMs / 60_000, hint: ok ? "Check job_info before changing anything. When the job is done, call aspire_release before you reply." : "No click yet. Still listening; ask the user, then call again." };
    },
  },
  aspire_status: { description: "Whether Aspire is linked right now.", ro: true, run: () => bridge.status() },
  aspire_release: {
    description: "Close the link and give Aspire's window back to the user.",
    run: () => { bridge.release(); return bridge.status(); },
  },
  job_info: { description: "Open job: name (empty if never saved), size, layers and object counts.", ro: true, run: () => bridge.run(JOB_INFO) },
  run_lua: {
    description: "Run a Lua 5.2 chunk inside Aspire; use `return x` for output. Can change or save the open job, so check job_info first and never touch a real job unless the user asked for that job.",
    props: { code: str("Lua source"), timeout_seconds: num("Default 60, max 600") }, need: ["code"],
    run: (a) => bridge.run(a.code, Math.min(Math.max(a.timeout_seconds ?? 60, 1), 600) * 1000),
  },
  import_vectors: {
    description: "Import a DXF/DWG file into the open job. Refuses if the open job's name is not job_name.",
    props: { path: str("Full Windows path"), job_name: str("Expected Name from job_info; empty string for a never-saved job") }, need: ["path", "job_name"],
    run: (a) => bridge.run(importCode(a.path, a.job_name)),
  },
  draw: {
    description: "Draw shapes and text as vectors on one layer of the open job; the layer is created if missing. Lengths are in job units, x to the right and y up from the bottom left corner of the material. Returns the real size and place of each shape: use it to check spacing. Existing toolpaths do not follow changed vectors: create them again with replace.",
    props: { job_name: JOB, layer: str("Layer name"), replace: { type: "boolean", description: "Remove every vector already on this layer first; only if the user agreed" },
      shapes: { type: "array", items: { type: "object", required: ["type"], properties: {
        type: { type: "string", enum: ["rectangle", "ellipse", "polyline", "text"] },
        x: num("rectangle: left side. ellipse: centre. text: the point align refers to"), y: num("rectangle: bottom side. ellipse: centre. text: baseline"),
        width: num("rectangle and ellipse; an ellipse without height is a circle"), height: num("rectangle and ellipse: height. text: height of a capital H"),
        radius: num("rectangle and polyline: rounds every corner. For an inside corner use at least the cutter's radius"),
        points: { type: "array", items: { type: "array", items: { type: "number" } }, description: "polyline: [[x,y],...], without repeating the first point" }, closed: { type: "boolean", description: "polyline: default true" },
        text: str("One line"), font: str("Exact name from list_fonts"), bold: { type: "boolean" }, italic: { type: "boolean" }, align: { type: "string", enum: ["left", "center", "right"] },
        max_width: num("text: shrink it to fit this width"), thicken: num("text: total width added to the strokes, for thin fonts") } } } },
    need: ["job_name", "layer"],
    run: async (a) => {
      const built = draw.build(a.shapes), r = await bridge.run(draw.drawCode(a, built));
      if (!r.ok) throw new Error(r.output);
      return draw.describe(r.output, built);
    },
  },
  list_fonts: { description: "Fonts installed in Windows, for text in draw.", ro: true, props: { query: str("Optional filter") }, run: (a) => draw.listFonts(a.query) },
  list_toolpaths: {
    description: "Toolpaths of the open job: tool, lowest Z, lengths and estimated time. Lengths are in job units.", ro: true,
    props: { job_name: JOB }, need: ["job_name"], run: async (a) => paths.parse(await bridge.run(paths.listCode(a.job_name))),
  },
  create_toolpath: {
    description: "Create a pocket, V-carve or profile toolpath in the open job from closed or open vectors, using a tool from Aspire's database. Lengths are in job units, stepdown and stepover in the tool's units. Ask the user which tool and depth to use. If the cutter cannot plunge at its centre, give ramp. Then save the file and check it: Aspire can leave out a ramp without saying so.",
    props: { job_name: JOB, kind: { type: "string", enum: ["pocket", "vcarve", "profile"] }, name: str("Toolpath name"),
      layers: { type: "array", items: { type: "string" }, description: "Layers whose vectors to use; leave out to use what the user selected" },
      tool_id: str("tool_id from list_tools"), machine: str("Needed only if the tool has several settings"), material: str("Needed only if the tool has several settings"),
      depth: num("Cut depth. For vcarve: flat bottom depth, leave out for full depth"), start_depth: num("Default 0"),
      side: { type: "string", enum: ["outside", "inside", "on"], description: "Profile only" }, ramp: num("Ramp length for entering the material"),
      stepdown: num("Default: the tool's"), stepover: num("Default: the tool's"), feed_rate: num("Default: the tool's, in its units"), plunge_rate: num("Default: the tool's"), spindle_speed: num("Default: the tool's"),
      direction: { type: "string", enum: ["climb", "conventional"], description: "Default climb" }, raster: { type: "boolean", description: "Pocket in parallel lines instead of offsets" },
      safe_z: num("Height above the material for rapid moves, default 5 mm"), replace: { type: "boolean", description: "Replace the toolpath with this name; the old one is lost, so the user must agree" } },
    need: ["job_name", "kind", "name", "tool_id"],
    run: async (a) => {
      const tool = files.listTools().find((t) => t.tool_id === a.tool_id);
      if (!tool) throw new Error("tool not found: " + a.tool_id);
      return paths.parse(await bridge.run(paths.createCode(tool, a), 300_000));
    },
  },
  delete_toolpath: {
    description: "Delete one toolpath from the open job, only after the user agreed. Returns those left.",
    props: { job_name: JOB, name: str("Exact name from list_toolpaths") }, need: ["job_name", "name"], run: async (a) => paths.parse(await bridge.run(paths.deleteCode(a))),
  },
  save_toolpath: {
    description: "Save one toolpath as a machine file with a chosen post processor, then check the file as check_machine_file does. Show the warnings to the user.",
    props: { job_name: JOB, name: str("Exact name from list_toolpaths"), post: str("File name or in_aspire name from list_postprocessors"), path: str("Full Windows path of the new file"),
      overwrite: { type: "boolean", description: "Default false" }, ...CHECK }, need: ["job_name", "name", "post", "path"],
    run: async (a) => {
      paths.checkSavePath(a.path, a.overwrite === true);
      const [toolpath] = paths.parse(await bridge.run(paths.saveCode({ ...a, file: a.path }), 300_000));
      let check;
      try { check = checkFile(a.path, a); } catch (e) { check = { passed: false, warnings: ["the file was saved but could not be checked: " + e.message] }; }
      return { saved: a.path, toolpath, check };
    },
  },
  check_machine_file: {
    description: "Check a G-code or Helios .hel file, without Aspire: rapid moves through material, straight plunges, depth of each pass, ramp angle. Tell the user what was and was not checked.", ro: true,
    props: { path: str("Full Windows path"), ...CHECK }, need: ["path"], run: (a) => checkFile(a.path, a),
  },
  list_tools: {
    description: "Cutting tools in Aspire's tool database, with feeds per machine and material. Unit and type codes are raw database values.", ro: true,
    props: { query: str("Optional text filter, e.g. a group, machine or material name") }, run: (a) => files.listTools(a.query),
  },
  edit_tool: {
    description: "Permanently change cutting values of one tool in Aspire's database. Call first without apply to preview from/to values, show them to the user, and set apply=true only after the user agreed to exactly those values. Aspire must be closed to apply. A dated backup is kept next to the database. Values use the units already stored for that tool.",
    props: { tool_id: str("tool_id from list_tools"), machine: { type: ["string", "null"], description: "Machine name exactly as in cutting_data, or null" }, material: { type: ["string", "null"], description: "Material name exactly as in cutting_data, or null" },
      changes: { type: "object", properties: Object.fromEntries(FIELDS.map((f) => [f, { type: "number" }])), additionalProperties: false }, apply: { type: "boolean", description: "Default false: preview only" } },
    need: ["tool_id"],
    run: (a) => editTool({ file: files.TOOL_DB, tool_id: a.tool_id, machine: a.machine, material: a.material, changes: a.changes, apply: a.apply === true }),
  },
  rename_tools: {
    description: "Permanently rename tools in Aspire's database. Call first without apply for a preview, show it to the user, and set apply=true only after the user agreed to those names. Aspire must be closed to apply. A dated backup is kept.",
    props: { renames: { type: "array", items: { type: "object", properties: { tool_id: str("tool_id from list_tools"), name: str("New name") }, required: ["tool_id", "name"] } }, apply: { type: "boolean", description: "Default false: preview only" } },
    run: (a) => renameTools({ file: files.TOOL_DB, renames: a.renames, apply: a.apply === true }),
  },
  organize_tools: {
    description: "Permanently rearrange one top-level tool group into ordered subgroups and name its tools. Every tool of the group must be listed once. Same rules as rename_tools: preview, user agreement, Aspire closed, backup kept.",
    props: { group: str("Top-level group name"), layout: { type: "array", items: { type: "object", properties: { name: str("Subgroup name"), tools: { type: "array", items: { type: "object", properties: { tool_id: str("tool_id"), name: str("Tool name") }, required: ["tool_id", "name"] } } }, required: ["name", "tools"] } }, apply: { type: "boolean", description: "Default false: preview only" } }, need: ["group"],
    run: (a) => organizeTools({ file: files.TOOL_DB, group: a.group, layout: a.layout, apply: a.apply === true }),
  },
  list_postprocessors: {
    description: "Installed post processor files (My_PostP holds the user's own). While Aspire is linked, in_aspire lists the names it offers, which also work in save_toolpath.", ro: true,
    props: { query: str("Optional filter, e.g. a machine name") },
    run: async ({ query = "" }) => {
      const q = query.toLowerCase(), hit = (n) => n.toLowerCase().includes(q), out = { files: files.listPosts().filter((p) => hit(p.name)) };
      if (!bridge.connected) return out;
      const r = await bridge.run(paths.postsCode);
      if (!r.ok) throw new Error(r.output);
      return { ...out, in_aspire: r.output.split("\n").filter(hit) };
    },
  },
  read_postprocessor: { description: "Text of one post processor file.", ro: true, props: { name: str("File name") }, need: ["name"], run: (a) => files.readPost(a.name) },
  list_clipart: { description: "Clipart files matching a text.", ro: true, props: { query: str("Optional filter"), limit: num("Default 100") }, run: (a) => files.listClipart(a.query, a.limit) },
  search_lua_api: { description: "Search Aspire's Lua class and method names. Heuristic list recovered from Aspire 8.5; it can be wrong or incomplete.", ro: true, props: { query: str("Text") }, need: ["query"], run: (a) => files.searchApi(a.query) },
};

async function call({ name, arguments: args = {} }) {
  const tool = Object.hasOwn(tools, name) && tools[name];
  const reply = (v, isError = false) => ({ content: [{ type: "text", text: typeof v === "string" ? v : JSON.stringify(v, null, 1) }], isError });
  if (!tool) return reply("unknown tool: " + name, true);
  const missing = (tool.need || []).filter((k) => typeof args[k] !== "string");
  if (missing.length) return reply("missing: " + missing.join(", "), true);
  try {
    const r = await tool.run(args);
    return r && typeof r.ok === "boolean" ? reply(r.output || "(no output)", !r.ok) : reply(r);
  } catch (e) { return reply(e.code === "EADDRINUSE" ? "Another Claude session is already linked to Aspire; release it there first." : String(e.message || e), true); }
}
const methods = {
  initialize: (p) => ({ protocolVersion: p?.protocolVersion || "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "aspire", version: "0.5.1" },
    instructions: "Aspire is frozen while linked. Do the whole job on one link, then always call aspire_release before you reply to the user." }),
  ping: () => ({}),
  "tools/list": () => ({ tools: Object.entries(tools).map(([name, t]) => ({
    name, description: t.description, inputSchema: { type: "object", properties: t.props || {}, required: t.need || [] },
    ...(t.ro && { annotations: RO }) })) }),
  "tools/call": call,
};
const send = (m) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...m }) + "\n");
const rl = readline.createInterface({ input: process.stdin });
rl.on("line", async (line) => {
  if (!line.trim()) return;
  let m;
  try { m = JSON.parse(line); } catch { send({ id: null, error: { code: -32700, message: "parse error" } }); return; }
  if (m.id === undefined || !m.method) return; // notification
  if (!Object.hasOwn(methods, m.method)) { send({ id: m.id, error: { code: -32601, message: "method not found" } }); return; }
  try { send({ id: m.id, result: await methods[m.method](m.params) }); }
  catch (e) { send({ id: m.id, error: { code: -32603, message: String(e.message || e) } }); }
});
rl.on("close", () => { bridge.release(); process.exit(0); });

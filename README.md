# Aspire MCP

**Let an AI assistant work inside Vectric Aspire: read the open job, draw vectors, create toolpaths and manage your cutting tools.**

🇮🇹 [Leggi in italiano](README.it.md) · 🤖 [Install instructions for an AI assistant](INSTALL_FOR_AI.md)

This is a fork of [NicoMancinelli/AspireMCP](https://github.com/NicoMancinelli/AspireMCP), who had the idea and wrote the original Python server and gadget. The fork makes the live link work on **Aspire 12.5**, adds a **server that needs only Node.js**, and records what was really tested.

> Unofficial. Not affiliated with Vectric. You need your own licensed copy of Aspire. This repository contains no Vectric software.

## What this fork adds

| | Original | This fork |
|---|---|---|
| Live link on Aspire 12.5 | Not tested, and `loadstring` is missing in Lua 5.2 | Works: gadget fixed and used to build a complete job |
| Runtime | Python with `uv` | Node.js, no packages to install (Python version still included) |
| Drawing | Only by writing Lua, or DXF import | Ready shapes, and text with any Windows font |
| Toolpaths | Only by writing Lua | Ready commands for pocket, V-carve and profile, with ramp entry |
| Machine files | | Saved with any of Aspire's post processors, then checked for risky moves |
| Cutting tools | Reads the database | Also edits feeds and speeds, renames and groups tools |
| Safety | | Preview first, dated backup, refuses to write while Aspire is open |
| Several AI sessions open | The port is busy all the time | The port is open only while linked, and closes after 5 idle minutes unless you ask for longer |
| If a command hangs | Aspire can stay frozen | On timeout the link closes and Aspire is released |

## How it works

```mermaid
flowchart LR
  A[AI assistant] -->|MCP over stdio| B[node/server.js]
  B -->|Lua over 127.0.0.1:8765| C[mcp_bridge gadget]
  C --> D[Aspire 12.5]
  B -->|files on disk| E[Tool database, post processors, clipart]
```

The gadget runs inside Aspire, connects to the server on your own PC and executes the Lua code it receives. **Aspire's window is frozen while the link is open.** That is normal: it is released when the assistant finishes.

## Install

You need Windows, Aspire 12.5, [Node.js](https://nodejs.org) 22.13 or later, and an MCP client such as Claude Code or Claude Desktop.

**1. Get the files**

```powershell
git clone https://github.com/Zetax9x/AspireMCP C:\AspireMCP
```

**2. Copy the gadget into Aspire's Gadgets folder**, then restart Aspire

```powershell
Copy-Item C:\AspireMCP\aspire_mcp\gadgets\mcp_bridge.lua "C:\Users\Public\Documents\Vectric Files\Gadgets\Aspire V12.5\"
```

**3. Register the server**

Claude Code:

```powershell
claude mcp add aspire -s user -- node C:\AspireMCP\node\server.js
```

Claude Desktop and other clients:

```json
{
  "mcpServers": {
    "aspire": { "command": "node", "args": ["C:\\AspireMCP\\node\\server.js"] }
  }
}
```

## First use

1. Open an **empty test job** in Aspire, not a real one.
2. Ask the assistant: *"Connect to Aspire and tell me about the open job."*
3. When it is waiting, click **Gadgets > mcp_bridge** in Aspire.
4. Ask it to release Aspire when you are done.

**One click for a long job:** say *"stay connected for 2 hours"*. The assistant then works without further clicks, for up to 8 hours of waiting between commands. Aspire stays frozen all that time, so save first. To get it back, ask the assistant to release Aspire, or close its session.

If the gadget says it cannot connect, nothing was listening yet: ask the assistant to connect first, then click again.

## Tools

| Tool | What it does | Needs the link |
|---|---|:-:|
| `aspire_connect`, `aspire_status`, `aspire_release` | Open, check and close the link | |
| `job_info` | Name, size, layers and object counts of the open job | ✓ |
| `run_lua` | Runs any other Lua inside Aspire | ✓ |
| `import_vectors` | Imports a DXF or DWG, only if the open job is the expected one | ✓ |
| `draw` | Rectangles, circles, ovals, free shapes and text on a layer | ✓ |
| `list_fonts` | Fonts installed in Windows | |
| `create_toolpath` | Pocket, V-carve or profile toolpath with a tool from your database | ✓ |
| `list_toolpaths`, `delete_toolpath` | Lists toolpaths with depth and time, deletes one | ✓ |
| `save_toolpath` | Saves a machine file with the post processor you choose, then checks it | ✓ |
| `check_machine_file` | Checks a G-code or Helios `.hel` file for risky moves | |
| `list_tools` | Lists cutting tools with feeds and speeds | |
| `edit_tool` | Changes feed, plunge, spindle speed, stepdown or stepover | |
| `rename_tools`, `organize_tools` | Renames tools and arranges them in groups | |
| `list_postprocessors`, `read_postprocessor` | Finds and reads post processors | Only for Aspire's full list |
| `list_clipart` | Finds clipart files | |
| `search_lua_api` | Searches Aspire's Lua class and method names | |

### Drawing

Example: *"On the layer Text, write Maria Rossi in Edwardian Script, 24 mm high, centred at 200, 95."*

- Lengths are in job units, from the bottom left corner of the material.
- Corners of rectangles and free shapes can be rounded, inside corners too, so the drawing can match the cutter.
- Text height is the height of a capital H. Text can shrink to a maximum width, and thin fonts can be thickened.
- Letters that touch are joined, so they do not get cut twice.
- The answer gives the real size and place of each shape, and warns if something goes outside the material.

### Toolpaths

Example: *"Pocket the layer Background 4 mm deep with my 11 mm cutter. It cannot plunge, so use a 60 mm ramp. Save it for my machine and check it."*

`create_toolpath` works with ball nose, end mill, radiused end mill, V-bit, engraving and tapered ball nose tools. Drills, form tools and special tools are not supported. If Aspire does not know an option, the command stops instead of ignoring it.

### The machine file check

`check_machine_file` follows the tool's centre line and reports:

- rapid moves through material that has not been cut yet
- straight plunges into material, for cutters that cannot cut at their centre
- how much new material each pass removes, compared with a limit you give
- the steepest ramp

It reads G-code in mm or inches, absolute or relative, with arcs. Drilling cycles, subprograms, variables and rotary axes are listed as not checked. **It does not know your clamps, your machine or the shape of the cutter**, so a clean result does not replace the 3D preview. If your Z zero is on the machine bed, give `surface_z`.

## Safety

- **Always check toolpaths yourself before cutting.** Look at the 3D preview and at the machine file. An AI can get depths, feeds and entry moves wrong.
- `run_lua` can do anything a gadget can, including changing or saving the open job. Save your work first.
- The link accepts connections only from your own PC (`127.0.0.1`), but it has no password: any program on the PC could use it while it is open.
- `edit_tool`, `rename_tools` and `organize_tools` show a preview and write only when told to apply. They work on a copy, check that nothing else changed, and keep a backup next to the database. To go back, close Aspire and copy the backup over `tools.vtdb`.

## What was tested

Tested on Windows 11 with Aspire 12.5.0.4 and Node.js 26:

| | Result |
|---|---|
| Gadget loads LuaSocket and connects | ✅ Lua 5.2, LuaSocket 3.0-rc1 |
| Job info, DXF import | ✅ |
| Shapes, text and layers with `draw` | ✅ with the origin at the bottom left corner |
| Angle of V-bit, engraving and tapered ball nose tools | ✅ depth measured on a test groove |
| Creating, replacing, listing and deleting pocket, V-carve and profile toolpaths | ✅ in a job in mm |
| Ramp entry | ✅ present in the saved files |
| Saving machine files | ✅ G-code in mm and inches, and Helios |
| File check | ✅ same result for the same toolpath saved as G-code and as Helios |
| Editing, renaming and grouping tools | ✅ checked again inside Aspire |
| Releasing Aspire after use, timeout or lost link | ✅ release in Aspire, the rest in automatic tests |
| Jobs in inches, or with the origin elsewhere | ❔ not tested |
| Python server with the fixed gadget | ❔ not tested |
| Aspire versions other than 12.5, VCarve | ❔ not tested |

### Notes for writing Lua on Aspire 12.5

- Setting a property that does not exist gives **no error**, it is silently ignored. A radiused end mill needs `Tip_Radius`; with `TipRadius` the toolpath is simply not created.
- `VBit_Angle` is the full angle for engraving and tapered ball nose tools too, while Aspire's tool window shows the side angle, which is half.
- `loadstring` does not exist, use `load`.
- Reading a missing constant, such as `RampingData.RAMP_SMOOTH`, stops with an error. The ramp types are `RAMP_LINEAR`, `RAMP_ZIG_ZAG` and `RAMP_SPIRAL`.
- `ToolpathSaver:GetPostWithFilename` finds only some files; `GetPostWithName` takes the names Aspire shows in its own list.
- Pocket ramps (`DoRamping`, `RampDistance`) worked for the clearing tool, but in our test the second, smaller tool still plunged straight down. Check the saved file if your cutter cannot plunge.
- `search_lua_api` uses a list recovered from Aspire 8.5. Treat it as a hint.

## Settings

All are optional environment variables.

| Variable | Default | Use |
|---|---|---|
| `ASPIRE_VERSION` | `12.5` | Version used to find the data folder |
| `ASPIRE_DATA_DIR` | `C:\ProgramData\Vectric\Aspire\V12.5` | Folder with `ToolDatabase` and `PostP` |
| `ASPIRE_MCP_PORT` | `8765` | Port of the link; change `g_port` in the gadget too |

## Development

```powershell
cd node
npm test
```

The 23 tests cover the link, the MCP protocol, drawing and text, the tool database edits, the toolpath requests and the machine file check. They use a small invented database, so Aspire is not needed. Text and process checks run only on Windows.

- `node/`: the Node server. `bridge.js` is the link, `files.js` reads Aspire's files, `toolwrite.js` edits the tool database, `toolpaths.js` writes the Lua for toolpaths, `draw.js` and `text.ps1` make shapes and text, `checkfile.js` checks machine files.
- `aspire_mcp/gadgets/mcp_bridge.lua`: the gadget, shared by both servers.
- `aspire_mcp/`: the original Python server, unchanged. See [INSTALL_FOR_AI.md](INSTALL_FOR_AI.md) to install it.

## Credits and license

Original project by [Nico Mancinelli](https://github.com/NicoMancinelli/AspireMCP). Aspire 12.5 support, Node server and tests by [Zetax9x](https://github.com/Zetax9x), developed with the help of Claude.

The original project does not state a license, so this fork cannot grant one for the original code. Ask its author before reusing or redistributing it.

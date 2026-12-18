# PocketSculpt for Claude

PocketSculpt as a command-line tool, so Claude (in any session that can run code) can sculpt a rigged
character's face and hand back a game-ready GLB.

It runs the real PocketSculpt app in a hidden browser — the same brushes, symmetry, undo, subdivision and
normal-map baker as the phone app — and keeps it open between commands.

**What it never touches:** the GLB you save is your original file with only the vertex positions (and
normals) changed, plus a normal map if you baked detail. Rig, skin weights, every animation, materials,
textures and node names stay exactly as they were, so the character drops back into Unity, Unreal or
Blender.

## Set up (once per session)

```bash
git clone --depth 1 https://github.com/Down2space/pocketsculpt
cd pocketsculpt/claude-tool && npm install
node ps.mjs help
```

Needs Node 18+ and Playwright with Chromium (`npm i -g playwright && npx playwright install chromium`
if the session doesn't already have it).

## A typical face pass

```bash
node ps.mjs open ~/hero.glb
node ps.mjs render --view front --focus face --marks --out front.png   # look, with landmarks labelled
node ps.mjs landmarks                                                  # the points, in model units
node ps.mjs scale --at nose_tip --factor 1.1                           # a bit more nose
node ps.mjs move --at jaw_l --by 0.006,0,0                             # wider jaw (mirrored to jaw_r)
node ps.mjs stroke clay --at cheekbone_l --strength 0.7 --passes 2     # higher cheekbones
node ps.mjs compare --ref ref.jpg --view front --focus face            # side by side with a reference
node ps.mjs detail start                                               # finer copy of the face
node ps.mjs texture ridges --at forehead --radius 0.04 --amount 0.0005 --scale 0.006
node ps.mjs stroke crease --points "0.012,1.648,0.15;0.006,1.636,0.153" --radius 0.003
node ps.mjs detail bake                                                # into a normal map
node ps.mjs pose --clip 0 --frame 30 --view three-quarter              # check it moving with the rig
node ps.mjs save ~/hero_sculpted.glb
node ps.mjs save ~/hero_sculpted.psproj                                # to keep sculpting on the phone
```

Every command answers in plain text; images go to the path you give with `--out` (or `./.pocketsculpt`).
`node ps.mjs help` lists every command and option.

## Notes

- Units are the model's own (glTF: metres, +Y up). `landmarks` tells you which way the face points
  (read from the rig's feet when there is one) and that `_l` is the character's left.
- Mirror X is on unless you pass `--no-mirror`. The mirror line is found from the body itself.
- `move`, `scale`, `rotate` and `texture` measure along the surface, so a lip or eyelid moves without
  the one beside it.
- Pores and fine wrinkles need `detail start`: they bake into a normal map, so the game mesh keeps
  its vertex count and the rig and weights still fit. The detail copy is the face only by default.
- Opens `.glb` / `.gltf`. For FBX, open it in the PocketSculpt app and export GLB, or convert in Blender.
- The browser stays up between commands and stops after an hour without use; `node ps.mjs close`
  stops it now. If it stops mid-job, the next command reopens the file with the shape you had.

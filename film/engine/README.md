# Engine: short usage note

    node film/render.mjs --still 60,61.5,62-66/0.5 --sheet /path/x.jpg   contact sheet (4 columns of 480 px; --cols 3 --cw 640 for larger)
    node film/render.mjs --still 63.2 --out /path/x.jpg [--q 12]          one frame, 1920x1080 (several times: x-63.2.jpg ...); --q = sub-frames, default 6
    node film/render.mjs --from 59.5 --to 70 --preview [--out x.mp4]      960x540, 30 fps, 4 sub-frames
    node film/render.mjs --final [--from --to] [--only id,id] [--sub 10]  one mp4 per scene in demo/.ad/film3d/seg/
    node film/render.mjs --assemble | --cues | --list
    node film/render.mjs --phone [--out x.mp4]                           the app's screen alone, 540x1104, for the phones that follow the film (demo/.ad/receipts-film-phone.mp4)
    --scenes app.js    load only this file from film/scenes/ (app.js is the only one now); --scenes test = engine/test.js, examples of every object
    --rate 8           megabits per second of the video (12 for --final, 1.2 for --phone): smaller files
    --force            --final although the disk has too little free space for the segments and the film

Units: 1 = 10 cm. Surface y = 0. fov is vertical, in degrees. Every value you set must follow from t alone; update() runs about 10 times per frame, so make nothing new in it.
f.cam and f.light start from the defaults at every update: set them every time.

- The shutter is open from t to t + half a frame. A hard change inside a scene must sit on a multiple of 1/60 s (every half second does), then it is clean.
- f.cam({pos, look, fov, focus, aperture, roll}): focus = distance or a point. aperture = lens radius in units: about 0.02 to 0.06 for a phone seen from 3, 0.004 to 0.012 for a macro from 0.5. More than ~8 % of the
  frame height of blur is cut off.
- f.light({mood, key, fill, rim, keyPos, sweep, sweepGain, exposure, bg:[top, bottom], floorColor, gloss, rough, shadow, soft, pool:[x,y,z], poolR, poolK, bloom, vignette, sat, master, fade, fadeColor, floor, glows:[{pos,r,color,k}]})
  sweep 0..1 moves a tall strip light from left to right through all reflections: animate it in every shot with glass, metal or solid type. master 0..1 dims the whole room (screens and cards stay lit),
  fade 0..1 goes to fadeColor (default black). gloss 0..1 = mirror in the floor, rough = its blur, floor 0 = no surface (only backdrop). mood can be the result of f.mixMood("later", "tension", k).
- f.phone({screen, screenB, screens: [all others you will switch to]}): origin in its middle, 0.75 x 1.56 x 0.083, the display looks to +z. .setScreen(name, {scroll, next, nextScroll, mix, slide}), .tap(x, y, k),
  .bright, .gray 0..1 (takes the colour out), .reflect, .at(x, y) = a place on the 390 x 844 display in the phone's own coordinates (phone.localToWorld(phone.at(...)) after f.group.updateMatrixWorld(true)).
  .setVideo(video, {x, y, w, h, r}) puts a film on the display (w 0 = off).
- f.card(name, {w, thick, round, edge, bright, lit}): origin in its middle, .size [w, h], .bright. f.photo(id, {w, h, round, view:[x, y, zoom]}), .setView(x, y, zoom). id = "S03", "workout" or a capture.
- f.text3d(text, {size = height of the capitals, depth, color, metal, roughness, glow, align}): stands on y = 0, .setText(), .letters[], .width, .material. f.label(text, {size = height of the capitals, weight, italic, color, align}):
  flat, the middle of the capitals at the origin, .setText(), .opacity, .width. A label on a card or column: 0.003 in front of it.
- f.heading({text, sub, side, size = 84 px, pos: "bottom" | "top" | "middle", width, color, scrim}), .show(kIn, kOut): about 0.9 s in, 0.5 s out. White on the dark moods, color "#10241a" on "resolve".
  Behind a white heading the picture gets up to 30 % darker (scrim: 0 = off).
- f.bars({values, avatars: [ids], me: 2}): 13 columns, 0.82 apart, 0.1 high per point, ours = index 2 (green). .set(values, {x: [places], z: [], lift: [], show: [0..1 chips], numbers: 0..1}), .x(i) = the middle of place i,
  .top(i) = Vector3, .chip(i), .glow(i, k, color), .paint(i, color).
- f.paper({w, lines, texture, mode: "print" | "unroll", glow}): lines {logo:true} {rule:1} {gap: 40} {l, r, bold, size} {l, big:true, align}; "print" rises out of a slot at y = 0 and curls back; "unroll" hangs from y = 0 and rolls
  open downwards. .print(k), .curl(k), .drop(k) (print mode: falls forward and lies on the surface), .length, .w.
- f.logo({size, word, color}) = solid icon and word. f.solid({w, h, thick, round, color, metal, roughness, glow}) = rounded slab. f.avatar(id) -> {tex, color}. f.video(name, {fps}) = frames in film3d/video/<name>/*.jpg.
  f.draw(w, h, (ctx, w, h) => ..., ) -> texture. f.dust(amount, {box, at}). f.THREE. Lit materials you make yourself (MeshStandard/Physical) reflect the studio without an environment map.
- --seg <folder> puts the segments somewhere else (for trials; the real ones are in demo/.ad/film3d/seg/). --assemble takes one segment for every scene in the scene files,
  ignores others, says which are missing (--partial joins anyway) and which are older than their scene file.

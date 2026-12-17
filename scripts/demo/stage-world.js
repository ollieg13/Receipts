/* The film's 3D WORLD (served at /__stage/world.js, re-read on every request; loaded after the player, before ad.js).
   One WebGL2 canvas behind the live phones, and the phones themselves as real objects in the same space: a studio with a concrete
   wall, light that falls into it through a window, air you can see it in, a glossy floor that mirrors whatever stands on it,
   giant words that stand on that floor behind the phones, and a flight through the family's real photos. No library; no request
   except the photos (GET /__stage/wall.json and the pictures it names; no names on them) and, in the film, the cards.

   window.StageWorld = {
     start() -> false | Promise<bool>   the world takes the stage (canvas in, phones into 3D). false: no WebGL2 here
     stop()                        at once, nothing of it is left in the page (the film calls it under its black)
     tick(seconds)                 the film's clock, every frame. Everything moves with it: the same number twice = frozen
     grade("on" | "off") -> which  "on" (the default): the set with its lights up, for a projector in a lit classroom; "off": the
                                   darker look, for a bright screen (record-ad.mjs). Any time, also before start() and in the lobby
     mood(name, dur)               the light: open | day1 | later | tension | resolve | finale | black (dur: 1.4 s; out of black 0.3;
                                   with a cut: at once)
     pulse(k)                      the light flares on a beat (0..1)
     audio({level, bass})          0..1 each, per frame
     energy(x)                     0..1: the room's tapping lights the world
     shot(name, {focus, dur, cut}) front | hero-left | hero-right | fan | orbit | drift; focus = a phone's key. cut: true = nobody
                                   travels: the phones, the light (a mood that came with it, or was still changing), the word
                                   and what the floor mirrors are all in their new place on the next frame
     shot("macro", {focus, sel, zoom, rect})   close on one element of that live page, `zoom` (3) times as large as in the other
                                   shots; always a cut, in and out. rect = its box as the phone's bridge says it ({x, y, w, h, vw,
                                   vh}); without one the world asks the bridge itself and cuts on the frame the answer is there
                                   (no such element within 0.6 s: the shot stays as it is). A sel that is only a class is a list,
                                   seen from its first row down. A big() word waits for the cut back
                                   Film: to: a second selector and dur: the camera glides from the one to the other (wait: seconds on
                                   the first, 0.5; toRect: its box); side "l" | "r": the phone stands on that side, the other is free
     cards({set, from, layout, hold, area | box, side})   film: pieces of the app (names in /__stage/cards/cards.json) lift off the
                                   glass of the phone `from` (null: they come out of the depth), turn and settle in the part of the
                                   frame the phones leave free: fan | column | grid | arc, or flight: a stream past both sides.
                                   area "top" | "low": only that part of its height; box [x0, y0, x1, y1]: 0..1 of the frame.
                                   hold: seconds (4). A cut takes away the ones of the shot before. -> false: none of them is known
     cardsOff({cut})               they leave (0.45 s; cut: at once)
     focusPhone(key | null)        a finger is about to land there: that phone comes round to face us (within 3 degrees, 350 ms)
     wall({dur, weeks})            the flight through five weeks of photos; it bursts out into the phones at dur. Three bright ones
                                   fill the frame on the way, as weeks 2, 3 and 4 land
     big({text, from, hold, dur})  a giant word on the floor behind the phones, in the room they leave (they make room for it). It
                                   rises out of the floor; with a cut, or where another word stands, it is there on one frame.
                                   from -> text: a number counts like an odometer; hold: seconds it stands (4); dur: how long it
                                   counts (0.9)
     bigOff()
     ready                         Promise<bool>: the shaders are built and the type is loaded
     state                         numbers for tests and look-development
   }

   THE FILM (?film=1) has shots of its own (filmLayout, rigOf: every one moves, by the clock alone), its own light (FILM_ON; one more
   mood, rank) and the cards; shot() also takes free: "l" | "r", the side a fan, a front or an orbit leaves empty for a heading.

   WITH stage-ad.js: its camera keeps `translate` and `scale` of #phones and the card scenes, and only breathes around the
   middle of the frame: the shots are framed here. The world reads that camera every frame and gives it depth (a zoom is a
   dolly, a pan a step to the side, the far things move less). It owns `translate`, `rotate`, `scale` and `filter` of .device,
   `perspective` and z-index of .phone, and where the .label is. tick() only notes the time; the world draws in a microtask,
   after the calling script has finished, so it sees this frame's camera whatever the order of the calls.
   THE PHONES stay the live app, but in its light look (color-scheme on the iframes, only while the film's world is on): bright
   screens belong to this set. Their pages are never moved, reloaded or drawn by the world.
   WHAT IT COSTS: four levels of fineness (QUAL), chosen by the GPU's own clock. One level down when a frame is too dear, one up
   when it has been cheap for seconds, and only at a cut (a shot or a mood), so nobody sees it; at once only when the picture
   really stumbles. A level that failed is left alone for a minute. A lost GPU context comes back by itself, photos and all.
   THE LOBBY: while #lobby is up, a quiet version of the same room stands behind it (its own clock, 30 frames a second, the
   pointer moves the eye). It goes with the lobby: presenting by hand never sees any of this.

   SPACE: units are 1/1080 of the window's height at the phones' plane (z = 0), x right, y up, z towards us; the eye is P away
   from that plane. CSS perspective and the shaders use the same eye, so the canvas can draw what belongs to a live iframe: its
   metal frame, its thickness, its light and its reflection on the floor. */
(() => {
  "use strict";
  if (window.StageWorld) return;
  const W = window, D = document;
  const HWN = 198, P = 1900, HOR = -96, FLOOR = -452, PH = 858, HOVER = 9, TYPE_Z = -1080;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), lerp = (a, b, k) => a + (b - a) * k;
  const ss = (a, b, x) => { x = clamp((x - a) / (b - a), 0, 1); return x * x * (3 - 2 * x); };
  const outCubic = (x) => 1 - Math.pow(1 - clamp(x, 0, 1), 3), outExpo = (x) => (x >= 1 ? 1 : 1 - Math.pow(2, -10 * clamp(x, 0, 1)));
  const RAD = Math.PI / 180, TAU = Math.PI * 2;
  const FILM = /[?&]film=1(&|$)/.test(location.search); // the recorded film: its own shots, camera moves, light and cards. The interactive show never sees them
  const U = () => Math.max(0.45, Math.min(innerWidth / 1920, innerHeight / 1080));
  /* a critically damped spring, exact for any step (slow frames never shake it): s = {x, v} */
  function spring(s, to, w, dt) { const d = s.x - to, j = s.v + w * d, e = Math.exp(-w * dt); s.x = to + (d + j * dt) * e; s.v = (s.v - w * j * dt) * e; return s.x; }

  /* ============================================================ the light of each mood (linear light)
     THE SET is a studio: a wet floor and a concrete wall behind. Nothing glows by itself: what you see is what a lamp falls on.
     OFF: everything else is black. sky: the little that bounces about; hor: a low strip of light along the foot of
     the wall, horP: [how high it climbs, where, how wide, how much of it the phones' metal sees]; fog: density, how fast it
     thins upwards, how uneven; three lamps {p: position, a: aim, c: colour, k: [cone degrees, softness, unevenness 0..1, range],
     f: how much it follows the phone in focus, w: [half width, half height, columns, rows] of the window it shines through
     (tangents; none = a round spot), b: [bar, rail, how soft its edges]}: 0 = the key (its shadows are real), 1 = the lamp
     behind, 2 = the fill; type: the giant word's colour and its own light; rim: the light the phones' metal catches; floor:
     [gloss, diffuse]; wall: how light its concrete is; up: the colour and the spacing of the uplights along the foot of the wall; dust; expo; dim: how dark the phones behind go */
  const LAMP0 = { p: [0, 1500, -800], a: [0, -400, 0], c: [0, 0, 0], k: [20, 0.5, 0.6, 2400], f: 0 };
  const OFF = {
    black: { sky: [0, 0, 0], hor: [0, 0, 0], horP: [300, 0, 1200, 0.2], fog: [0.2, 1, 0.8], l: [LAMP0, LAMP0, LAMP0], type: [0, 0, 0, 0], rim: [0, 0, 0], floor: [1, 0.05], wall: 0.1, up: [0, 0, 0, 560], dust: 0, expo: 1, dim: 0.4 },
    // before dawn: a door left ajar, one blade of cold light across the set; it opens as the film does
    open: { sky: [0.0012, 0.0022, 0.0023], hor: [0.001, 0.004, 0.003], horP: [240, 0, 1300, 0.6], fog: [0.5, 0.9, 0.9], l: [
      { p: [-1500, 1180, 1500], a: [2130, -60, -3000], c: [6.4, 9, 8], k: [20, 0.6, 0.05, 4200], f: 0, w: [0.05, 0.4, 1, 1], b: [0, 0, 0.005] }, { p: [2130, -400, -2880], a: [2130, 300, -3000], c: [0.04, 0.16, 0.11], k: [50, 0.9, 0.1, 1500], f: 0 }, { p: [1500, 1300, 300], a: [100, -300, -700], c: [0.04, 0.1, 0.11], k: [26, 0.8, 0.4, 2400], f: 0.2 }],
      type: [0.9, 1, 0.96, 1], rim: [0.75, 1, 0.9], floor: [1, 0.07], wall: 0.1, dust: 0.8, expo: 1, dim: 0.5 },
    // morning: a tall window on the left, clean white light, long panes on the wall and the floor
    day1: { sky: [0.0035, 0.0052, 0.006], hor: [0.006, 0.011, 0.012], horP: [300, 0, 1800, 0.4], fog: [0.6, 0.8, 0.9], l: [
      { p: [-2500, 1900, 900], a: [260, -120, -3000], c: [4.4, 4.02, 3.36], k: [20, 0.6, 0.75, 4200], f: 0.2, w: [0.17, 0.2, 3, 3], b: [0.011, 0.008, 0.006] }, { p: [1700, -380, -2500], a: [1000, 500, -3000], c: [0.1, 0.2, 0.2], k: [52, 0.9, 0.1, 1700], f: 0 }, { p: [1700, 1200, 500], a: [200, -300, -700], c: [0.07, 0.17, 0.24], k: [34, 0.9, 0.6, 2700], f: 0.2 }],
      type: [1, 1, 0.98, 1], rim: [1.15, 1.25, 1.25], floor: [1, 0.08], wall: 0.058, dust: 0.7, expo: 1, dim: 0.38 },
    // five weeks later, late sun: the same room, the window low on the right now, the light gone to amber
    later: { sky: [0.003, 0.0026, 0.0034], hor: [0.016, 0.0062, 0.0018], horP: [260, 500, 1500, 0.5], fog: [0.8, 0.8, 0.95], l: [
      { p: [2900, 640, 900], a: [-60, -20, -3000], c: [7.6, 3.1, 0.78], k: [20, 0.6, 0.75, 4200], f: 0.2, w: [0.19, 0.13, 4, 2], b: [0.011, 0.008, 0.007] }, { p: [-1900, -380, -2500], a: [-1200, 400, -3000], c: [0.1, 0.045, 0.02], k: [52, 0.9, 0.1, 1700], f: 0 }, { p: [-1800, 1300, 200], a: [-200, -300, -600], c: [0.06, 0.1, 0.22], k: [34, 0.9, 0.5, 2600], f: 0.2 }],
      type: [1, 0.9, 0.74, 1], rim: [1.4, 0.88, 0.5], floor: [1, 0.07], wall: 0.085, dust: 1, expo: 1, dim: 0.48 },
    // the question: one hard lamp straight overhead, and red low on the wall
    tension: { sky: [0.0018, 0.0018, 0.0026], hor: [0.075, 0.0055, 0.003], horP: [190, -60, 1150, 0.35], fog: [0.8, 0.85, 1], l: [
      { p: [-120, 1850, 260], a: [0, -452, -60], c: [3.4, 3.7, 4.2], k: [11.5, 0.22, 0.4, 2600], f: 1 }, { p: [0, -420, -2560], a: [0, 420, -3000], c: [0.8, 0.03, 0.013], k: [58, 0.95, 0.12, 1300], f: -0.6 }, { p: [1700, 900, -600], a: [300, -400, -500], c: [0.045, 0.06, 0.1], k: [26, 0.9, 0.5, 2400], f: 0 }],
      type: [0.96, 0.93, 0.93, 0.8], rim: [0.9, 1, 1.25], floor: [1, 0.08], wall: 0.1, dust: 0.6, expo: 1, dim: 0.62 },
    // settled: the last sun from the other side, gold over deep green shadows
    resolve: { sky: [0.0016, 0.0046, 0.0036], hor: [0.003, 0.014, 0.0085], horP: [280, 500, 1500, 0.4], fog: [0.75, 0.8, 1], l: [
      { p: [-2900, 900, 700], a: [60, 0, -3000], c: [5.5, 3.75, 1.9], k: [20, 0.6, 0.75, 4200], f: 0.2, w: [0.2, 0.15, 4, 3], b: [0.01, 0.008, 0.007] }, { p: [1800, -380, -2500], a: [1200, 500, -3000], c: [0.03, 0.26, 0.15], k: [52, 0.9, 0.1, 1800], f: 0 }, { p: [1700, 1400, 300], a: [300, -300, -600], c: [0.03, 0.2, 0.14], k: [30, 0.9, 0.6, 2600], f: 0.2 }],
      type: [1, 0.96, 0.84, 1], rim: [1.35, 1.1, 0.62], floor: [1, 0.08], wall: 0.06, dust: 1, expo: 1, dim: 0.42 },
    // what comes next: six lamps in the floor along the wall, one for each thing, coming on one after the other
    finale: { sky: [0.0014, 0.0026, 0.0024], hor: [0.0015, 0.006, 0.004], horP: [220, 0, 2000, 0.6], fog: [0.5, 0.9, 1], l: [
      { p: [-700, 2100, 700], a: [-120, -420, -900], c: [0.36, 0.62, 0.52], k: [13, 0.6, 0.7, 3400], f: 0 }, { p: [0, -420, -2700], a: [0, 300, -3000], c: [0, 0, 0], k: [58, 0.95, 0.1, 1800], f: 0 }, { p: [900, 1900, 300], a: [120, -420, -900], c: [0.16, 0.4, 0.3], k: [13, 0.6, 0.7, 3400], f: 0 }],
      type: [0.94, 1, 0.97, 1], rim: [1, 1.2, 1.1], floor: [1, 0.07], wall: 0.1, up: [0.34, 0.92, 0.6, 620], dust: 1, expo: 1, dim: 0.4 },
  };
  /* "on": the same set with its lights up, for a projector in a lit classroom (contrast 15:1 or so: everything under level 60 is
     one grey there). The room itself is lit now: lamp 1 is a wide soft light from the window's side that falls off into the far
     corners and throws the phones' soft shadows, the key cuts its panes into it. face: the word's light at its foot and its
     head, and on its side: bright against the wall, its thickness dark; day: 1 = this is the lit room (a beat moves its light less) */
  const ON = {
    black: Object.assign({}, OFF.black),
    // the door is open: a broad blade of morning across a room that has begun to wake
    open: { sky: [0.016, 0.023, 0.024], hor: [0.004, 0.009, 0.008], horP: [300, 0, 1800, 0.5], fog: [0.6, 0.8, 0.9], l: [
      { p: [-1500, 1180, 1500], a: [1500, -60, -3000], c: [8.2, 9.6, 8.8], k: [20, 0.6, 0.05, 4200], f: 0, w: [0.16, 0.42, 1, 1], b: [0, 0, 0.006] }, { p: [1500, 1500, -200], a: [500, -60, -3000], c: [0.5, 0.66, 0.62], k: [44, 0.95, 0.1, 2600], f: 0 }, { p: [1500, 1300, 300], a: [100, -300, -700], c: [0.1, 0.16, 0.16], k: [30, 0.8, 0.4, 2400], f: 0.2 }],
      type: [0.96, 1, 0.98, 1], rim: [1, 1.2, 1.12], floor: [1, 0.16], wall: 0.11, dust: 0.8, expo: 1, dim: 0.3 },
    // cool morning: the tall window on the left, the wall pale beside it, its far end in shade
    day1: { sky: [0.019, 0.026, 0.031], hor: [0.005, 0.008, 0.009], horP: [300, 0, 1800, 0.4], fog: [0.6, 0.8, 0.9], l: [
      { p: [-2500, 1900, 900], a: [260, -120, -3000], c: [9.2, 8.6, 7.4], k: [20, 0.6, 0.5, 4200], f: 0.2, w: [0.17, 0.2, 3, 3], b: [0.011, 0.008, 0.006] }, { p: [-1900, 1500, 0], a: [-120, 60, -3000], c: [0.84, 1.02, 1.14], k: [42, 0.95, 0.1, 2600], f: 0.1 }, { p: [1700, 1200, 500], a: [200, -300, -700], c: [0.12, 0.2, 0.26], k: [34, 0.9, 0.6, 2700], f: 0.2 }],
      type: [1, 1, 1, 1], rim: [1.3, 1.4, 1.45], floor: [1, 0.2], wall: 0.11, dust: 0.6, expo: 1, dim: 0.26 },
    // late sun: warm through the low window on the right, the shade beside it still blue
    later: { sky: [0.019, 0.019, 0.0255], hor: [0.02, 0.0085, 0.0025], horP: [260, 500, 1500, 0.5], fog: [0.75, 0.8, 0.95], l: [
      { p: [2900, 640, 900], a: [-60, -20, -3000], c: [16.5, 7.6, 2], k: [20, 0.6, 0.45, 4200], f: 0.2, w: [0.19, 0.13, 4, 2], b: [0.011, 0.008, 0.007] }, { p: [1900, 1400, 0], a: [120, 40, -3000], c: [1.45, 0.86, 0.46], k: [42, 0.95, 0.1, 2600], f: 0.1 }, { p: [-1800, 1300, 200], a: [-200, -300, -600], c: [0.1, 0.13, 0.24], k: [34, 0.9, 0.5, 2600], f: 0.2 }],
      type: [1, 0.97, 0.9, 1], rim: [1.5, 1.1, 0.8], floor: [1, 0.17], wall: 0.11, dust: 0.9, expo: 1, dim: 0.3 },
    // the trial: the whole wall red, one hard white lamp overhead
    tension: { sky: [0.027, 0.0085, 0.009], hor: [0.1, 0.008, 0.005], horP: [300, -60, 1500, 0.35], fog: [0.8, 0.85, 1], l: [
      { p: [-120, 1850, 260], a: [0, -452, -60], c: [5.4, 5.6, 6], k: [12.5, 0.22, 0.3, 2600], f: 1 }, { p: [0, 1500, -600], a: [0, 40, -3000], c: [2.3, 0.17, 0.11], k: [46, 0.95, 0.12, 2600], f: -0.3 }, { p: [1700, 900, -600], a: [300, -400, -500], c: [0.12, 0.08, 0.1], k: [26, 0.9, 0.5, 2400], f: 0 }],
      type: [1, 0.98, 0.97, 1], rim: [1.2, 1.1, 1.15], floor: [1, 0.14], wall: 0.11, dust: 0.6, expo: 1, dim: 0.42 },
    // settled: clean white light, high and wide
    resolve: { sky: [0.034, 0.036, 0.0365], hor: [0.008, 0.009, 0.009], horP: [280, 500, 1500, 0.4], fog: [0.6, 0.8, 1], l: [
      { p: [-2900, 900, 700], a: [60, 0, -3000], c: [15, 14.4, 13.2], k: [20, 0.6, 0.35, 4200], f: 0.2, w: [0.2, 0.15, 4, 3], b: [0.01, 0.008, 0.007] }, { p: [-900, 1700, 0], a: [0, 60, -3000], c: [1.7, 1.72, 1.7], k: [44, 0.95, 0.08, 2800], f: 0.1 }, { p: [1700, 1400, 300], a: [300, -300, -600], c: [0.2, 0.24, 0.22], k: [30, 0.9, 0.6, 2600], f: 0.2 }],
      type: [1, 1, 0.99, 1], rim: [1.4, 1.45, 1.4], floor: [1, 0.22], wall: 0.11, dust: 0.6, expo: 1, dim: 0.24 },
    // what comes next: six lamps in the floor, and enough light to see the wall they stand at
    finale: { sky: [0.012, 0.022, 0.018], hor: [0.004, 0.012, 0.008], horP: [260, 0, 2400, 0.6], fog: [0.6, 0.9, 1], l: [
      { p: [-700, 2100, 700], a: [-120, -420, -900], c: [0.7, 1.1, 0.95], k: [13, 0.6, 0.7, 3400], f: 0 }, { p: [0, 1600, -400], a: [0, 0, -3000], c: [0.3, 0.62, 0.46], k: [48, 0.95, 0.1, 2600], f: 0 }, { p: [900, 1900, 300], a: [120, -420, -900], c: [0.3, 0.6, 0.46], k: [13, 0.6, 0.7, 3400], f: 0 }],
      type: [0.97, 1, 0.98, 1], rim: [1.1, 1.3, 1.2], floor: [1, 0.16], wall: 0.11, up: [0.5, 1.15, 0.8, 620], dust: 1, expo: 1, dim: 0.3 },
  };
  /* THE FILM's light (?film=1, both grades): brighter again, one look a chapter. The key stands behind the phone in focus (f: the
     wall is so far back that 2.4 puts its panes there), so the side the words are on is an even shade: white type reads on it */
  const FILM_ON = {
    black: Object.assign({}, OFF.black),
    open: { sky: [0.03, 0.041, 0.043], hor: [0.006, 0.012, 0.011], horP: [300, 0, 1800, 0.5], fog: [0.7, 0.8, 0.9], l: [
      { p: [-1500, 1180, 1500], a: [1500, -60, -3000], c: [11, 12.4, 11.6], k: [20, 0.6, 0.05, 4200], f: 0, w: [0.16, 0.42, 1, 1], b: [0, 0, 0.006] }, { p: [1500, 1500, -200], a: [700, -60, -3000], c: [1.5, 1.9, 1.86], k: [46, 0.95, 0.08, 2600], f: 0 }, { p: [1500, 1300, 300], a: [100, -300, -700], c: [0.2, 0.28, 0.28], k: [30, 0.8, 0.4, 2400], f: 0.2 }],
      type: [0.97, 1, 0.99, 1], rim: [1.1, 1.3, 1.25], floor: [1, 0.2], wall: 0.11, dust: 0.4, expo: 1.12, dim: 0.26 },
    // morning: clean sun through the tall window, the wall a pale grey green
    day1: { sky: [0.047, 0.058, 0.056], hor: [0.008, 0.011, 0.01], horP: [300, 0, 1800, 0.4], fog: [0.6, 0.8, 0.9], l: [
      { p: [-2500, 1900, 900], a: [-160, -60, -3000], c: [14, 13.2, 11.2], k: [20, 0.6, 0.35, 4200], f: 2.75, w: [0.17, 0.2, 3, 3], b: [0.011, 0.008, 0.006] }, { p: [-1500, 1500, 0], a: [-200, 100, -3000], c: [2.2, 2.5, 2.36], k: [44, 0.95, 0.08, 2700], f: 0.5 }, { p: [1700, 1200, 500], a: [200, -300, -700], c: [0.2, 0.28, 0.3], k: [34, 0.9, 0.6, 2700], f: 0.2 }],
      type: [1, 1, 1, 1], rim: [1.4, 1.5, 1.5], floor: [1, 0.24], wall: 0.11, dust: 0.3, expo: 1.15, dim: 0.22 },
    // late sun: gold through the low window, the shade beside it a soft violet
    later: { sky: [0.046, 0.0405, 0.053], hor: [0.022, 0.0105, 0.004], horP: [260, 500, 1500, 0.5], fog: [0.75, 0.8, 0.95], l: [
      { p: [2900, 900, 900], a: [120, 20, -3000], c: [24, 12.6, 4.6], k: [20, 0.6, 0.35, 4200], f: 2.75, w: [0.165, 0.15, 4, 2], b: [0.011, 0.008, 0.007] }, { p: [1500, 1400, 0], a: [200, 80, -3000], c: [3.3, 2.1, 1.3], k: [44, 0.95, 0.08, 2700], f: 0.5 }, { p: [-1800, 1300, 200], a: [-200, -300, -600], c: [0.16, 0.18, 0.3], k: [34, 0.9, 0.5, 2600], f: 0.2 }],
      type: [1, 0.98, 0.93, 1], rim: [1.6, 1.25, 0.95], floor: [1, 0.2], wall: 0.11, dust: 0.45, expo: 1.12, dim: 0.26 },
    // cool daylight through tall slats: the standings, the comparison, the profile
    rank: { sky: [0.05, 0.069, 0.088], hor: [0.006, 0.01, 0.014], horP: [300, 0, 1800, 0.4], fog: [0.55, 0.8, 0.9], l: [
      { p: [2300, 1700, 1100], a: [160, 0, -3000], c: [14, 16, 18], k: [20, 0.6, 0.25, 4400], f: 2.75, w: [0.18, 0.24, 7, 1], b: [0.02, 0, 0.0065] }, { p: [1300, 1600, 0], a: [100, 120, -3000], c: [2, 2.7, 3.3], k: [46, 0.95, 0.08, 2800], f: 0.5 }, { p: [-1700, 1300, 400], a: [-200, -300, -700], c: [0.2, 0.3, 0.4], k: [34, 0.9, 0.5, 2700], f: 0.2 }],
      type: [1, 1, 1, 1], rim: [1.35, 1.5, 1.65], floor: [1, 0.24], wall: 0.11, dust: 0.25, expo: 1.04, dim: 0.22 },
    // the void and the vote: a deep red room, one white lamp overhead
    tension: { sky: [0.04, 0.0135, 0.0145], hor: [0.085, 0.01, 0.007], horP: [300, -60, 1500, 0.35], fog: [0.8, 0.85, 1], l: [
      { p: [-120, 1850, 260], a: [0, -452, -60], c: [7.5, 7.5, 7.7], k: [12.5, 0.22, 0.25, 2600], f: 1 }, { p: [0, 1500, -500], a: [0, 120, -3000], c: [4.6, 0.62, 0.46], k: [42, 0.95, 0.1, 2700], f: 1.1 }, { p: [1700, 900, -600], a: [300, -400, -500], c: [0.2, 0.12, 0.14], k: [26, 0.9, 0.5, 2400], f: 0 }],
      type: [1, 0.98, 0.97, 1], rim: [1.35, 1.2, 1.2], floor: [1, 0.18], wall: 0.11, dust: 0.3, expo: 1.08, dim: 0.34 },
    // Monday: the same room in plain white light
    resolve: { sky: [0.077, 0.08, 0.08], hor: [0.01, 0.011, 0.011], horP: [280, 500, 1500, 0.4], fog: [0.5, 0.8, 1], l: [
      { p: [-2900, 1100, 700], a: [-120, 0, -3000], c: [19, 18.4, 17], k: [20, 0.6, 0.25, 4200], f: 2.75, w: [0.2, 0.17, 4, 3], b: [0.01, 0.008, 0.007] }, { p: [-900, 1700, 0], a: [0, 100, -3000], c: [3.6, 3.62, 3.55], k: [46, 0.95, 0.07, 2800], f: 0.4 }, { p: [1700, 1400, 300], a: [300, -300, -600], c: [0.3, 0.34, 0.32], k: [30, 0.9, 0.6, 2600], f: 0.2 }],
      type: [1, 1, 1, 1], rim: [1.5, 1.55, 1.5], floor: [1, 0.28], wall: 0.11, dust: 0.25, expo: 1, dim: 0.2 },
    // the close: a deep green evening, one wide soft light on the wall behind the phone
    finale: { sky: [0.019, 0.038, 0.032], hor: [0.02, 0.036, 0.022], horP: [330, 0, 2600, 0.6], fog: [0.8, 0.85, 1], l: [
      { p: [-900, 1900, 900], a: [0, -200, -2600], c: [2.8, 3.5, 2.8], k: [21, 0.9, 0.35, 4200], f: 1.9 }, { p: [0, 1500, -300], a: [0, 60, -3000], c: [1.9, 2.9, 2.2], k: [46, 0.95, 0.08, 2700], f: 1.1 }, { p: [1500, 1700, 300], a: [300, -420, -900], c: [0.36, 0.6, 0.5], k: [24, 0.8, 0.5, 3000], f: 0 }],
      type: [0.98, 1, 0.99, 1], rim: [1.3, 1.5, 1.4], floor: [1, 0.2], wall: 0.11, dust: 0.5, expo: 1.14, dim: 0.26 },
  };
  /* a mood as one flat list of numbers, so one becomes the next by mixing */
  const flat = (m) => [...m.sky, ...m.hor, ...m.horP, ...m.fog, ...m.l.flatMap((l) => [...l.p, ...l.a, ...l.c, Math.cos(l.k[0] * RAD), l.k[1] * (1 - Math.cos(l.k[0] * RAD)), l.k[2], l.k[3], l.f, ...(l.w || [0, 0, 1, 1]), ...(l.b || [0, 0, 0.01])]), ...m.type, ...m.rim, ...m.floor, m.wall, ...(m.up || [0, 0, 0, 560]), m.dust, m.expo, m.dim, ...(m.face || [0.1, 0.46, 0.045]), m.day || 0];
  for (const m of [...Object.values(ON), ...Object.values(FILM_ON)]) Object.assign(m, { face: m.face || [1.12, 1.6, 0.03], day: 1 });
  const FLAT = {}; for (const [g, set] of FILM ? [["off", FILM_ON], ["on", FILM_ON]] : [["off", OFF], ["on", ON]]) FLAT[g] = Object.fromEntries(Object.entries(set).map(([k, m]) => [k, Float64Array.from(flat(m))]));
  const IX = { sky: 0, hor: 3, horP: 6, fog: 10, l: 13, lN: 21, type: 76, rim: 80, floor: 83, wall: 85, up: 86, dust: 90, expo: 91, dim: 92, face: 93, day: 96 };

  /* ============================================================ state (all of it on the film's clock) */
  const T = { t: 0, prev: null, dt: 0, on: false, queued: false };
  let grading = "on"; // which of the two
  const M = { name: "black", from: FLAT.on.black, to: FLAT.on.black, cur: Float64Array.from(FLAT.on.black), t0: 0, at: 0, dur: 0 };
  const FX = { pulse: 0, level: 0, bass: 0, lv: 0, bs: 0, en: 0, enTo: 0, flash: 0, lit: 99, aim: { x: 0, v: 0 } };
  const PT = { x: 0, y: 0, sx: { x: 0, v: 0 }, sy: { x: 0, v: 0 } }; // the pointer, -1..1
  const SH = { name: "front", focus: null, side: 1, dur: 1.6, t0: 0, flat: null, cut: false, cutAt: -9 }; // cut: the next frame places everything at once
  const MC = { on: false, key: null, sel: "", zoom: 3, t0: 0, rect: null, x: { x: 0, v: 0 }, y: { x: 0, v: 0 }, want: null, id: null, asked: 0, n: 0 }; // the close-up
  const CAM = { z: 1, panX: 0, panY: 0, ex: 0, ey: HOR, d: P, vx: 0, vy: HOR, dol: 0 };
  const RG = { x: { x: 0, v: 0 }, y: { x: 0, v: 0 }, d: { x: 0, v: 0 }, hard: true }; // the film's camera: where the eye has moved to, how far it has come closer
  const TY = { on: false, text: "", from: null, t0: 0, t1: 0, r0: 0, s0: 0, roll: 0.9, hard: false, place: null, x: null, em: null, yaw: null, uv: [1, 1], wU: 1, hU: 1, done: true, dirty: false, shotKey: 0 };
  const WL = { on: false, t0: 0, dur: 3.6, weeks: 5, marks: [], path: null, tail: 0.7 };
  let phones = [], canvas = null, G = null, wallPhotos = null;

  /* ============================================================ the phones */
  const CH = ["x", "y", "z", "yaw", "pitch", "roll", "dim", "blur"];
  function findPhones() {
    const S = W.Stage, keys = S && S.phones ? S.phones() : [];
    phones = phones.filter((p) => p.el.isConnected && keys.includes(p.key));
    for (const key of keys) {
      if (phones.some((p) => p.key === key)) continue;
      const r = S.phone(key), dev = r && r.el && r.el.querySelector(".device"), scr = dev && dev.querySelector(".screen");
      if (!scr) continue;
      const g = D.createElement("div");
      g.className = "w3-glass"; g.setAttribute("aria-hidden", "true"); g.innerHTML = "<i></i><b></b>";
      const p = { key, el: r.el, dev, scr, lab: r.el.querySelector(".label"), cover: r.el.querySelector(".cover"), glass: g, glare: g.firstChild, shade: g.lastChild,
        w0: dev.offsetWidth || 418, h0: dev.offsetHeight || 906, s: {}, flat: { x: 0, v: 0 }, shot: null, next: null, on: false, seenOn: 0, base: "", bx: 0, by: 0, k: 1, css: {}, emit: 0.6 };
      for (const c of CH) p.s[c] = { x: 0, v: 0 };
      scr.appendChild(g);
      phones.push(p);
    }
  }
  const isOn = (p) => !p.el.classList.contains("off");
  /* the phones of this scene, in the order the stage has them, the hero (its largest) known */
  function cast() {
    const S = W.Stage, c = S && S.config, w = S && S.state && S.state(), sc = c && w && c.scenes ? c.scenes[w.scene] : null;
    if (!sc || sc.kind !== "phones") return { list: [], hero: null, id: sc ? sc.key : "" };
    const list = (sc.phones || []).filter((d) => phones.some((p) => p.key === d.key));
    const h = list.reduce((a, d) => (!a || d.size > a.size ? d : a), null);
    return { list: list.map((d) => d.key), hero: h && h.key, id: sc.key };
  }

  const asking = () => { try { const v = W.StageRoom && W.StageRoom.view, a = v && v.ask; return !!(a && a.id && a.id !== "promise"); } catch { return false; } };
  /* THE SHOTS: where each phone stands. sx = its centre on screen (units from the middle), z = depth. yaw > 0 faces right.
     wide: the same shot without a word behind it; with one, the group closes up and steps aside. */
  const at = (sx, z, yaw, o) => Object.assign({ x: (sx * (P - z)) / P, y: 0, z, yaw, pitch: 0, roll: 0, dim: 0, blur: 0 }, o || {});
  const creep = (tau) => 9 * Math.tanh(Math.max(0, tau) / 9); // seconds of a camera move: even for the length of a shot, and it never quite stops
  /* where the eye is in a shot of the film: sideways, up, closer. z = 0 (the phones) stays put when it moves sideways, everything
     in front of it and behind it slides: that is the parallax */
  function rigOf(sh, t) {
    const m = creep(t - sh.t0), sd = sh.name === "hero-left" ? -1 : sh.name === "hero-right" ? 1 : sh.side || 1, odd = sh.odd ? -1 : 1;
    if (sh.name === "fan") return [odd * (-230 + 52 * m), 54 - 13 * m, -20 + 13 * m];
    if (sh.name === "orbit") return [odd * (-90 + 20 * m), 90 - 16 * m, 6 * m];
    if (sh.name === "drift") return [sd * (330 - 74 * m), 190 - 34 * m, 7 * m];
    if (sh.name === "front") return [odd * (-190 + 44 * m), 40 - 10 * m, 15 * m];
    if (sh.name === "macro") return [40 * m, 0, 0];
    return [sd * (-210 + 52 * m), 60 - 14 * m, 11 * m]; // hero
  }
  function filmLayout(sh, c, t, word) {
    const out = {}, n = c.list.length, wx = clamp(innerWidth / U() / 1920, 0.9, 1.25), m = creep(t - sh.t0), dim = M.cur[IX.dim];
    const f = c.list.includes(sh.focus) ? sh.focus : c.hero, rest = c.list.filter((k) => k !== f), sd = sh.name === "hero-left" ? -1 : sh.name === "hero-right" ? 1 : sh.side || 1, odd = sh.odd ? -1 : 1;
    const free = sh.free === "l" ? 1 : sh.free === "r" ? -1 : word ? 1 : 0; // the group stands on the other side of the words
    if (sh.name === "hero-left" || sh.name === "hero-right") {
      out[f] = at(sd * (462 - 3 * m) * wx, 205, -sd * (25 - 1.75 * m), { pitch: 1.4 - 0.2 * m });
      rest.forEach((k, i) => { out[k] = at(sd * (1750 + 500 * i), -500, -sd * 40, { dim }); }); // out of the frame: the other side belongs to the words
    } else if (sh.name === "drift") {
      out[f] = at(sd * (500 - 7 * m) * wx, 70, -sd * (33 - 2.6 * m), { pitch: 1 });
      rest.forEach((k, i) => { out[k] = i ? at(sd * 2300, -900, -sd * 40, { dim }) : at(sd * 905 * wx, -1700, -sd * 34, { dim: dim * 1.1, blur: 2 }); }); // behind it, on its own side: the other one is for a word or a heading
    } else if (sh.name === "orbit") {
      const th = odd * (-17 + 3.7 * m) * (free ? 0.6 : 1) * RAD, sp = free ? (n > 2 ? 360 : 400) : n > 2 ? 590 : 480, zc = -60;
      c.list.forEach((k, i) => {
        const u = i - (n - 1) / 2, x0 = u * sp * wx, z0 = n > 2 ? (u === 0 ? 190 : -60) : 80;
        out[k] = at(0, zc - x0 * Math.sin(th) + (z0 - zc) * Math.cos(th), -u * (n > 2 ? 17 : 18) + th / RAD, {});
        out[k].x = x0 * Math.cos(th) + (z0 - zc) * Math.sin(th) + free * 400 * wx;
      });
    } else if (sh.name === "fan") {
      const sp = free ? (n > 2 ? 300 : 385) : n > 2 ? 600 : 470, dx = n > 2 ? 475 : 415, tw = odd * (-5 + 1.2 * m);
      c.list.forEach((k, i) => { const u = i - (n - 1) / 2, side = Math.sign(u), mid = n > 2 && !u; out[k] = at(u * sp * wx + free * dx * wx, mid ? 165 : n > 2 ? -50 : 120, -side * (n > 2 ? 21 : 15) + tw, { roll: side * (n > 2 ? -0.9 : -0.4) }); });
    } else { // front
      out[f] = at(free ? free * 440 * wx : rest.length === 1 ? -170 * wx : 0, 190, odd * (-9 + 1.9 * m), { pitch: 1 - 0.2 * m });
      if (rest.length === 1) out[rest[0]] = at(700 * wx, -900, -24, { dim, blur: 1.4 });
      else rest.forEach((k, i) => { out[k] = at((i ? 1 : -1) * 730 * wx, -620, (i ? -1 : 1) * 24, { dim: dim * 0.8, blur: 1.2 }); });
    }
    return out;
  }
  function layout(sh, c, t, word) {
    if (FILM && c.list.length) return filmLayout(sh, c, t, word);
    const out = {}, n = c.list.length, vw = innerWidth / U(), wx = clamp(vw / 1920, 0.9, 1.25);
    if (!n) return out;
    const f = c.list.includes(sh.focus) ? sh.focus : c.hero, rest = c.list.filter((k) => k !== f), dim = asking() ? 0.86 : M.cur[IX.dim], tau = t - sh.t0;
    const sd = sh.name === "hero-left" ? -1 : sh.name === "hero-right" ? 1 : sh.side || 1;
    const behind = (k, s, z, sx) => { out[k] = at(s * sx * wx, z, -s * 26, { dim: dim, blur: 2.2 }); };
    if (sh.name === "hero-left" || sh.name === "hero-right") {
      out[f] = at(sd * 400 * wx, 30, -sd * 25, { pitch: 1.2 });
      if (rest.length === 1) behind(rest[0], -sd, -1500, word ? 850 : 760);
      else { behind(sd < 0 ? rest[1] : rest[0], -sd, -1500, word ? 868 : 790); behind(sd < 0 ? rest[0] : rest[1], sd, -1150, 872); }
    } else if (sh.name === "drift") {
      const s = sd, a = Math.sin(tau * 0.21);
      out[f] = at(s * (600 + 26 * a) * wx, -330, -s * (24 + 5 * a), { pitch: 1 });
      if (rest[0]) out[rest[0]] = at(s * -880 * wx, -1900, s * 30, { dim: dim * 1.1, blur: 2.6 });
      if (rest[1]) out[rest[1]] = at(s * 905 * wx, -1500, -s * 34, { dim: dim * 1.1, blur: 2.4 });
    } else if (sh.name === "orbit") {
      // we go slowly round the group: every phone keeps its place in it, the whole turns
      const th = (word ? 9 : 15) * Math.sin((tau * TAU) / 24) * RAD, sp = word ? (n > 2 ? 350 : 400) : n > 2 ? 560 : 520, shift = word ? 400 * wx : 0;
      c.list.forEach((k, i) => {
        const u = i - (n - 1) / 2, x0 = u * sp * wx, z0 = n > 2 ? (u === 0 ? 120 : -190) : u < 0 ? 60 : -60, zc = -60;
        const x = x0 * Math.cos(th) + (z0 - zc) * Math.sin(th), z = zc - x0 * Math.sin(th) + (z0 - zc) * Math.cos(th);
        out[k] = at(0, z, -u * (n > 2 ? 17 : 20) + th / RAD, { dim: 0, blur: 0 });
        out[k].x = x + shift;
      });
    } else if (sh.name === "fan") {
      const shift = word ? 400 * wx : 0, sp = word ? (n > 2 ? 330 : 400) : n > 2 ? 545 : 490;
      c.list.forEach((k, i) => {
        const u = i - (n - 1) / 2, side = Math.sign(u) || 0, mid = n > 2 && !u;
        out[k] = at(u * sp * wx + shift, mid ? 40 : n > 2 ? -330 : i ? -120 : 0, -side * (n > 2 ? 23 : 17), { roll: side * (n > 2 ? -1.3 : -0.6), dim: 0 });
      });
    } else { // front
      out[f] = at(word ? 400 * wx : rest.length === 1 ? -150 * wx : 0, 30, 0, {});
      if (rest.length === 1) behind(rest[0], 1, -900, 640);
      else { rest.forEach((k, i) => { out[k] = at((i ? 1 : -1) * 610 * wx, -520, (i ? -1 : 1) * 22, { dim: dim * 0.55, blur: 0.8 }); }); }
    }
    return out;
  }
  const footY = FLOOR + HOVER + PH / 2;
  const PW = () => (phones[0] ? (PH * phones[0].w0) / phones[0].h0 : 396);

  /* the parts of the frame the phones leave free (units from the middle), the largest first */
  function freeSpans(lay, edge) {
    const half = innerWidth / U() / 2 - edge, hw = PW() / 2, cut = [];
    for (const q of Object.values(lay)) {
      const k = P / (P - q.z - (FILM ? 60 : 0)), c = q.x * k, w = hw * k * Math.cos(Math.abs(q.yaw) * RAD * 0.7) + (FILM ? 34 : 14);
      cut.push([c - w, c + w]);
    }
    cut.sort((a, b) => a[0] - b[0]);
    const out = []; let x = -half;
    for (const [a, b] of cut) { if (a - x > 60) out.push([x, Math.min(a, half)]); x = Math.max(x, b); }
    if (half - x > 60) out.push([x, half]);
    return out.sort((a, b) => b[1] - b[0] - (a[1] - a[0]));
  }

  function movePhones(dt) {
    const c = cast(), t = T.t, word = TY.on && t < TY.t1 + 0.06, hard = SH.cut; // a cut: nobody travels
    const list = phones.filter((p) => isOn(p));
    const cur = { name: SH.name, focus: SH.focus, side: SH.side, t0: SH.t0, free: SH.free, odd: SH.odd };
    SH.cut = false;
    if (FILM) {
      const far = word || T.t - TY.t1 < 0.4 ? 0.4 : 1, rig = (q) => { const r = rigOf(cur, q); r[0] *= far; return r; }, g = rig(t), j = hard || RG.hard || (WL.on && t < WL.t0 + WL.dur + 0.1); RG.hard = false;
      if (j) { const b = rig(t - 0.05); ["x", "y", "d"].forEach((k, i) => { RG[k].x = g[i]; RG[k].v = (g[i] - b[i]) / 0.05; }); } // a cut: it is already moving
      else { spring(RG.x, g[0], 3.2, dt); spring(RG.y, g[1], 3.2, dt); spring(RG.d, g[2], 3.2, dt); }
    }
    const wallHold = WL.on && t < WL.t0 + WL.dur - 0.06;
    let order = 0;
    for (const p of list) {
      if (!p.on || (wallHold && !p.held)) { // it comes on: from deep in the room, turned away
        p.on = true; p.seenOn = t; p.held = wallHold; p.lo = 0;
        p.shot = null; p.next = null;
      }
      if (p.held && !wallHold) { p.held = false; p.seenOn = t; p.shot = null; FX.flash = 1; }
    }
    for (const p of phones) if (!isOn(p) && p.on) { p.on = false; p.left = t - SH.cutAt < 0.4 ? -9 : t; }
    if (hard) for (const p of phones) if (!p.on) p.left = -9;
    if (MC.on) return macroPose(dt);
    const f = c.list.includes(SH.focus) ? SH.focus : c.hero;
    const lays = new Map(); // one layout per shot still in play
    const layOf = (sh) => { const k = sh.name + sh.focus + sh.t0; if (!lays.has(k)) lays.set(k, layout(sh, c, t, word)); return lays.get(k); };
    const flatW = 16;
    for (const p of phones) {
      if (!p.on) {
        if (p.left != null && t - p.left < 0.8) { spring(p.s.z, -2200, 3, dt); spring(p.s.yaw, 30, 3, dt); } // it falls back as it fades
        else if (p.shot) p.shot = null;
        continue;
      }
      const lag = p.key === f ? 0 : 0.09 + 0.07 * order++, i = phones.indexOf(p), isFlat = SH.flat === p.key;
      if (hard || (!p.shot && t - SH.cutAt < 0.4)) {
        const q = layOf(cur)[p.key]; if (!q) continue;
        for (const ch of CH) { p.s[ch].x = q[ch]; p.s[ch].v = 0; }
        p.shot = cur; p.shotKey = cur.t0; p.to = p.next = null; p.wait = p.seenOn = t - 3; p.pace = 3; p.flat.x = isFlat ? 1 : 0; p.flat.v = 0; p.lo = 0;
      } else if (!p.shot) {
        p.shot = cur;
        const q = layOf(cur)[p.key]; if (!q) continue;
        const s = Math.sign(q.x) || (p.key === f ? -0.4 : 1), burst = WL.on;
        const from = { x: q.x * (burst ? 0.16 : 0.5), y: burst ? -30 : -70, z: burst ? -5200 : -2700, yaw: burst ? -s * 16 : s * 46, pitch: burst ? 10 : -6, roll: burst ? s * 5 : s * 2, dim: burst ? 0 : 0.9, blur: 0 };
        for (const ch of CH) { p.s[ch].x = from[ch]; p.s[ch].v = 0; }
        p.wait = t + (burst ? lag * 0.8 : 0.12 + lag * 1.7);
        p.pace = burst ? 5.4 : 3.7;
        p.shotKey = cur.t0;
      } else if (p.shotKey !== cur.t0 && p.next !== cur.t0) { p.next = cur.t0; p.at = t + lag; p.to = cur; }
      if (p.to && t >= p.at) { p.shot = p.to; p.shotKey = p.to.t0; p.to = null; p.next = null; p.pace = 6.4 / clamp(SH.dur, 0.4, 6); }
      if (t < p.wait) continue;
      const q = layOf(p.shot)[p.key]; if (!q) continue;
      const w = t - p.seenOn > 2.2 ? p.pace : Math.min(p.pace, 5.4);
      const fl = spring(p.flat, isFlat ? 1 : 0, isFlat ? flatW : 3.4, dt);
      // always alive: a slow float, the pointer's few degrees
      const live = 1 - fl, by = 3.2 * Math.sin(t * 0.83 + i * 2.1), yw = 1.5 * Math.sin(t * 0.47 + i * 1.7) + 3.4 * PT.sx.x, pw = 0.8 * Math.sin(t * 0.39 + i) - 2.2 * PT.sy.x;
      spring(p.s.x, q.x, w, dt); spring(p.s.z, q.z, w * 0.92, dt); spring(p.s.y, q.y, w, dt);
      spring(p.s.yaw, q.yaw, w * 0.85, dt); spring(p.s.pitch, q.pitch, w, dt); spring(p.s.roll, q.roll, w, dt);
      spring(p.s.dim, isFlat ? 0 : q.dim, isFlat ? flatW : w, dt); spring(p.s.blur, isFlat ? 0 : q.blur, isFlat ? flatW : w, dt);
      const y0 = p.s.yaw.x;
      p.pose = { x: p.s.x.x, y: footY + p.s.y.x + by * 0.6, z: p.s.z.x, yaw: lerp(y0 + yw, clamp(y0 * 0.08, -2, 2) + yw * 0.12, fl), pitch: lerp(p.s.pitch.x + pw, 0.3, fl), roll: p.s.roll.x * live, dim: p.s.dim.x, blur: p.s.blur.x, flat: fl };
    }
  }

  /* THE CLOSE-UP: one element of a live page, `zoom` times as large as on the phone in the other shots. A long lens, so it is
     flat to us: no perspective, no turn. That keeps the type sharp (Chrome draws a layer in perspective at whole sizes and caps
     them; a flat one exactly as large as it is shown) and the finger's place exact. The element stands in the middle; one at the
     page's edge only comes part of the way, so the phone never leaves the frame half empty; a kind of row (a selector that is
     just a class) is the first of a list, and the list is what we look at: from a little above it, down. Its box comes with the cue (rect, as
     the phone's bridge says it) or is asked for here; while the shot stands the bridge is asked again and again, so a list that
     still settles stays framed. */
  const MAC_PUSH = FILM ? 0.017 : 0.011; // how much closer it comes, a second
  function macroTarget(p, r) {
    const f = p.dev.querySelector("iframe"); let fx = 0, fy = 0;
    for (let e = f; e && e !== p.dev; e = e.offsetParent) { fx += e.offsetLeft; fy += e.offsetTop; }
    const k = (f ? f.offsetWidth : 390) / (r.vw || 390), px = PH / p.h0;
    return { x: (fx + (r.x + r.w / 2) * k - p.w0 / 2) * px, y: (p.h0 / 2 - fy - (r.y + r.h / 2) * k) * px, w: r.w * k * px, h: r.h * k * px }; // from the phone's middle, in units
  }
  function macroPose(dt) {
    const t = T.t, p = phones.find((q) => q.key === MC.key), age = t - MC.t0;
    for (const q of phones) { q.hid = q !== p; q.shot = null; }
    if (!p || !p.on) return;
    const seen = (r) => { if (!FILM || !(r.vh > 0)) return r; const y = clamp(r.y, 0, r.vh - 8); return Object.assign({}, r, { y, h: clamp(r.y + r.h, y + 8, r.vh) - y }); }; // the part of it that is on the glass
    const m = macroTarget(p, seen(MC.rect)), list = FILM ? m.h * MC.zoom > (innerHeight / U()) * 0.84 : /^\.[\w-]+$/.test(MC.sel) && !MC.to; let g = 0, dip = 1;
    if (MC.to && MC.rect2) { // the glide: from the first element to the second, a little further away in the middle of it
      if (MC.g0 == null) MC.g0 = Math.max(t, MC.t0 + MC.wait);
      g = clamp((t - MC.g0) / MC.dur, 0, 1); g = g < 0.5 ? 8 * g * g * g * g : 1 - Math.pow(-2 * g + 2, 4) / 2;
      const b = macroTarget(p, seen(MC.rect2)); for (const c of ["x", "y", "w", "h"]) m[c] = lerp(m[c], b[c], g); dip = 1 - 0.1 * Math.sin(Math.PI * g);
    }
    const k = (dip * MC.zoom * (1 + MAC_PUSH * Math.min(age, 8))) / (1 + MAC_PUSH * 2), top = list ? innerHeight / U() / 2 - m.h * k / 2 - 46 * k : 0, sx = MC.side * 385 * clamp(innerWidth / U() / 1920, 0.8, 1.25), follow = MC.side ? 0.3 : 0.62;
    if (MC.first) { MC.first = false; MC.x.x = m.x; MC.y.x = m.y; MC.x.v = MC.y.v = 0; }
    const w = g > 0 && g < 1 ? 26 : 7; // the glide has its own ease: the spring only smooths a page that settles
    spring(MC.x, m.x, w, dt); spring(MC.y, m.y, w, dt);
    p.wait = p.seenOn = t - 3; p.flat.x = 1; p.flat.v = 0;
    const fill = (y, most) => { const a = Math.abs(y), l = Math.max(0, most - 70); return a > l ? Math.sign(y) * (l + 70 * Math.tanh((a - l) / 70)) : y; }; // the phone always fills the frame: its end comes no further in than this
    p.pose = { x: sx - MC.x.x * k * follow + (FILM ? MC.drift * (22 - 8.5 * creep(age)) : 10 * Math.sin(age * 0.5)), y: FILM ? fill(top - MC.y.x * k + 10 - 3 * creep(age), (PH * k) / 2 - innerHeight / U() / 2 + (MC.side ? 64 : 100)) : top - MC.y.x * k + 4 * Math.sin(age * 0.41), z: 0, yaw: 0, pitch: 0, roll: 0, dim: 0, blur: 0, flat: 1, k };
    if (t - MC.asked > (MC.to ? 0.12 : 0.25)) { MC.turn = MC.to && !MC.turn; askRect(MC, MC.turn); }
  }
  /* the phone's bridge (demo-bridge.js) says where an element is; nothing is scrolled, nothing is touched */
  function askRect(o, second) {
    MC.asked = T.t;
    const r = W.Stage && W.Stage.phone ? W.Stage.phone(o.key) : null; if (!r || !r.iframe || !r.iframe.contentWindow || !r.origin) return;
    const id = "w3-" + ++MC.n; o[second ? "id2" : "id"] = id;
    try { r.iframe.contentWindow.postMessage({ source: "receipts-stage", type: "cmd", id, op: "rect", args: [second ? o.to : o.sel, null] }, r.origin); } catch {}
  }
  function onRect(e) {
    const d = e.data, w = MC.want, two = !!(MC.on && d && d.id && d.id === MC.id2), o = w && d && d.id === w.id ? w : MC.on && d && (two || d.id === MC.id) ? MC : null;
    if (!o || d.source !== "receipts-demo-bridge" || d.type !== "res") return;
    const r = W.Stage.phone(o.key); if (!r || e.source !== r.iframe.contentWindow || e.origin !== r.origin) return;
    if (!(d.value && d.value.w > 0)) return; // it has gone (the button was tapped): the picture stays where it is
    if (o === w) { MC.want = null; w.o.rect = d.value; shot("macro", w.o); } else MC[two ? "rect2" : "rect"] = d.value;
  }

  /* the camera stage-ad.js put on #phones, as an eye in the room; its own slow sway and the pointer move the eye too */
  function readCamera() {
    const el = D.getElementById("phones"), u = U(), st = el ? el.style : {};
    const z = parseFloat(st.scale) || 1, tr = /(-?[\d.]+)px(?:\s+(-?[\d.]+)px)?/.exec(st.translate || ""), tx = tr ? Number(tr[1]) : 0, ty = tr && tr[2] ? Number(tr[2]) : 0, t = T.t;
    CAM.z = z; CAM.panX = -tx / z / u; CAM.panY = ty / z / u;
    const sx = 46 * Math.sin((t * TAU) / 27) + 20 * Math.sin((t * TAU) / 11 + 1) + 70 * PT.sx.x, sy = 9 * Math.sin((t * TAU) / 19 + 2) + 20 * PT.sy.x;
    CAM.dol = FILM && !MC.on && !T.lobby ? RG.d.x : 0;
    CAM.ex = CAM.panX + (FILM ? sx * 0.35 + RG.x.x : sx); CAM.ey = CAM.panY + (HOR + (FILM ? sy * 0.5 + RG.y.x : sy)) / z; CAM.d = P / z - CAM.dol;
    CAM.vx = z * (CAM.ex - CAM.panX); CAM.vy = z * (CAM.ey - CAM.panY);
  }

  const quat = (ax, ay, az, deg) => { const h = (deg * RAD) / 2, s = Math.sin(h); return [ax * s, ay * s, az * s, Math.cos(h)]; };
  const qmul = (a, b) => [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0], a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
  const qrot = (q, v) => { const [x, y, z, w] = q, tx = 2 * (y * v[2] - z * v[1]), ty = 2 * (z * v[0] - x * v[2]), tz = 2 * (x * v[1] - y * v[0]); return [v[0] + w * tx + y * tz - z * ty, v[1] + w * ty + z * tx - x * tz, v[2] + w * tz + x * ty - y * tx]; };
  const put = (p, el, prop, v) => { const k = prop + (el === p.el ? "e" : el === p.dev ? "d" : el === p.scr ? "s" : el === p.glare ? "g" : el === p.shade ? "h" : "l"); if (p.css[k] !== v) { p.css[k] = v; el.style.setProperty(prop, v); } };
  /* a pose onto the live elements */
  function placePhone(p) {
    const u = U(), q = p.pose;
    const base = p.el.style.transform + "|" + p.dev.style.transform;
    if (base !== p.base) {
      p.base = base;
      const m = /translate\((-?[\d.e-]+)px,\s*(-?[\d.e-]+)px\)/.exec(p.el.style.transform), s = /scale\(([\d.e-]+)\)/.exec(p.dev.style.transform);
      p.bx = m ? Number(m[1]) : 0; p.by = m ? Number(m[2]) : 0; p.k = s ? Number(s[1]) : 1;
    }
    if (!q) return;
    const sc = ((PH * u) / p.h0 / p.k) * (q.k || 1), hw = (p.w0 * p.k) / 2, hh = (p.h0 * p.k) / 2;
    // its centre, from the .phone's own corner, in px; z as the zoomed camera sees it (a dolly, not a magnifier)
    const cx = innerWidth / 2 + q.x * u - p.bx, cy = innerHeight / 2 - q.y * u - p.by, cz = (q.z + (q.k ? 0 : CAM.dol)) * CAM.z * u;
    const Q = qmul(qmul(quat(0, 1, 0, q.yaw), quat(1, 0, 0, q.pitch)), quat(0, 0, 1, q.roll));
    const c = qrot(Q, [hw * sc, hh * sc, 0]);
    put(p, p.dev, "translate", (cx - c[0]).toFixed(2) + "px " + (cy - c[1]).toFixed(2) + "px " + (cz - c[2]).toFixed(2) + "px");
    const sn = Math.hypot(Q[0], Q[1], Q[2]), ang = 2 * Math.atan2(sn, Q[3]);
    put(p, p.dev, "rotate", sn < 1e-5 ? "none" : (Q[0] / sn).toFixed(5) + " " + (Q[1] / sn).toFixed(5) + " " + (Q[2] / sn).toFixed(5) + " " + ((ang * 180) / Math.PI).toFixed(3) + "deg");
    put(p, p.dev, "scale", sc.toFixed(5));
    put(p, p.dev, "will-change", T.t - SH.cutAt < 0.2 ? "auto" : "transform"); // after a cut the page is drawn once at its new size (close up: sharp, not stretched); then that drawing is moved
    put(p, p.el, "perspective", q.k ? "none" : (P * u).toFixed(1) + "px");
    put(p, p.el, "perspective-origin", (innerWidth / 2 + CAM.ex * u - p.bx).toFixed(2) + "px " + (innerHeight / 2 - CAM.ey * u - p.by).toFixed(2) + "px");
    put(p, p.el, "z-index", String(100 + Math.round(q.z / 40)));
    p.q = Q;
    // the glass: a soft band of light that slides as it turns, the far side falling into shade, the flash it came out of
    if (q.k) { // close up: the light crosses the glass once; away from what we look at it falls off
      const a = T.t - MC.t0, x = p.w0 / 2 + (MC.x.x / PH) * p.h0 - 14, y = p.h0 / 2 + (q.y / q.k / PH) * p.h0 - 14; // the middle of the frame
      put(p, p.glare, "translate", (-520 + 760 * (1 - Math.exp(-a * 1.1))).toFixed(1) + "px 0"); put(p, p.glare, "opacity", (0.9 * Math.exp(-a * 0.5)).toFixed(3));
      put(p, p.shade, "background", "radial-gradient(" + Math.round(p.w0 * 0.85) + "px 260px at " + x.toFixed(0) + "px " + y.toFixed(0) + "px, rgb(6 9 12 / 0) 44%, rgb(6 9 12 / " + (FILM ? 0.1 : 0.26) + ") 100%)"); put(p, p.shade, "opacity", "1");
      put(p, p.scr, "filter", "none"); p.lo = 0; if (p.lab && p.lab.firstElementChild) p.lab.firstElementChild.style.opacity = "0";
      return;
    }
    const eff = q.yaw - (Math.atan2(CAM.ex - q.x, P) * 180) / Math.PI, g = 1 - 0.9 * q.flat, fl = FX.flash;
    put(p, p.glare, "translate", (eff * 5.2 + 60 * Math.sin(T.t * 0.21 + phones.indexOf(p))).toFixed(1) + "px 0");
    put(p, p.glare, "opacity", (g * clamp(0.35 + Math.abs(eff) / 26 + FX.pulse * 0.4, 0, 1)).toFixed(3));
    if (fl > 0.02) { put(p, p.shade, "background", "rgb(255 246 226)"); put(p, p.shade, "opacity", clamp(fl, 0, 1).toFixed(3)); }
    else {
      const side = eff > 0 ? "270deg" : "90deg", a = clamp(Math.abs(eff) / 60, 0, 0.3) * g * (FILM ? 0.5 : 1), dm = Math.max(clamp(q.dim, 0, 0.94), FX.dark || 0);
      put(p, p.shade, "background", "linear-gradient(" + side + ", rgb(3 6 9 / " + clamp(dm + a, 0, 1).toFixed(3) + "), rgb(3 6 9 / " + dm.toFixed(3) + ") 70%)");
      put(p, p.shade, "opacity", "1");
    }
    const b = q.blur;
    put(p, p.scr, "filter", b > 0.15 ? "blur(" + b.toFixed(2) + "px)" : "none");
    // the name: above the phone, where the camera is wide
    if (p.lab) {
      const k = P / (P - (q.z + CAM.dol) * CAM.z), tx = CAM.ex + (q.x - CAM.ex) * k, ty = CAM.ey + (q.y + PH / 2 - CAM.ey) * k;
      const lw = p.w0 * p.k, top = p.h0 * p.k + 14 * u;
      put(p, p.lab, "translate", (innerWidth / 2 + tx * u - p.bx - lw / 2).toFixed(1) + "px " + (innerHeight / 2 - ty * u - p.by - top - 60 * u).toFixed(1) + "px");
      const b0 = p.lab.firstElementChild, under = phones.some((r) => { if (r === p || !r.on || !r.pose || r.pose.z <= q.z) return false; const j = P / (P - r.pose.z * CAM.z); return Math.abs(CAM.ex + (r.pose.x - CAM.ex) * j - tx) < (HWN + 10) * j + 84 && CAM.ey + (r.pose.y + PH / 2 - CAM.ey) * j > ty + 4; }),
        o = !FILM && /^(fan|orbit|front)$/.test(SH.name) && !under && T.t - Math.max(p.wait || 0, p.seenOn) > 0.9 ? 1 - ss(0.02, 0.1, q.dim) : 0;
      p.lo = lerp(p.lo || 0, o * (q.flat > 0.5 && SH.name === "front" ? 0.6 : 1), 1 - Math.exp(-T.dt * 5));
      if (b0) b0.style.opacity = (p.lo * (1 - (FX.dark || 0))).toFixed(2);
    }
  }
  function clearPhones() {
    for (const p of phones) {
      for (const pr of ["translate", "rotate", "scale", "will-change"]) p.dev.style.removeProperty(pr);
      for (const pr of ["perspective", "perspective-origin", "z-index"]) p.el.style.removeProperty(pr);
      p.scr.style.removeProperty("filter");
      if (p.lab) { p.lab.style.removeProperty("translate"); if (p.lab.firstElementChild) p.lab.firstElementChild.style.removeProperty("opacity"); }
      p.glass.remove();
    }
    phones = [];
  }

  /* ============================================================ the giant word */
  const FONT = '"Archivo", "Avenir Next Condensed", "Arial Narrow", sans-serif';
  let tc = null, ts = null; // the 2D canvas the word is set on; a second one for a column that turns
  function setFont(g, px) { g.font = "italic 900 " + px + "px " + FONT; try { g.fontStretch = "extra-condensed"; g.fontKerning = "normal"; } catch {} }
  /* ways to break it: one line, or two */
  function breaks(text) {
    const w = String(text).split(/\s+/).filter(Boolean), out = [[w.join(" ")]];
    for (let i = 1; i < w.length; i++) if (!/^[–—-]$/.test(w[i - 1])) out.push([w.slice(0, i).join(" "), w.slice(/^[–—-]$/.test(w[i]) ? i + 1 : i).join(" ")]); // a dash at the break goes: 6 – 6 / 6 – 6
    return out;
  }
  const LEAD = 0.84, CAP = 0.688; // line step and capital height, in ems
  function placeWord() {
    const g = tc.getContext("2d"), c = cast(), lay = layout({ name: SH.name, focus: SH.focus, side: SH.side, t0: SH.t0, free: SH.free, odd: SH.odd }, c, T.t, true);
    const k = P / (P - TYPE_Z), spans = freeSpans(lay, FILM ? 105 : 70), full = innerWidth / U() - 150, longer = TY.from && TY.from.length > TY.text.length ? TY.from : TY.text;
    if (!spans.length) spans.push([-full / 2, full / 2]);
    setFont(g, 200);
    let best = null;
    const foot = HOR + (FLOOR - HOR) * k, roof = 1080 / 2 - 168, H = roof - foot;
    for (const lines of breaks(longer)) {
      let l0 = 0, l1 = 0; // by the ink, not by the type's own widths: an italic leans out of its box, and the last letter must never slip behind a phone
      for (const l of lines) { const m = g.measureText(l), h = m.width / 2; l0 = Math.min(l0, -m.actualBoundingBoxLeft - h); l1 = Math.max(l1, m.actualBoundingBoxRight - h); }
      const wd = (l1 - l0) / 200, mid = (l0 + l1) / 400;
      for (const [a, b] of spans) {
        const tall = CAP + LEAD * (lines.length - 1), em = Math.min((b - a - (FILM ? 80 : 12)) / wd, H / tall, 620 / CAP);
        const score = em * Math.pow(lines.length, 0.16);
        if (!best || score > best.score) best = { score, em, lines, wd, cx: (a + b) / 2 - mid * em, w: b - a };
      }
    }
    return { em: best.em / k, n: best.lines.length, brk: best.lines, x: best.cx / k, yaw: clamp(-best.cx / 60, -9, 9), w: best.w };
  }
  /* "1" and "13": the same signs around a number, so the number can count */
  function counted(a, b) {
    const x = /^(\D*)(\d{1,4})(\D*)$/.exec(a == null ? "" : a), y = /^(\D*)(\d{1,4})(\D*)$/.exec(b);
    return x && y && x[1] === y[1] && x[3] === y[3] ? { pre: y[1], post: y[3], a: +x[2], b: +y[2] } : null;
  }
  /* sets the word on the canvas: red = the letter, green = its turn (the letters light up one after the other) */
  const PAD = 0.12, LEAN = 0.2;
  function drawWord() {
    const g = tc.getContext("2d"), n = TY.place.n, all = TY.text.split(/\s+/).filter(Boolean), b0 = TY.place.brk[0].split(/\s+/).length;
    const lines = n === 1 ? [all.join(" ")] : [all.slice(0, b0).join(" "), all.slice(/^[–—-]$/.test(all[b0]) ? b0 + 1 : b0).join(" ")], ct = n === 1 ? counted(TY.from, TY.text) : null;
    setFont(g, 200);
    let fs = 200; const wOf = (s) => g.measureText(s).width / fs, sum = (s) => [...s].reduce((a, ch) => a + wOf(ch), 0);
    const tall = CAP + LEAD * (n - 1), wd = ct ? Math.max(sum(TY.text), sum(TY.from)) : Math.max(...lines.map(wOf));
    const px = Math.min(tc.width / (wd + PAD * 2), tc.height / (tall + PAD * 2)), W0 = (wd + PAD * 2) * px, H0 = (tall + PAD * 2) * px;
    const r = ct ? clamp((T.t - TY.r0) / TY.roll, 0, 1) : 1;
    setFont(g, px); fs = px;
    g.globalCompositeOperation = "source-over"; g.globalAlpha = 1; g.fillStyle = "#000"; g.fillRect(0, 0, tc.width, tc.height);
    g.textBaseline = "alphabetic"; g.textAlign = "left"; g.fillStyle = "#f00";
    const base1 = (PAD + CAP) * px, step = 0.95 * px;
    const column = (x, adv, speed, f, show) => { // show(d): the letter d places on; f: how far it has turned
      const m = 0.1 * px, lo = base1 + 0.05 * px, hi = base1 - 0.77 * px, smear = speed > 0.02 ? Math.min(0.9, speed) : 0;
      const set = (q, o) => { for (const d of [-1, 0, 1, 2]) { const ch = show(d), dy = (o - d) * step; if (ch && Math.abs(dy) < step) q.fillText(ch, x + dy * LEAN, base1 - dy); } };
      g.save(); g.beginPath(); // the window leans with the letters
      g.moveTo(x - m - 0.05 * LEAN * px, lo); g.lineTo(x + adv + m - 0.05 * LEAN * px, lo); g.lineTo(x + adv + m + 0.77 * LEAN * px, hi); g.lineTo(x - m + 0.77 * LEAN * px, hi); g.clip();
      if (!smear) set(g, f);
      else { // the shutter: eight of the letter, and that eight times over, 64 places in all; and it turns away at the top and the bottom, as a drum does
        const X0 = Math.max(0, Math.floor(x - 0.6 * px)), WX = Math.min(tc.width, Math.ceil(x + adv + 0.6 * px)) - X0, HY = Math.min(tc.height, Math.ceil(lo + 0.3 * px));
        if (!ts) { ts = D.createElement("canvas"); ts.width = tc.width; ts.height = tc.height; }
        const s = ts.getContext("2d"), dd = (smear * step) / 8; setFont(s, px); s.textBaseline = "alphabetic"; s.fillStyle = "#f00";
        s.globalCompositeOperation = "source-over"; s.globalAlpha = 1; s.clearRect(X0, 0, WX, HY); s.globalCompositeOperation = "lighter"; s.globalAlpha = 1 / 8;
        for (let k = 0; k < 8; k++) set(s, f + ((k + 0.5) / 8 - 0.5) * smear);
        g.globalCompositeOperation = "lighter"; g.globalAlpha = 1 / 8;
        for (let k = 0; k < 8; k++) { const o = ((k + 0.5) / 8 - 0.5) * dd; g.drawImage(ts, X0, 0, WX, HY, X0 + o * LEAN, -o, WX, HY); }
        const a = clamp(smear / 0.35, 0, 1), dark = g.createLinearGradient(0, hi, 0, lo), c = (k) => "rgb(" + Array(3).fill(Math.round(255 * (1 - a * k))).join(" ") + ")";
        dark.addColorStop(0, c(1)); dark.addColorStop(0.2, c(0.3)); dark.addColorStop(0.38, c(0)); dark.addColorStop(0.74, c(0)); dark.addColorStop(0.9, c(0.3)); dark.addColorStop(1, c(0.85));
        g.globalCompositeOperation = "multiply"; g.globalAlpha = 1; g.fillStyle = dark; g.fillRect(X0, 0, WX, HY);
      }
      g.restore(); g.globalAlpha = 1; g.globalCompositeOperation = "source-over"; g.fillStyle = "#f00";
    };
    if (ct) {
      // the count itself, as an odometer: a column turns over when the ones to its right pass nine
      const e = 1 - Math.pow(1 - r, 3.4), v = lerp(ct.a, ct.b, e), base = base1, cols = String(Math.max(ct.a, ct.b)).length;
      const speed = (Math.abs(ct.b - ct.a) * 3.4 * Math.pow(1 - r, 2.4)) / TY.roll * 0.022, w = lerp(sum(TY.from), sum(TY.text), e) * px;
      let x = (W0 - w) / 2;
      for (const ch of ct.pre) { g.fillText(ch, x, base); x += wOf(ch) * px; }
      for (let i = cols - 1; i >= 0; i--) {
        const p10 = Math.pow(10, i), c = Math.floor(v / p10 + 1e-9), f = i ? clamp((v / p10 - c) * p10 - (p10 - 1), 0, 1) : v - c, show = (d) => (c + d < 0 ? "" : c + d > 0 || i === 0 ? String((c + d) % 10) : "");
        const adv = lerp(wOf(show(0)), wOf(show(1)), f) * px;
        column(x, adv, r < 1 && (i === 0 || f > 0) ? speed : 0, f, show); // a column that stands still is sharp
        x += adv;
      }
      for (const ch of ct.post) { g.fillText(ch, x, base); x += wOf(ch) * px; }
    } else {
      const count = lines.join("").replace(/\s/g, "").length; let j = 0;
      lines.forEach((l, i) => {
        const x0 = (W0 - wOf(l) * px) / 2, base = (PAD + CAP + LEAD * i) * px;
        [...l].forEach((ch, m) => { if (ch === " ") return; g.fillStyle = "rgb(255 " + Math.round((255 * j++) / Math.max(1, count - 1)) + " 0)"; g.fillText(ch, x0 + g.measureText(l.slice(0, m + 1)).width - g.measureText(ch).width, base); });
      });
    }
    TY.uv = [W0 / tc.width, H0 / tc.height]; TY.wU = wd + PAD * 2; TY.hU = tall + PAD * 2; TY.done = r >= 1; TY.dirty = true;
  }
  function tickWord(dt) {
    if (!TY.on) return;
    const t = T.t;
    if (t > TY.t1 + 0.32) { TY.on = false; return; }
    if (MC.on) { TY.place = null; TY.hard = true; return; } // close up there is no room for it: it stands there when we cut back
    if (!TY.place) {
      if (TY.hard) { TY.hard = false; TY.t0 = t - 9; TY.s0 = t; } // it doesn't climb out of the floor: it is there
      TY.place = placeWord(); TY.shotKey = SH.t0; TY.done = false;
      TY.x = { x: TY.place.x, v: 0 }; TY.em = { x: TY.place.em, v: 0 }; TY.yaw = { x: TY.place.yaw, v: 0 };
      drawWord();
    } else if (TY.shotKey !== SH.t0) { // the shot changed under it: it finds its new place, as large as that allows
      const q = placeWord(), k = P / (P - TYPE_Z);
      TY.shotKey = SH.t0; TY.place.x = q.x; TY.place.yaw = q.yaw; TY.place.em = Math.min(TY.place.em, (q.w + 60) / (TY.wU - PAD * 2) / k);
    }
    if (!TY.done) {
      drawWord();
      if (TY.done && TY.from && TY.from.length > TY.text.length && TY.place.n === 1) { TY.from = null; const q = placeWord(); if (q.n === 1) Object.assign(TY.place, { x: q.x, yaw: q.yaw, em: q.em }); } // it needed the room for the longer one: now it takes it all
    }
    spring(TY.x, TY.place.x, 3.4, dt); spring(TY.em, TY.place.em, 3.4, dt); spring(TY.yaw, TY.place.yaw, 3.4, dt);
  }
  /* ============================================================ the flight
     Weeks land on the beat (120 bpm): a beat pair each while there is time, then one beat each, so it speeds up into the burst.
     The speed breathes with them: slow as a week lands, then away. */
  function planWall(dur, weeks) {
    const beats = Math.max(1, Math.floor((dur + 0.06) / 0.5)), n = weeks, two = clamp(beats - n, 0, n), marks = [];
    let b = 0;
    for (let i = 0; i < n; i++) { marks.push(Math.min(b * 0.5, dur - 0.3)); b += i < two ? 2 : 1; }
    const N = 720, s = new Float64Array(N + 1), v = new Float64Array(N + 1), end = dur + WL.tail, ends = [...marks.slice(1), dur];
    for (let i = 0; i <= N; i++) {
      const t = (i / N) * end;
      let k = marks.findIndex((m, j) => t >= m && t < ends[j]);
      if (k < 0) v[i] = t < dur ? 2600 : 7600;
      else { const len = ends[k] - marks[k], x = (t - marks[k]) / len, last = k === n - 1; v[i] = 900 + (last ? 8600 : 6800) * Math.pow(x, last ? 2.2 : 2.6) + 2600 * Math.exp(-x * 9); }
      s[i] = i ? s[i - 1] + ((v[i] + v[i - 1]) / 2) * (end / N) : 0;
    }
    const pos = (t, a) => { const x = clamp(t / end, 0, 1) * N, i = Math.min(N - 1, Math.floor(x)); return lerp(a[i], a[i + 1], x - i); };
    WL.marks = marks; WL.path = (t) => pos(t, s); WL.speed = (t) => pos(t, v); WL.ends = ends;
    // the pictures: two walls that lean in, two rows each, uneven on purpose; the same 17 come round again in another order
    const L = s[N] + 5200, step = 560, rnd = (i) => { const x = Math.sin(i * 127.1 + 11.7) * 43758.5453; return x - Math.floor(x); }, list = [];
    let m = 0;
    for (let z = 500, i = 0; z < L; z += step, i++) for (const sd of [-1, 1]) for (const row of [0, 1]) {
      const r = rnd(m), r2 = rnd(m + 500), r3 = rnd(m + 900);
      list.push({ x: sd * (640 + 330 * r + (row ? 60 : 0)), y: (row ? 520 : -104) + 70 * (r2 - 0.5), z: -(z + (sd > 0 ? step / 2 : 0) + 190 * (r3 - 0.5) + row * 170), yaw: sd * (33 + 15 * r2), roll: (r - 0.5) * 4, w: 390 + 80 * r3, img: (m * 5 + i) % 17 });
      m++;
    }
    WL.list = list;
  }
  /* the three bright ones (daylight, a lit gym) also fill the whole frame, once each: [id, where its best strip starts, 0..1 of
     its height]. After a dark corridor they are the window in it */
  const WIDE = [["S08", 0.2], ["S27", 0.1], ["S09", 0.17]], WIW = 1280, WIH = 720;
  async function wideOf(img, top) {
    const c = D.createElement("canvas"), x = c.getContext("2d"), h = Math.min(img.height, (img.width * 9) / 16); c.width = WIW; c.height = WIH; x.imageSmoothingQuality = "high";
    x.drawImage(img, 0, Math.min(img.height - h, img.height * top), img.width, h, 0, 0, WIW, WIH); return createImageBitmap(c);
  }
  const NOT_SHOWN = ["S14"]; // the film is about the app: no group photo of people who can be recognised
  async function loadWall() {
    if (wallPhotos) return;
    wallPhotos = { all: [], queue: [], wide: [] };
    try {
      const r = await fetch("/__stage/wall.json", { cache: "no-store" }); if (!r.ok) return;
      const j = await r.json(), list = (Array.isArray(j.photos) ? j.photos : []).filter((p) => p && typeof p.url === "string" && p.url.startsWith("/__stage/wall/") && !NOT_SHOWN.includes(p.id)).slice(0, 17);
      for (const p of list) {
        try {
          const b = await (await fetch(p.url)).blob(), full = await createImageBitmap(b), a = 3 / 4, w = Math.min(full.width, full.height * a), h = w / a; // 3:4, from the middle
          const k = WIDE.findIndex((q) => q[0] === p.id); if (k >= 0) wallPhotos.wide[k] = await wideOf(full, WIDE[k][1]);
          const c = D.createElement("canvas"), x = c.getContext("2d"); c.width = 480; c.height = 640; x.imageSmoothingQuality = "high";
          x.drawImage(full, (full.width - w) / 2, (full.height - h) / 2, w, h, 0, 0, 480, 640); full.close();
          const pic = await createImageBitmap(c); wallPhotos.all.push(pic); wallPhotos.queue.push(pic);
        } catch {}
      }
    } catch {}
  }

  /* ============================================================ the shaders */
  const HEAD = `#version 300 es
precision highp float; precision highp int; precision highp sampler3D; precision highp sampler2DArray;
uniform vec4 uEye;   // the eye: x, y, distance; P
uniform vec4 uCam;   // the vanishing point on screen; the frame's size
uniform vec4 uTm;    // seconds, pulse, bass, level
uniform vec4 uTn;    // energy, how far the dust has risen, how long the word has stood there, how long since it began to light up
uniform vec3 uSky, uHor; uniform vec4 uHorP, uFog;
uniform vec3 uLp[3], uLd[3], uLc[3]; uniform vec4 uLk[3], uLw[3], uLb[3]; // the lamps; the window each shines through; its bars and softness
uniform vec4 uPh[3]; uniform vec3 uPr[3], uPu[3], uPe[3]; // the phones: centre + on, right, up, what their screens give off
uniform vec4 uTyA, uTyB, uTyC, uTyU, uTyL; // the word: foot x, y, z, alpha; half width, height, cos, sin; colour; uv size, padding; its light at the foot, at the head, on its side; 1 = the lights are up
uniform sampler3D uNoise; uniform sampler2D uType; uniform vec3 uFloor; uniform vec4 uUp; uniform float uLit, uDol; // the floor: gloss, diffuse; how light the wall is; the uplights: colour, spacing; how many of the six are on
const float FL = -452., WZ = -3000., HW = 198., HH = 429.; // the floor, the wall
vec3 studio(vec3 d) { // what the metal mirrors of the room it stands in
  float e = d.y / length(d.xz); return uSky * (.6 + 1.4 * smoothstep(-.2, .8, e)) + uHor * exp(-abs(e) * 7.) * uHorP.w * 4.;
}
#define SIDE(d) normalize(cross(d, vec3(.05, 1., .03)))
vec3 light(int i, vec3 p) { // a lamp: a round spot with shafts in it, or the sun through a window
  vec3 v = p - uLp[i]; float ax = dot(v, uLd[i]); if (ax <= 1.) return vec3(0.);
  vec3 q = v / ax - uLd[i], s = SIDE(uLd[i]), r = cross(s, uLd[i]); vec2 g = vec2(dot(q, s), dot(q, r));
  float d = length(v), a; vec4 w = uLw[i];
  if (w.x > 0.) {
    float e = uLb[i].z; vec2 o = w.xy - abs(g); if (min(o.x, o.y) < -e) return vec3(0.);
    vec2 cell = 2. * w.xy / w.zw, c = (g / w.xy * .5 + .5) * w.zw, b = (.5 - abs(fract(c) - .5)) * cell;
    vec2 m = smoothstep(uLb[i].xy * .5 - e, uLb[i].xy * .5 + e, b) * smoothstep(-e, e, o); a = m.x * m.y * mix(1.18, .62, clamp(g.y / w.y * .5 + .5, 0., 1.));
  } else a = smoothstep(uLk[i].x, uLk[i].x + uLk[i].y, ax / d);
  if (a <= 0.) return vec3(0.);
  float n = w.x > 0. ? texture(uNoise, vec3(g * vec2(2.1, 2.9) + uTm.x * vec2(.011, .004), uTm.x * .017)).r : texture(uNoise, vec3(g * 1.55 + float(i) * .37, uTm.x * .011 + float(i) * .3)).r;
  return uLc[i] * a * mix(1., smoothstep(.3, .74, n) * 1.9, uLk[i].z) / (1. + d * d / (uLk[i].w * uLk[i].w));
}
float wordAt(vec2 uv, float lod) { // uv over the word's own box, 0..1
  if (uv.x < 0. || uv.x > 1. || uv.y < 0. || uv.y > 1.) return 0.;
  return textureLod(uType, vec2(uv.x * uTyU.x, (1. - uv.y) * uTyU.y), lod).r;
}
vec3 wordHit(vec3 ro, vec3 rd, float off) { // where a ray meets the word's plane (off units behind its face): uv, ray length
  vec3 r = vec3(uTyB.z, 0., uTyB.w), n = vec3(-uTyB.w, 0., uTyB.z), c = uTyA.xyz - n * off;
  float t = dot(c - ro, n) / dot(rd, n); vec3 h = ro + rd * t - c;
  return vec3(dot(h, r) / uTyB.x * .5 + .5, h.y / uTyB.y, t);
}
float shade(vec3 p, vec3 l) { // how much of a light at l reaches p past the phones and the letters
  float s = 1.;
  for (int i = 0; i < 3; i++) { if (uPh[i].w < .02) continue;
    vec3 n = cross(uPr[i], uPu[i]); float a = dot(uPh[i].xyz - p, n), b = dot(l - p, n), t = a / b;
    if (t > 0. && t < 1.) { vec3 h = p + (l - p) * t - uPh[i].xyz; float w = 8. + 70. * t; vec2 q = vec2(HW, HH) - abs(vec2(dot(h, uPr[i]), dot(h, uPu[i])));
      s *= 1. - uPh[i].w * smoothstep(-w, w, q.x) * smoothstep(-w, w, q.y); } }
  if (uTyA.w > .01) { vec3 h = wordHit(p, l - p, 0.); if (h.z > 0. && h.z < 1.) s *= 1. - uTyA.w * .96 * wordAt(h.xy, 2.5 + 2. * h.z); }
  return s;
}
vec3 wallAt(vec3 p) { // the light on the concrete behind: the key with its shadows, the lamp behind, the strip at its foot
  float h = p.y - FL, x = (p.x - uHorP.y) / uHorP.z; vec3 c = uSky + uHor * (exp(-h / uHorP.x) + .22 * exp(-h / uHorP.x * .25)) * exp(-x * x);
  for (int i = 0; i < 2; i++) { vec3 l = light(i, p); if (l.r + l.g + l.b > .001) c += l * uFloor.z * max(normalize(uLp[i] - p).z, 0.) * (i == 0 ? shade(p, uLp[0]) : uTyL.w > 0. ? mix(1., shade(p, uLp[1]), .75 * uTyL.w) : 1.); }
  if (uLit > 0. && uUp.g > 0.) { float u = p.x / uUp.w + 3., k = floor(u), w = 13. + h * .15, y = smoothstep(-4., 26., h); // the lamps in the floor: a hot foot, a blade that opens and dies as it climbs
    for (float j = -1.; j < 1.5; j++) { if (k + j < 0. || k + j > 5.) continue; float d = (u - k - j - .5) * uUp.w, l = clamp(uLit - k - j, 0., 1.); l *= l;
      c += l * y * (mix(uUp.rgb, vec3(1.), .35 * exp(-h / 90.)) * exp(-d * d / (w * w)) * (exp(-h / 260.) + .5 * exp(-h / 60.)) + uUp.rgb * .13 * exp(-d * d / (w * w * 11.)) * exp(-h / 420.)); } }
  return c * (1. - .55 * exp(-h / 70.));
}
float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
vec3 film(vec3 c) { c = c * (2.51 * c + .03) / (c * (2.43 * c + .59) + .14); return pow(clamp(c, 0., 1.), vec3(1. / 2.2)); }
float iris(float f, float r) { return pow(f, 1. + 2.4 * r); } // a flash of strength f, r from its middle (1 = half the height)
vec3 dither(vec3 c, vec2 p) { float a = hash(p + fract(uTm.x * 7.13) * 91.), b = hash(p + 47.7 + fract(uTm.x * 5.77) * 63.); return c + (a + b - 1.) / 255.; }
`;
  const VS = `#version 300 es
void main() { gl_Position = vec4(gl_VertexID == 1 ? 3. : -1., gl_VertexID == 2 ? 3. : -1., 0., 1.); }`;
  /* what the lamps do to the set, at a third of the size (light has no fine detail): 0 the wall where this ray meets it, 1 the
     floor: its light, and how open it is to the room (the dark where something stands) */
  const FS_LIT = HEAD + `uniform vec2 uRes; layout(location = 0) out vec4 o0; layout(location = 1) out vec4 o1;
void main() {
  vec2 s = (gl_FragCoord.xy / uRes - .5) * uCam.zw; vec3 ro = uEye.xyz, rd = vec3(s - uCam.xy, -uEye.w);
  vec3 W = ro + rd * ((WZ - ro.z) / rd.z); W.y = max(W.y, FL); o0 = vec4(wallAt(W), 1.);
  rd.y = min(rd.y, (FL - ro.y) * uEye.w / (ro.z - WZ)); vec3 F = ro + rd * ((FL - ro.y) / rd.y), dif = uSky * .7 + uHor * .05; float ao = 1.;
  for (int i = 0; i < 3; i++) { vec3 c = light(i, F); if (c.r + c.g + c.b > .001) dif += c * max(normalize(uLp[i] - F).y, 0.) * (i == 0 ? shade(F, uLp[0]) : 1.); }
  for (int i = 0; i < 3; i++) { if (uPh[i].w < .02) continue;
    vec3 v = uPh[i].xyz - F, n = cross(uPr[i], uPu[i]); float d2 = dot(v, v), fc = max(-dot(v, n), 0.) / sqrt(d2);
    dif += uPe[i] * uPh[i].w * fc * (v.y / sqrt(d2)) * 2.6 * 340000. / (3.14 * d2 + 340000.); // its screen lights the floor in front
    float z = abs(dot(v, n)), x = max(abs(dot(v, uPr[i])) - HW, 0.); ao *= 1. - .82 * uPh[i].w * exp(-z * z / 1500. - x * x / 900.) - .3 * uPh[i].w * exp(-z * z / 22000. - x * x / 16000.); }
  o1 = vec4(dif, ao);
}`;
  /* the key light in the haze: only the stretch of each ray that is inside its beam is marched, the rest is worked out.
     0: all of it + what still gets through, 1: what is in front of the word */
  const FS_FOG = HEAD + `uniform vec2 uRes; uniform int uSteps;
layout(location = 0) out vec4 o0; layout(location = 1) out vec4 o1;
float tau(float y, float dy, float t) { float k = uFog.y * .0011, e = dy * k * t; return uFog.x * .00021 * exp(-(y - FL) * k) * t * (abs(e) < .001 ? 1. : (1. - exp(-e)) / e) * .95; } // how much haze lies on the first t of the ray
void main() {
  vec2 s = (gl_FragCoord.xy / uRes - .5) * uCam.zw; vec3 ro = uEye.xyz, rd = normalize(vec3(s - uCam.xy, -uEye.w));
  float far = (WZ - ro.z) / rd.z; if (rd.y < -1e-4) far = min(far, (FL - ro.y) / rd.y);
  vec3 amb = (uSky * .9 + uHor * .05) * .32; float T = exp(-.5 * tau(ro.y, rd.y, far)), tw = min(far, (uTyA.z - ro.z) / rd.z), Tw = exp(-.5 * tau(ro.y, rd.y, tw));
  vec4 all = vec4(amb * (1. - T), T), front = vec4(amb * (1. - Tw), Tw);
  vec3 D = uLd[0], S = SIDE(D), R = cross(S, D), v = ro - uLp[0]; float c = uLk[0].x; vec2 w = uLw[0].x > 0. ? uLw[0].xy + uLb[0].z : vec2(sqrt(1. - c * c) / c);
  float a = 420., b = far, vd = dot(v, D), dd = dot(rd, D); vec2 vs = vec2(dot(v, S), dot(v, R)), ds = vec2(dot(rd, S), dot(rd, R));
  for (int i = 0; i < 4; i++) { float g = i < 2 ? -1. : 1.; int j = i & 1; float A = w[j] * vd + g * vs[j], B = w[j] * dd + g * ds[j], t = -A / (abs(B) < 1e-6 ? 1e-6 : B); if (B > 0.) a = max(a, t); else b = min(b, t); }
  if (b > a && uLc[0].g > .001) {
    ivec2 q = ivec2(gl_FragCoord.xy) & 3; int bi = q.x ^ q.y; float j = (float(((bi & 1) << 3) | ((q.y & 1) << 2) | (bi & 2) | ((q.y & 2) >> 1)) + .5) / 16., dt = (b - a) / float(uSteps); // Bayer 4x4
    for (int i = 0; i < uSteps; i++) {
      float t = a + (float(i) + j) * dt; vec3 p = ro + rd * t, l = light(0, p); if (l.r + l.g + l.b < .002) continue;
      float n = texture(uNoise, p * vec3(.00052, .0011, .00052) + vec3(uTm.x * .009, -uTm.x * .004, uTm.x * .013)).r, den = uFog.x * exp(-(p.y - FL) * uFog.y * .0011) * mix(1., .25 + 1.5 * smoothstep(.3, .75, n), uFog.z);
      float cs = dot(normalize(p - uLp[0]), -rd), e = 1.1156 - .68 * cs; l *= .8844 / (e * sqrt(e)) * shade(p, uLp[0]) * den * .00021 * dt * .16 * exp(-.5 * tau(ro.y, rd.y, t));
      all.rgb += l; if (p.z > uTyA.z) front.rgb += l;
    }
  }
  o0 = all; o1 = front;
}`;
  const FS_BLUR = `#version 300 es
precision highp float; uniform sampler2D uA, uB; uniform vec2 uRes;
layout(location = 0) out vec4 o0; layout(location = 1) out vec4 o1;
void main() { vec2 f = gl_FragCoord.xy, r = 1. / uRes; o0 = vec4(0.); o1 = vec4(0.);
  for (int y = 0; y < 2; y++) for (int x = 0; x < 2; x++) { vec2 q = (f + vec2(x, y) * 2. - .5) * r; o0 += texture(uA, q) * .25; o1 += texture(uB, q) * .25; } }`;
  /* the concrete of the wall, cast in panels, drawn once: the joints, the tie holes, the clouds in it. x -3400..3400, y 0..2000 */
  const FS_CONC = HEAD + `uniform vec2 uRes; out vec4 o;
void main() { vec2 p = gl_FragCoord.xy / uRes * vec2(6800., 2000.) - vec2(3400., -FL);
  float a = texture(uNoise, vec3(p * .00075, .5)).r, b = texture(uNoise, vec3(p * vec2(.0052, .0031), .2)).r;
  vec2 c = (p - vec2(170., FL + 30.)) / vec2(1180., 760.), f = fract(c), e = min(f, 1. - f) * vec2(1180., 760.), h = abs(f - .5) * vec2(1180., 760.) - vec2(380., 225.);
  float t = texture(uNoise, vec3(floor(c) * .31, .83)).r, j = min(smoothstep(1., 6., e.x), smoothstep(1., 6., e.y)), hole = smoothstep(9., 16., length(h));
  o = vec4(.66 * (.66 + .52 * a + .15 * (b - .5)) * (.88 + .24 * t) * mix(.5, 1., j) * mix(.62, 1., hole)); }`;
  /* the room, at full size: the wall and the wet floor with what it mirrors, the word, all behind the light in the haze */
  const FS_ROOM = HEAD + `#define MACEXP ${FILM ? ".72" : ".9"}
uniform vec2 uRes; uniform sampler2D uS0, uS1, uS2, uS3, uConc, uGrain; uniform float uExpo, uFlare, uTyH, uWhite, uMac; uniform vec2 uMacO; // uMacO: the room slides by behind a close-up, less than the phone does
out vec4 o;
vec2 concAt(vec2 p) { return (p + vec2(3400., -FL)) / vec2(6800., 2000.); }
vec3 wordLight(vec3 h, vec2 uv, float lit) { // from above, from the key, along its worked edges, and by its own turn in the count
  vec2 e = vec2(6. / uTyB.x, 12. / uTyB.y); float gx = wordAt(uv + vec2(e.x, 0.), 3.) - wordAt(uv - vec2(e.x, 0.), 3.), gy = wordAt(uv + vec2(0., e.y), 3.) - wordAt(uv - vec2(0., e.y), 3.);
  vec3 n = normalize(vec3(-gx, -gy, .85)); float g = texture(uGrain, h.xy * vec2(.0011, .0035)).r;
  vec3 c = vec3(mix(uTyL.x, uTyL.y, smoothstep(0., 1.05, uv.y)) * (.8 + .4 * g));
  c += max(dot(n, normalize(vec3(-.45, .75, .5))), 0.) * .1 + max(-gy, 0.) * .6 + max(gx, 0.) * .12;
  vec3 k = light(0, h); if (k.r + k.g + k.b > .002) c += k * shade(h + vec3(0., 0., 30.), uLp[0]) * .2 * (.35 + .65 * max(dot(n, normalize(uLp[0] - h)), 0.));
  float sw = uv.x + uv.y * .12 - (uTn.z * 1.1 - .3); c += exp(-sw * sw * 22.) * .55 * exp(-uTn.z * .9);
  return uTyC.rgb * c * lit * uTyC.w;
}
void main() {
  vec2 uv = gl_FragCoord.xy / uRes, s = (uv - .5) * uCam.zw; vec3 ro = uEye.xyz, rd = vec3(s - uCam.xy, -uEye.w);
  if (uMac > 0.) { // close up the room is far out of focus: what is left of it is where its light falls
    vec2 q = (uv - .5) * .62 + vec2(.5, .56) + uMacO; vec3 c = vec3(0.); float w = 0., j = hash(gl_FragCoord.xy) * 6.283;
    for (int i = 0; i < 14; i++) { float r = sqrt((float(i) + .5) / 14.), a = float(i) * 2.39996 + j; vec2 p = q + vec2(cos(a) * .5625, sin(a)) * r * .085; vec4 f = textureLod(uS0, p, 2.6); vec3 l = textureLod(uS2, p, 3.1).rgb * .95 * f.a + f.rgb; float g = 1. + 5. * dot(l, vec3(.33)); c += l * g; w += g; }
    o = vec4(dither(mix(film(c / w * uExpo * MACEXP), vec3(1., .965, .885), uWhite), gl_FragCoord.xy), 1.); return;
  }
  vec4 s0 = texture(uS0, uv), s1 = texture(uS1, uv); vec3 bloom = textureLod(uS2, uv, 4.4).rgb * .12;
  vec3 col, W = ro + rd * ((WZ - ro.z) / rd.z);
  if (W.y >= FL) col = texture(uS2, uv).rgb * textureLod(uConc, concAt(W.xy), 0.).r * 1.515 * s0.a + s0.rgb + bloom;
  else {
    float t = (FL - ro.y) / rd.y; vec3 F = ro + rd * t, dn = normalize(rd);
    // wet: pools as still as glass, and damp concrete between them that breaks up what it mirrors
    float n1 = texture(uGrain, F.xz * vec2(.00062, .0008)).r, n2 = texture(uGrain, F.xz * vec2(.0031, .0019)).g, pool = smoothstep(.38, .62, n1 + (n2 - .5) * .1);
    vec2 g = mix((texture(uGrain, F.xz * .0115).ba - .5) * .05, (texture(uGrain, F.xz * .0026 + uTm.x * vec2(.004, .003)).ba - .5) * .014, pool) * min(1., 1500. / (t * uEye.w));
    vec3 rr = reflect(dn, normalize(vec3(g.x, 1., g.y))); rr.y = max(rr.y, .004);
    // how far the mirrored thing is from the water decides how soft it is: sharp where they touch
    float rough = mix(.6, .06, pool), tw = (WZ - F.z) / rr.z, ms = log2(1. + rough * (30. + tw) * .0052);
    vec3 R = F + rr * tw; vec2 mu = (uCam.xy + uEye.w * (R.xy - ro.xy) / (ro.z - WZ)) / uCam.zw + .5; // where the eye would see that spot of the wall itself
    vec4 m0 = textureLod(uS0, mu, .6 + .7 * ms); vec3 re = textureLod(uS2, mu, .3 + ms).rgb * textureLod(uConc, concAt(R.xy), ms).r * 1.515 * m0.a + m0.rgb * .9;
    if (uTyA.w > .01) { vec3 h = wordHit(F, rr, 0.); if (h.z > 0. && abs(h.x - .5) < .52 && h.y < 1.02) { float up = h.y * uTyB.y, lod = 1. + log2(1. + up * (.004 + .03 * rough) * uTyH); float a = wordAt(h.xy, lod);
      re = mix(re, uTyC.rgb * uTyC.w * (.42 + .4 * h.y) + re * .3, a * uTyA.w * exp(-up * .0011)); } }
    for (int i = 0; i < 3; i++) { if (uPh[i].w < .02) continue; // the phones stand on it
      vec3 n = cross(uPr[i], uPu[i]); float q = dot(uPh[i].xyz - F, n) / dot(rr, n); if (q <= 0.) continue;
      vec3 h = F + rr * q - uPh[i].xyz; float b = dot(h, uPu[i]), up = b + HH, w = 4. + max(up, 0.) * (.03 + .5 * rough), a = dot(h, uPr[i]) + (texture(uGrain, F.xz * vec2(.0007, .0041) + uTm.x * .003).b - .5) * min(up, 260.) * .34; if (abs(a) > HW + w || up > HH * 2. + w) continue;
      float body = smoothstep(-w, w, HW - abs(a)) * smoothstep(-w * .6 - 3., w * .6 + 3., min(up, HH * 2. - up)), glass = smoothstep(-w, w, HW - 15. - abs(a)) * smoothstep(-w * .6, w, up - 17.);
      vec3 e = uPe[i] * glass * (.14 + .5 * exp(-max(up - 70., 0.) * .006)) * (.62 + .6 * smoothstep(.25, .75, texture(uGrain, F.xz * vec2(.0011, .0046) + uTm.x * vec2(.002, .004)).g)) * (n.z > 0. ? 1. : 0.);
      re = mix(re, e + re * .06, body * uPh[i].w * exp(-max(up, 0.) * .0016)); }
    float fr = mix(.66, 1., pool) * (.02 + .98 * pow(1. - max(-dn.y, 0.), 5.)); vec4 fl = texture(uS3, uv);
    col = (fl.rgb * uFloor.y * (.5 + n2) * mix(1., .42, pool) + re * fr * uFloor.x) * fl.a * s0.a + s0.rgb + bloom * .5;
  }
  if (uTyA.w > .003) { // the word: a face with a worked edge, and the thickness the eye sees past it
    vec3 h = wordHit(ro, rd, 0.); vec2 m = abs(h.xy - .5);
    if (m.x < .62 && m.y < .62) {
      float a = h.y < uTyU.z ? 0. : wordAt(h.xy, 0.);
      vec2 gt = textureLod(uType, vec2(h.x * uTyU.x, (1. - h.y) * uTyU.y), 0.).rg; float turn = gt.r > .02 ? gt.g / gt.r : 0.;
      float lit = .05 + .95 * smoothstep(0., .16, uTn.w - turn * .42), side = 0., dk = 0.;
      if (a < .99) { vec3 hb = wordHit(ro, rd, 104. + 34. * uTyL.w); for (int i = 8; i >= 1; i--) { vec2 q = mix(h.xy, hb.xy, float(i) * .125); float b = q.y < uTyU.z ? 0. : wordAt(q, 0.); side = max(side, b); dk = mix(dk, 1. - float(i) / 9.5, b); } }
      float halo = wordAt(clamp(h.xy, .001, .999), 5.6) * .8;
      if (h.y > 0.) col += uTyC.rgb * uTyC.w * halo * .03 * lit * uTyA.w * s1.a;
      vec3 sd = (uTyC.rgb * uTyC.w * uTyL.z + uLc[1] * .05 * (1. - .9 * uTyL.w) + uHor * .3) * (.25 + .85 * dk) * lit;
      col = mix(col, sd * s1.a + s1.rgb, side * uTyA.w);
      if (a > 0.) col = mix(col, wordLight(ro + rd * h.z, h.xy, lit) * s1.a + s1.rgb, a * uTyA.w);
    }
  }
  if (uFlare > .003) { // a hit: the lamp behind flares across the lens
    vec3 v = uLp[1] - ro; if (v.z < 0.) { vec2 c = uCam.xy + uEye.w * v.xy / -v.z, d = s - c; col += uLc[1] * uFlare * (exp(-abs(d.y) * .055) * exp(-abs(d.x) * .0016) * .16 + exp(-dot(d, d) * .000012) * .1); } }
  o = vec4(dither(mix(film(col * uExpo * (1. + 2.5 * uWhite * uWhite)), vec3(1., .965, .885), uWhite > 0. ? iris(uWhite, length(s) / 540.) : 0.), gl_FragCoord.xy), 1.);
}`;
  /* the phones' metal: the frame round the live glass, its thickness, its buttons */
  const VS_BODY = HEAD + `layout(location = 0) in vec3 aP; layout(location = 1) in vec3 aN;
uniform mat3 uR; uniform vec3 uC; uniform vec3 uS; out vec3 vW, vN; out float vF; // uS: units a pixel of it, the camera's zoom, 1 = seen through a long lens (no perspective)
void main() { vec3 r = uR * (aP * uS.x); float z = (uC.z + uDol) * uS.y + r.z, k = P_ / (P_ - z * (1. - uS.z)); vec2 q = uEye.xy + (uC.xy + r.xy - uEye.xy) * k, s = uS.y * (q - uEye.xy) + uCam.xy;
  gl_Position = vec4(s / (uCam.zw * .5), -z / 12000., 1.); vW = uC + r; vN = uR * aN; vF = aP.z; }`.replace(/P_/g, "1900.");
  const FS_BODY = HEAD + `in vec3 vW, vN; in float vF; uniform vec3 uRim; uniform float uExpo, uDim, uWhite; out vec4 o;
void main() { if (vF > -1.) { o = vec4(mix(vec3(.004, .005, .006), vec3(1., .965, .885), uWhite), 1.); return; } // behind the live glass (which may come a frame later than this: out of the flash it comes out of the light)
  vec3 n = normalize(vN), v = normalize(uEye.xyz - vW), r = reflect(-v, n); float nv = max(dot(n, v), 0.);
  // the studio it stands in: the room behind, two tall soft boxes, the floor's dark
  float up = smoothstep(-.55, .35, r.y); vec3 env = studio(vec3(r.xy, -abs(r.z) - .05)) + uRim * .05;
  env += uRim * (smoothstep(.16, 0., abs(r.x - .74)) * .95 + smoothstep(.2, 0., abs(r.x + .7)) * .75 + smoothstep(.3, .9, r.y) * .5) * up;
  vec3 c = env * (.5 + .5 * pow(1. - nv, 3.)) + vec3(.012);
  for (int i = 0; i < 3; i++) { vec3 l = uLp[i] - vW; c += light(i, vW) * (pow(max(dot(r, normalize(l)), 0.), 34.) * 1.5 + max(dot(n, normalize(l)), 0.) * .1); }
  c += uRim * uTm.y * .5 * pow(1. - nv, 2.);
  o = vec4(dither(mix(film(c * (1. - .8 * uDim) * uExpo), vec3(1., .965, .885), uWhite), gl_FragCoord.xy), 1.); }`;
  const VS_DUST = HEAD + `layout(location = 0) in vec4 aS; uniform float uPx, uDust; out vec3 vC; out float vR;
void main() { float t = uTm.x; vec3 p = vec3((aS.x - .5) * 4400., (aS.y - .04) * 1500., mix(-3000., 1250., aS.z));
  p.xy += vec2(34. * sin(t * .13 * (1. + aS.w) + aS.z * 40.) + t * (5. + 9. * aS.w), 22. * sin(t * .17 + aS.x * 50.) + t * (3. + 6. * aS.y) + uTn.y * (.5 + aS.w));
  p.x = mod(p.x + 2200., 4400.) - 2200.; p.y = mod(p.y, 1500.) + FL;
  float d = uEye.z - p.z; vec3 q = vec3(uCam.xy + uEye.w * (p.xy - uEye.xy) / d, d);
  float coc = abs(1. / d - 1. / 2050.) * 9000., r = (.5 + 1.3 * aS.w * aS.w) * uEye.w / d * .85 + coc;
  vec3 c = uHor * .02; vec3 ray = normalize(p - uEye.xyz);
  c += light(0, p) * (.35 + 1.5 * pow(max(dot(normalize(p - uLp[0]), -ray), 0.), 6.)) + light(2, p) * .35;
  vR = r * uPx; vC = c * uDust * (.5 + aS.w) * 1.5 / (1. + r * r * .16) * smoothstep(0., 260., d - 240.);
  gl_PointSize = d < 250. ? 0. : 2. * vR + 2.; gl_Position = d < 250. ? vec4(9.) : vec4(q.xy / (uCam.zw * .5), 0., 1.); }`;
  const FS_DUST = `#version 300 es
precision highp float; in vec3 vC; in float vR; out vec4 o;
void main() { float d = length(gl_PointCoord - .5) * (2. * vR + 2.); float a = smoothstep(vR + .8, max(vR - 1.2, 0.) * .55, d); o = vec4(pow(min(vC, 1.), vec3(1. / 2.)) * a * .3, 1.); }`;

  /* the flight: pictures and week words as slabs in a corridor of their own (F = its lens), then the speed as a blur that
     grows from the middle, each thing by how near it is */
  const VS_WALL = `#version 300 es
precision highp float; layout(location = 0) in vec4 iA; layout(location = 1) in vec4 iB; // x, y, distance, yaw; roll, width, layer (words: 100 + n, the wide ones: 50 + n), mirrored
uniform vec4 uV; uniform vec3 uW; out vec2 vU; out float vD, vL, vM, vY; out vec2 vH; // uV: half frame, lens, aspect of a word; uW: word scale, lift, shake
void main() { vec2 c = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2. - 1.; bool w = iB.z > 99.5; vec2 h = w ? vec2(iB.y * .5, iB.y * .5 * uV.w) : vec2(iB.y * .5, iB.y * (iB.z > 49.5 ? .28125 : .6667));
  vec2 l = c * h; float cr = cos(iB.x), sr = sin(iB.x); l = vec2(l.x * cr - l.y * sr, l.x * sr + l.y * cr); vec3 p = vec3(iA.x + l.x * cos(iA.w), iA.y + l.y, iA.z - l.x * sin(iA.w));
  if (iB.w > .5) p.y = -860. - p.y; vY = p.y; float d = max(p.z, 24.);
  gl_Position = vec4(p.x * uV.z / uV.x, p.y * uV.z / uV.y, 0., d); if (p.z < 24. && !w) gl_Position = vec4(p.x * uV.z / uV.x, p.y * uV.z / uV.y, 0., 24.);
  vU = vec2(c.x, -c.y) * .5 + .5; vD = iA.z; vL = iB.z; vM = iB.w; vH = h; }`;
  const FS_WALL = `#version 300 es
precision highp float; precision highp sampler2DArray; in vec2 vU, vH; in float vD, vL, vM, vY; uniform sampler2DArray uPics, uWords, uWide; uniform vec4 uG; uniform vec3 uInk, uWarm; uniform float uTone, uPix, uAl, uLand, uWhite, uAsp;
layout(location = 0) out vec4 o; layout(location = 1) out vec4 o1;
vec3 film(vec3 c) { c = c * (2.51 * c + .03) / (c * (2.43 * c + .59) + .14); return pow(clamp(c, 0., 1.), vec3(1. / 2.2)); }
void main() { // uG: how many pictures, flash, glow, bass
  vec3 c; float a, near = vL > 99.5 ? clamp((430. - vD) / 430., 0., 1.) * .8 : clamp(130. / vD, 0., 1.);
  if (vL > 99.5) {
    float n = vL - 100., k = fract(n) * 10.; n = floor(n); float bl = max(0., log2(max(1., 420. / vD)) * 2.);
    vec2 t = textureLod(uWords, vec3(vU, n), bl).rg; a = t.r * smoothstep(70., 260., vD); float dig = t.r > .02 ? t.g / t.r : 0.;
    c = mix(vec3(.95, .97, .96), vec3(.1, .74, .25), dig) * mix(.62, 1.06, 1. - vU.y) * (1. + uLand * .9);
    if (k > .5) c = c * (.16 - .01 * k) + uWarm * .05; // its thickness
    if (vM > .5) { a *= .5; c *= .22; }
  } else {
    vec2 p = (vU - .5) * vH * 2., q = abs(p) - vH + 20.; float sd = length(max(q, 0.)) + min(max(q.x, q.y), 0.) - 20., w = fwidth(sd) * (1. + 1.2 * max(0., 480. / vD - 1.)) + .01;
    a = smoothstep(w * .5, -w * .5, sd);
    if (vL > 49.5) { c = textureLod(uWide, vec3(vU, vL - 50.), max(0., log2(max(1., 420. / vD)) * 1.6)).rgb; c = c * 1.7 + c * c * .8; a *= smoothstep(70., 330., vD) * smoothstep(5200., 3400., vD);
      o = vec4(c, a * uAl); o1 = vec4(near * .55, 0., 0., a * uAl); return; }
    vec2 dx = dFdx(vU) * vec2(480., 640.), dy = dFdy(vU) * vec2(480., 640.); float lod = .5 * log2(max(dot(dx, dx), dot(dy, dy)));
    float foc = max(0., log2(max(1., 520. / vD)) * 2.2) + max(0., vD - 2600.) * .0006 + vM * (2.2 + max(0., -430. - vY) * .006);
    if (uG.x > .5) c = textureLod(uPics, vec3(vU, mod(vL, uG.x)), max(lod, 0.) + foc).rgb; else c = mix(vec3(.05, .07, .06), vec3(.2, .24, .22), 1. - vU.y);
    c = c * 1.5 + c * c * .5; c *= .82 + .5 * uG.y + .25 * uG.w; c += smoothstep(-5. - w, -1., sd) * .16 * uWarm; // a lit edge
    if (vM > .5) c *= .3 * exp((vY + 430.) * .0034);
    float f = exp(-max(0., vD - 300.) * .00036); c = mix(uInk + uWarm * uG.z * .16, c, f); a *= smoothstep(6200., 4600., vD);
    a *= smoothstep(30., 200., vD);
  }
  if (uTone > .5) c = mix(film(c), vec3(1., .965, .885), uWhite > 0. ? pow(uWhite, 1. + 2.4 * length(gl_FragCoord.xy * uPix * 2. - vec2(uAsp, 1.))) : 0.); o = vec4(c, a * uAl); o1 = vec4(near, 0., 0., a * uAl);
}`;
  const FS_WBG = `#version 300 es
precision highp float; uniform vec2 uRes; uniform vec4 uG; uniform vec3 uInk, uWarm; layout(location = 0) out vec4 o; layout(location = 1) out vec4 o1;
void main() { vec2 s = (gl_FragCoord.xy - uRes * vec2(.5, .5)) / uRes.y; float r = length(s * vec2(.8, 1.)), g = uG.z; 
  vec3 c = uInk + uWarm * (exp(-r * (7.5 - 5.2 * g)) * (.16 + 1.5 * g) + exp(-abs(s.y + .012) * 16.) * exp(-abs(s.x) * 2.4) * .13 * (1. + uG.w));
  o = vec4(c, 1.); o1 = vec4(0., 0., 0., 1.); }`;
  const FS_WPOST = `#version 300 es
precision highp float; uniform sampler2D uA, uB; uniform vec2 uRes; uniform vec4 uQ; uniform vec3 uWarm; uniform float uT; out vec4 o; // uQ: blur, flash, white-out, shake
vec3 film(vec3 c) { c = c * (2.51 * c + .03) / (c * (2.43 * c + .59) + .14); return pow(clamp(c, 0., 1.), vec3(1. / 2.2)); }
float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
void main() { vec2 uv = gl_FragCoord.xy / uRes, d = uv - .5; float j = hash(gl_FragCoord.xy + uT * 61.); vec3 c = vec3(0.); float w = 0.;
  float me = texture(uB, uv).r;
  float len = length(d * uRes) * uQ.x * 2.2; int n = int(clamp(ceil(len / 9.), 1., 11.)); // one sample for each 9 pixels it could smear over
  for (int i = 0; i < n; i++) { float k = (float(i) + (n > 1 ? j : .35)) / float(n) - .35, l = k * uQ.x; vec2 q = uv - d * l; float m = n > 1 ? max(textureLod(uB, q, 0.).r, me) : 0.;
    q = uv - d * l * m * 2.2; float a = 1. - .5 * abs(k); c += textureLod(uA, q, 0.).rgb * a; w += a; }
  c /= w; float ca = .0018 + .004 * uQ.x; c.r = mix(c.r, texture(uA, uv - d * ca * 2.).r, .35); c.b = mix(c.b, texture(uA, uv + d * ca * 2.).b, .35);
  c *= 1. - .62 * smoothstep(.28, .86, length(d * vec2(1.15, 1.)));
  c += uWarm * uQ.y * .16 * exp(-dot(d, d) * 9.);
  o = vec4(mix(film(c), vec3(1., .965, .885), uQ.z) + (j - .5) / 255., 1.); }`;

  /* ============================================================ the canvas */
  function program(gl, vs, fs) {
    const mk = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
    const p = gl.createProgram(), a = mk(gl.VERTEX_SHADER, vs), b = mk(gl.FRAGMENT_SHADER, fs);
    gl.attachShader(p, a); gl.attachShader(p, b); gl.linkProgram(p);
    return { p, a, b, u: null, gl };
  }
  function link(q) { // asked only after every program has been handed over, so they compile side by side
    const { gl, p } = q;
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error("world shader: " + (gl.getShaderInfoLog(q.a) || gl.getShaderInfoLog(q.b) || gl.getProgramInfoLog(p)));
    q.u = {};
    for (let i = 0, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i < n; i++) { const nm = gl.getActiveUniform(p, i).name; q.u[nm.replace(/\[0\]$/, "")] = gl.getUniformLocation(p, nm); }
  }
  const setv = (q, n, ...v) => { const l = q.u[n]; if (l == null) return; const gl = q.gl, a = v[0]; if (a && a.length != null) { const k = v[1]; gl["uniform" + k + "fv"](l, a); } else gl["uniform" + v.length + "f"](l, ...v); };
  const seti = (q, n, v) => { const l = q.u[n]; if (l != null) q.gl.uniform1i(l, v); };
  const QUAL = [{ lit: 4.6, fog: 6.4, steps: 8, px: 0.72 }, { lit: 4, fog: 5.6, steps: 10, px: 0.86 }, { lit: 3.4, fog: 5, steps: 11, px: 1 }, { lit: 3, fog: 4.4, steps: 13, px: 1.34 }];

  function buildGL() {
    if (G) return true;
    canvas = D.createElement("canvas"); canvas.id = "w3"; canvas.setAttribute("aria-hidden", "true");
    const gl = canvas.getContext("webgl2", { alpha: false, antialias: true, depth: true, stencil: false, powerPreference: "high-performance" });
    if (!gl || !gl.getExtension("EXT_color_buffer_float")) { canvas = null; return false; }
    const g = (G = { gl, q: 3, want: 3, w: 0, h: 0, ema: 12, bad: 0, good: 0, last: 0, lost: false });
    canvas.addEventListener("webglcontextlost", (e) => { e.preventDefault(); G.lost = true; });
    canvas.addEventListener("webglcontextrestored", () => { // everything it held is gone: the programs, the photos, the word
      const q = G.q; G = null; buildOn(gl); G.q = G.want = q; TY.dirty = true; if (wallPhotos) wallPhotos.queue = wallPhotos.all.slice();
      try { for (const p of Object.values(G.pr)) link(p); G.linked = true; } catch (err) { console.warn("stage-world:", err); }
    });
    buildOn(gl);
    return true;
  }
  function buildOn(gl) {
    const g = G || (G = { gl, q: 3, want: 3, w: 0, h: 0, ema: 12, bad: 0, good: 0, last: 0, lost: false });
    gl.getExtension("EXT_color_buffer_float"); // a lost context forgets it, and the light is kept in floats
    g.pr = { lit: program(gl, VS, FS_LIT), conc: program(gl, VS, FS_CONC), fog: program(gl, VS, FS_FOG), blur: program(gl, VS, FS_BLUR), room: program(gl, VS, FS_ROOM), body: program(gl, VS_BODY, FS_BODY), dust: program(gl, VS_DUST, FS_DUST),
      wall: program(gl, VS_WALL, FS_WALL), wbg: program(gl, VS, FS_WBG), wpost: program(gl, VS, FS_WPOST) };
    g.linked = false;
    let seed = 20; const rand = () => { seed = (seed + 0x6d2b79f5) | 0; let x = Math.imul(seed ^ (seed >>> 15), 1 | seed); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296; }; // the same clouds, water and dust every time: the light was set by eye
    g.empty = gl.createVertexArray();
    // the fog's grain: 48 cubed of soft noise that tiles
    const N = 48, data = new Uint8Array(N * N * N), oct = [[4, 0.56], [8, 0.29], [16, 0.15]], lat = oct.map(([f]) => Float32Array.from({ length: f * f * f }, rand));
    const sm = (x) => x * x * (3 - 2 * x);
    const ax = oct.map(([f]) => Array.from({ length: N }, (_, i) => { const p = (i / N) * f, a = Math.floor(p); return [a % f, (a + 1) % f, sm(p - a)]; }));
    for (let z = 0, n = 0; z < N; z++) for (let y = 0; y < N; y++) for (let x = 0; x < N; x++, n++) {
      let v = 0;
      for (let o = 0; o < 3; o++) {
        const f = oct[o][0], L = lat[o], [x0, x1, tx] = ax[o][x], [y0, y1, ty] = ax[o][y], [z0, z1, tz] = ax[o][z];
        const a = lerp(lerp(L[x0 + f * (y0 + f * z0)], L[x1 + f * (y0 + f * z0)], tx), lerp(L[x0 + f * (y1 + f * z0)], L[x1 + f * (y1 + f * z0)], tx), ty);
        const b = lerp(lerp(L[x0 + f * (y0 + f * z1)], L[x1 + f * (y0 + f * z1)], tx), lerp(L[x0 + f * (y1 + f * z1)], L[x1 + f * (y1 + f * z1)], tx), ty);
        v += lerp(a, b, tz) * oct[o][1];
      }
      data[n] = clamp((v - 0.5) * 1.5 + 0.5, 0, 1) * 255;
    }
    g.noise = gl.createTexture(); gl.bindTexture(gl.TEXTURE_3D, g.noise); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.R8, N, N, N, 0, gl.RED, gl.UNSIGNED_BYTE, data);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.REPEAT], [gl.TEXTURE_WRAP_T, gl.REPEAT], [gl.TEXTURE_WRAP_R, gl.REPEAT]]) gl.texParameteri(gl.TEXTURE_3D, k, v);
    // the same in two dimensions, four of them side by side and smaller with distance: the water and the damp of the floor
    const M2 = 256, d2 = new Uint8Array(M2 * M2 * 4), o2 = [[4, 0.5], [8, 0.27], [16, 0.15], [32, 0.08]], l2 = o2.map(([f]) => Float32Array.from({ length: f * f * 4 }, rand)), a2 = o2.map(([f]) => Array.from({ length: M2 }, (_, i) => { const p = (i / M2) * f, a = Math.floor(p); return [a % f, (a + 1) % f, sm(p - a)]; }));
    for (let y = 0, n = 0; y < M2; y++) for (let x = 0; x < M2; x++) for (let c = 0; c < 4; c++, n++) {
      let v = 0;
      for (let o = 0; o < 4; o++) { const f = o2[o][0], L = l2[o], [x0, x1, tx] = a2[o][x], [y0, y1, ty] = a2[o][y], q = (i, j) => L[(i + f * j) * 4 + c]; v += lerp(lerp(q(x0, y0), q(x1, y0), tx), lerp(q(x0, y1), q(x1, y1), tx), ty) * o2[o][1]; }
      d2[n] = clamp((v - 0.5) * 1.5 + 0.5, 0, 1) * 255;
    }
    g.grain = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, g.grain); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, M2, M2, 0, gl.RGBA, gl.UNSIGNED_BYTE, d2); gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
    const aniso = gl.getExtension("EXT_texture_filter_anisotropic"); if (aniso) gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, 4);
    // the word's texture
    if (!tc) { tc = D.createElement("canvas"); tc.width = 1536; tc.height = 896; }
    g.word = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, g.word); gl.texStorage2D(gl.TEXTURE_2D, 9, gl.RG8, tc.width, tc.height); texPar(gl, gl.TEXTURE_2D, true);
    // a phone's metal: rings round a rounded rectangle, then the buttons (native px of .device: 418 x 906, corner 66)
    const v = [], ix = [], hw = 209, hh = 453, R = 66, per = [];
    for (const [cx, cy, a0] of [[hw - R, hh - R, 0], [-(hw - R), hh - R, 90], [-(hw - R), -(hh - R), 180], [hw - R, -(hh - R), 270]]) for (let i = 0; i <= 14; i++) { const a = (a0 + (i / 14) * 90) * RAD; per.push([cx, cy, Math.cos(a), Math.sin(a)]); }
    const rings = [[-3, -0.6, 0, 1], [0.6, -1.4, 0.1, 0.995], [3.4, -2.4, 0.5, 0.866], [5.2, -5.2, 0.92, 0.39], [5.6, -9, 1, 0], [5.6, -39, 1, 0], [5.2, -43, 0.92, -0.39], [3.4, -46, 0.5, -0.866], [0, -47, 0, -1]], n = per.length;
    for (const [o, z, nr, nz] of rings) for (const [cx, cy, c, s] of per) v.push(cx + c * (R + o), cy + s * (R + o), z, c * nr, s * nr, nz);
    for (let r = 0; r < rings.length - 1; r++) for (let i = 0; i < n; i++) { const a = r * n + i, b = r * n + ((i + 1) % n), c = a + n, d = b + n; ix.push(a, c, b, b, c, d); }
    const cap = v.length / 6; v.push(0, 0, -0.6, 0, 0, 1); for (let i = 0; i < n; i++) ix.push(cap, i, (i + 1) % n);
    const boxAt = (x0, x1, y0, y1, z0, z1, nx) => { const b = v.length / 6, q = [[x0, y0, z1, nx * 0.5, 0, 0.86], [x1, y0, z1, nx, 0, 0.2], [x1, y1, z1, nx, 0, 0.2], [x0, y1, z1, nx * 0.5, 0, 0.86], [x1, y0, z0, nx, 0, -0.2], [x1, y1, z0, nx, 0, -0.2]]; for (const p of q) v.push(...p); ix.push(b, b + 1, b + 2, b, b + 2, b + 3, b + 1, b + 4, b + 5, b + 1, b + 5, b + 2); };
    boxAt(hw + 4, hw + 9.5, 139, 243, -32, -15, 1); boxAt(-hw - 4, -hw - 9.5, 211, 273, -32, -15, -1); boxAt(-hw - 4, -hw - 9.5, 127, 189, -32, -15, -1);
    g.body = gl.createVertexArray(); gl.bindVertexArray(g.body);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 24, 0); gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 24, 12);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(ix), gl.STATIC_DRAW); g.bodyN = ix.length;
    g.dust = gl.createVertexArray(); gl.bindVertexArray(g.dust); gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, Float32Array.from({ length: 260 * 4 }, rand), gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0);
    g.inst = gl.createVertexArray(); gl.bindVertexArray(g.inst); g.instB = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, g.instB); gl.bufferData(gl.ARRAY_BUFFER, 1024 * 32, gl.DYNAMIC_DRAW);
    for (const i of [0, 1]) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, 4, gl.FLOAT, false, 32, i * 16); gl.vertexAttribDivisor(i, 1); }
    gl.bindVertexArray(null);
    g.cards = null; g.fog = null; g.lit = null; g.conc = null; g.wallT = null; g.pics = null; g.wide = null; g.wideN = []; g.weeks = null; g.weeksN = 0; g.picsN = 0; g.w = 0;
    const T2 = gl.getExtension("EXT_disjoint_timer_query_webgl2"); g.tq = T2 ? { x: T2, pend: [], ms: 0 } : null;
  }
  function texPar(gl, t, mip) {
    gl.texParameteri(t, gl.TEXTURE_MIN_FILTER, mip ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR); gl.texParameteri(t, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(t, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(t, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }
  /* a frame buffer with textures: [internal format, mip levels] each */
  function target(gl, w, h, fmts) {
    const f = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    const tex = fmts.map(([fm, mips], i) => { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texStorage2D(gl.TEXTURE_2D, mips, fm, w, h); texPar(gl, gl.TEXTURE_2D, mips > 1); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, t, 0); return t; });
    gl.drawBuffers(fmts.map((_, i) => gl.COLOR_ATTACHMENT0 + i));
    return { f, tex, w, h };
  }
  const drop = (gl, t) => { if (t) { gl.deleteFramebuffer(t.f); t.tex.forEach((x) => gl.deleteTexture(x)); } };
  function size() {
    const g = G, gl = g.gl, q = QUAL[T.lobby ? 0 : g.q], dpr = Math.min(W.devicePixelRatio || 1, q.px), cap = Math.sqrt(2.7e6 / (innerWidth * innerHeight));
    const k = Math.min(q.px < 1 ? q.px : dpr, cap), w = Math.max(2, Math.round(innerWidth * k)), h = Math.max(2, Math.round(innerHeight * k)), part = (n) => [Math.round(innerWidth / U() / n), Math.round(innerHeight / U() / n)], [fw, fh] = part(q.fog), [lw, lh] = part(q.lit);
    if (w !== g.w || h !== g.h) { canvas.width = g.w = w; canvas.height = g.h = h; drop(gl, g.wallT); g.wallT = null; }
    if (!g.fog || g.fog.w !== fw || g.fog.h !== fh) { drop(gl, g.fog); drop(gl, g.fogB); g.fog = target(gl, fw, fh, [[gl.RGBA16F, 1], [gl.RGBA16F, 1]]); g.fogB = target(gl, fw, fh, [[gl.RGBA16F, 6], [gl.RGBA16F, 1]]); }
    if (!g.lit || g.lit.w !== lw || g.lit.h !== lh) { drop(gl, g.lit); g.lit = target(gl, lw, lh, [[gl.RGBA16F, 6], [gl.RGBA16F, 1]]); }
  }
  const bind = (gl, unit, kind, t) => { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(kind, t); };

  /* what every shader of the room knows: the eye, the light, the phones, the word */
  function common(q) {
    const c = M.cur, I = IX, en = FX.en, pu = FX.pulse, gl = q.gl, day = c[I.day], soft = 1 - 0.68 * day; // a room with its lights up swings less on the beat
    gl.useProgram(q.p);
    setv(q, "uEye", CAM.ex, CAM.ey, CAM.d, P); setv(q, "uCam", CAM.vx, CAM.vy, innerWidth / U(), innerHeight / U());
    setv(q, "uTm", T.t % 4000, pu, FX.bs, FX.lv); setv(q, "uTn", en, FX.rise || 0, TY.on ? T.t - TY.s0 : 9, TY.on ? T.t - TY.t0 : 9);
    const lift = 1 + (0.1 * FX.bs + 0.8 * pu + 0.5 * en) * soft;
    setv(q, "uSky", c[0] * lift, c[1] * lift, c[2] * lift);
    setv(q, "uHor", c[3] * lift + 0.04 * en, c[4] * lift + 0.2 * en, c[5] * lift + 0.08 * en);
    setv(q, "uHorP", c[6] * (1 + 0.6 * pu + 0.8 * en), c[7], c[8] * (1 + 0.4 * pu), c[9]); setv(q, "uFog", c[10], c[11], c[12], 0); setv(q, "uFloor", c[I.floor], c[I.floor + 1], c[I.wall]); setv(q, "uUp", c[I.up] * (1 + pu), c[I.up + 1] * (1 + pu), c[I.up + 2] * (1 + pu), c[I.up + 3]); setv(q, "uLit", FX.lit); setv(q, "uDol", CAM.dol);
    const lp = [], ld = [], lc = [], lk = [], lw = [], lb = [];
    for (let i = 0; i < 3; i++) {
      const b = I.l + i * I.lN, sw = Math.sin(T.t * (0.11 + 0.05 * i) + i * 2) * 70, f = c[b + 13], ax = c[b + 3] + f * FX.aim.x, x = c[b] + sw + f * FX.aim.x * 0.55;
      const d = [ax - x, c[b + 4] - c[b + 1], c[b + 5] - c[b + 2]], n = Math.hypot(...d) || 1, g = i === 1 ? 1 + (1.9 * pu + 1.1 * en + 0.3 * FX.bs) * soft : 1 + (0.7 * pu + 0.45 * en + 0.12 * FX.lv) * (1 - 0.4 * day);
      lp.push(x, c[b + 1], c[b + 2]); ld.push(d[0] / n, d[1] / n, d[2] / n); lc.push(c[b + 6] * g, c[b + 7] * g + (i === 1 ? 0.7 * en : 0), c[b + 8] * g + (i === 1 ? 0.25 * en : 0)); lk.push(c[b + 9], c[b + 10], c[b + 11], c[b + 12]); lw.push(c[b + 14], c[b + 15], c[b + 16], c[b + 17]); lb.push(c[b + 18], c[b + 19], c[b + 20], 0);
    }
    setv(q, "uLp", lp, 3); setv(q, "uLd", ld, 3); setv(q, "uLc", lc, 3); setv(q, "uLk", lk, 4); setv(q, "uLw", lw, 4); setv(q, "uLb", lb, 4);
    const ph = [], pr = [], pu2 = [], pe = [];
    for (let i = 0; i < 3; i++) {
      const p = !MC.on && G.seen && G.seen[i];
      if (!p) { ph.push(0, 0, -9000, 0); pr.push(1, 0, 0); pu2.push(0, 1, 0); pe.push(0, 0, 0); continue; }
      const r = qrot(p.q, [1, 0, 0]), u = qrot(p.q, [0, -1, 0]), e = p.emit * (1 - p.pose.dim) * p.seen * (1 - FX.dark);
      ph.push(p.pose.x, p.pose.y, p.pose.z, p.seen); pr.push(r[0], -r[1], r[2]); pu2.push(u[0], -u[1], u[2]); pe.push(e * 0.94, e, e * 0.98);
    }
    setv(q, "uPh", ph, 4); setv(q, "uPr", pr, 3); setv(q, "uPu", pu2, 3); setv(q, "uPe", pe, 3);
    if (TY.on && TY.place) {
      // it leaves the way it came, through the floor, and faster
      const age = T.t - TY.t0, off = clamp((T.t - TY.t1) / 0.3, 0, 1), down = off * off * off * 1.06, em = TY.em.x, h = TY.hU * em, rise = 1 - outExpo(age / 0.6), y = FLOOR - PAD * em - (rise * 1.04 + down) * (TY.hU - PAD) * em, a = TY.yaw.x * RAD;
      setv(q, "uTyA", TY.x.x, y, TYPE_Z, off < 1 ? clamp(age / 0.05, 0, 1) : 0); setv(q, "uTyB", (TY.wU * em) / 2, h, Math.cos(a), Math.sin(a));
      setv(q, "uTyC", c[I.type], c[I.type + 1], c[I.type + 2], (c[I.type + 3] * 1.05 * (1 + 0.5 * pu + 0.06 * FX.bs)) / Math.max(0.2, c[I.expo])); setv(q, "uTyU", TY.uv[0], TY.uv[1], (FLOOR - y) / h, 0);
    } else { setv(q, "uTyA", 0, -9999, TYPE_Z, 0); setv(q, "uTyB", 1, 1, 1, 0); setv(q, "uTyC", 0, 0, 0, 0); setv(q, "uTyU", 1, 1, 0, 0); }
    setv(q, "uTyL", c[I.face], c[I.face + 1], c[I.face + 2], day); seti(q, "uNoise", 0); seti(q, "uType", 1);
  }

  function drawRoom() {
    const g = G, gl = g.gl, pr = g.pr, c = M.cur;
    gl.bindVertexArray(g.empty); gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST);
    bind(gl, 0, gl.TEXTURE_3D, g.noise); bind(gl, 1, gl.TEXTURE_2D, g.word);
    if (TY.dirty) { TY.dirty = false; gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RG, gl.UNSIGNED_BYTE, tc); gl.generateMipmap(gl.TEXTURE_2D); }
    if (!g.conc) { // once
      g.conc = target(gl, 2720, 800, [[gl.R8, 8]]); gl.useProgram(pr.conc.p); setv(pr.conc, "uRes", 2720, 800); seti(pr.conc, "uNoise", 0); gl.bindFramebuffer(gl.FRAMEBUFFER, g.conc.f); gl.viewport(0, 0, 2720, 800); gl.drawArrays(gl.TRIANGLES, 0, 3);
      bind(gl, 8, gl.TEXTURE_2D, g.conc.tex[0]); gl.generateMipmap(gl.TEXTURE_2D);
    }
    common(pr.lit); setv(pr.lit, "uRes", g.lit.w, g.lit.h); gl.bindFramebuffer(gl.FRAMEBUFFER, g.lit.f); gl.viewport(0, 0, g.lit.w, g.lit.h); gl.drawArrays(gl.TRIANGLES, 0, 3);
    bind(gl, 7, gl.TEXTURE_2D, g.lit.tex[1]); bind(gl, 6, gl.TEXTURE_2D, g.lit.tex[0]); gl.generateMipmap(gl.TEXTURE_2D);
    common(pr.fog); setv(pr.fog, "uRes", g.fog.w, g.fog.h); gl.uniform1i(pr.fog.u.uSteps, QUAL[T.lobby ? 0 : g.q].steps);
    gl.bindFramebuffer(gl.FRAMEBUFFER, g.fog.f); gl.viewport(0, 0, g.fog.w, g.fog.h); gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.useProgram(pr.blur.p); setv(pr.blur, "uRes", g.fog.w, g.fog.h); seti(pr.blur, "uA", 2); seti(pr.blur, "uB", 3);
    bind(gl, 2, gl.TEXTURE_2D, g.fog.tex[0]); bind(gl, 3, gl.TEXTURE_2D, g.fog.tex[1]);
    gl.bindFramebuffer(gl.FRAMEBUFFER, g.fogB.f); gl.drawArrays(gl.TRIANGLES, 0, 3);
    bind(gl, 3, gl.TEXTURE_2D, g.fogB.tex[1]); bind(gl, 2, gl.TEXTURE_2D, g.fogB.tex[0]); gl.generateMipmap(gl.TEXTURE_2D); bind(gl, 8, gl.TEXTURE_2D, g.conc.tex[0]); bind(gl, 9, gl.TEXTURE_2D, g.grain);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, g.w, g.h); gl.clearDepth(1); gl.clear(gl.DEPTH_BUFFER_BIT);
    const ex = c[IX.expo];
    common(pr.room); setv(pr.room, "uRes", g.w, g.h); setv(pr.room, "uExpo", ex); setv(pr.room, "uFlare", FX.pulse * FX.pulse); setv(pr.room, "uWhite", clamp(FX.flash, 0, 1)); setv(pr.room, "uMac", MC.on ? 1 : 0); setv(pr.room, "uMacO", MC.on && FILM ? MC.x.x * 0.0004 + (T.t - MC.t0) * 0.004 * MC.drift : 0, MC.on && FILM ? MC.y.x * 0.00034 : 0); setv(pr.room, "uTyH", (tc.height / 1000) * 1.4); seti(pr.room, "uS0", 2); seti(pr.room, "uS1", 3); seti(pr.room, "uS2", 6); seti(pr.room, "uS3", 7); seti(pr.room, "uConc", 8); seti(pr.room, "uGrain", 9);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (!MC.on && CD.list.length && CD.seen && CD.seen.length) { if (!g.cards) g.cards = cardGL(gl); drawCards(g.cards, true); }
    // the phones' metal, the far ones first
    gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.bindVertexArray(g.body);
    const b = pr.body; common(b); setv(b, "uRim", c[IX.rim] * (1 + FX.en), c[IX.rim + 1] * (1 + 1.3 * FX.en), c[IX.rim + 2] * (1 + FX.en)); setv(b, "uExpo", Math.max(ex, 0.9)); setv(b, "uWhite", clamp(FX.flash, 0, 1));
    for (const p of [...(g.seen || [])].sort((x, y) => x.pose.z - y.pose.z)) {
      if (p.seen < 0.06) continue;
      const X = qrot(p.q, [1, 0, 0]), Y = qrot(p.q, [0, -1, 0]), Z = qrot(p.q, [0, 0, 1]); // y up: the rows of y change sign
      gl.uniformMatrix3fv(b.u.uR, false, [X[0], -X[1], X[2], Y[0], -Y[1], Y[2], Z[0], -Z[1], Z[2]]);
      setv(b, "uC", p.pose.x, p.pose.y, p.pose.z); setv(b, "uS", (PH / p.h0) * (p.pose.k || 1), CAM.z, p.pose.k ? 1 : 0); setv(b, "uDim", clamp(p.pose.dim + 1 - p.seen, 0, 1));
      gl.clear(gl.DEPTH_BUFFER_BIT); gl.drawElements(gl.TRIANGLES, g.bodyN, gl.UNSIGNED_SHORT, 0);
    }
    gl.disable(gl.DEPTH_TEST);
    if (c[IX.dust] > 0.01 && !MC.on) {
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); gl.bindVertexArray(g.dust); const d = pr.dust; common(d); setv(d, "uPx", (g.h / innerHeight) * U()); setv(d, "uDust", c[IX.dust] * (0.35 + 0.65 * ex) * (1 + FX.en));
      gl.drawArrays(gl.POINTS, 0, 260); gl.disable(gl.BLEND);
    }
    gl.bindVertexArray(null);
  }

  /* ------------------------------------------------------------ the flight, drawn */
  function wallTextures() {
    const g = G, gl = g.gl;
    const arr = (w, h, n, f) => { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D_ARRAY, t); gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 10, f, w, h, n); texPar(gl, gl.TEXTURE_2D_ARRAY, true); return t; };
    gl.activeTexture(gl.TEXTURE4);
    if (!g.pics) { g.pics = arr(480, 640, 17, gl.SRGB8_ALPHA8); g.picsN = 0; g.picsDirty = false; }
    if (wallPhotos && wallPhotos.queue.length && g.picsN < 17) { // one a frame: no hitch
      const b = wallPhotos.queue.shift(); gl.bindTexture(gl.TEXTURE_2D_ARRAY, g.pics); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, g.picsN++, 480, 640, 1, gl.RGBA, gl.UNSIGNED_BYTE, b); g.picsDirty = true;
    }
    if (!g.wide) { g.wide = arr(WIW, WIH, 3, gl.SRGB8_ALPHA8); g.wideN = []; }
    const k = wallPhotos && !wallPhotos.queue.length ? wallPhotos.wide.findIndex((b, i) => b && !g.wideN[i]) : -1;
    if (k >= 0) { gl.bindTexture(gl.TEXTURE_2D_ARRAY, g.wide); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, k, WIW, WIH, 1, gl.RGBA, gl.UNSIGNED_BYTE, wallPhotos.wide[k]); gl.generateMipmap(gl.TEXTURE_2D_ARRAY); g.wideN[k] = true; }
    if (g.picsDirty && !(wallPhotos && wallPhotos.queue.length)) { gl.bindTexture(gl.TEXTURE_2D_ARRAY, g.pics); gl.generateMipmap(gl.TEXTURE_2D_ARRAY); g.picsDirty = false; }
  }
  const WW = 1024, WHT = 416;
  function weekWords(n) {
    const g = G, gl = g.gl; if (g.weeksN === n) return;
    if (g.weeks) gl.deleteTexture(g.weeks);
    const t = (g.weeks = gl.createTexture()); gl.activeTexture(gl.TEXTURE5); gl.bindTexture(gl.TEXTURE_2D_ARRAY, t); gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 9, gl.RG8, WW, WHT, n); texPar(gl, gl.TEXTURE_2D_ARRAY, true);
    const c = D.createElement("canvas"); c.width = WW; c.height = WHT; const x = c.getContext("2d");
    for (let i = 0; i < n; i++) {
      x.fillStyle = "#000"; x.fillRect(0, 0, WW, WHT); setFont(x, 200); const a = "WEEK ", b = String(i + 1), w = x.measureText(a + b).width, px = Math.min((200 * (WW - 120)) / w, (WHT - 70) / CAP); setFont(x, px);
      const x0 = (WW - x.measureText(a + b).width) / 2, y = (WHT + CAP * px) / 2; x.fillStyle = "#f00"; x.fillText(a, x0, y); x.fillStyle = "#ff0"; x.fillText(b, x0 + x.measureText(a).width, y);
      gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, i, WW, WHT, 1, gl.RG, gl.UNSIGNED_BYTE, c);
    }
    gl.generateMipmap(gl.TEXTURE_2D_ARRAY); g.weeksN = n;
  }
  function wallInstances(tail) {
    const t = T.t - WL.t0, s = WL.path(t), out = [], n = WL.marks.length;
    for (const q of WL.list) { const d = -q.z - s; if (d < 40 || d > 6200) continue; const a = [q.x, q.y, d, q.yaw * RAD, q.roll * RAD, q.w, q.img]; if (tail && (Math.abs(q.x) < 560 || d > 3000)) continue; if (!tail) out.push([...a, 1]); out.push([...a, 0]); }
    if (!tail) {
      let k = -1; WL.marks.forEach((m, i) => { if (t >= m) k = i; });
      if (k >= 0) { // the week flies just ahead of us, between the two walls; as the next one is due we go through it
        const age = t - WL.marks[k], x = age / (WL.ends[k] - WL.marks[k]), go = clamp((x - 0.66) / 0.34, 0, 1), d = lerp(640 - 110 * x, 60, Math.pow(go, 2.3)) + 900 * Math.exp(-age * 24);
        if (d > 64) { for (let j = 8; j >= 0; j--) out.push([0, 26, d + j * 8, 0, 0, 1330, 100 + k + j / 10, 0]); out.push([0, 26, d, 0, 0, 1330, 100 + k, 1]); }
      }
    }
    if (!tail) for (let i = 0; i < 3; i++) if (G.wideN[i] && WL.marks[i + 1] != null) { // a wide one comes up behind the week we fly through, fills the frame as the next one lands, and then we are through it as well
      const a = t - WL.marks[i + 1] + 0.52; if (a < 0 || a > 0.9) continue;
      const d = a < 0.34 ? 620 + 4400 * Math.pow(1 - a / 0.34, 2.1) : 620 * (1 - 0.09 * (a - 0.34)) - 560 * Math.pow(clamp((a - 0.62) / 0.26, 0, 1), 2.2); if (d > 66) out.push([0, 0, d, 0, 0, 2060, 50 + i, 0]);
    }
    const z = (q) => (q[6] > 99 ? Math.min(q[2], 250) + (q[2] - 60) * 1e-3 : q[2]); // the word stays readable: only what whips past the lens comes in front of it
    return out.sort((a, b) => b[7] - a[7] || z(b) - z(a));
  }
  function drawWallItems(list, tone, alpha, fw, fh, glow) {
    const g = G, gl = g.gl, q = g.pr.wall, t = T.t - WL.t0, c = M.cur;
    if (!list.length) return;
    gl.useProgram(q.p); gl.bindVertexArray(g.inst); gl.bindBuffer(gl.ARRAY_BUFFER, g.instB);
    const L = list.slice(-1000).map((q) => (q.length > 8 ? q.slice(0, 8) : q)); gl.bufferSubData(gl.ARRAY_BUFFER, 0, new Float32Array(L.flat()));
    bind(gl, 4, gl.TEXTURE_2D_ARRAY, g.pics); bind(gl, 5, gl.TEXTURE_2D_ARRAY, g.weeks); bind(gl, 10, gl.TEXTURE_2D_ARRAY, g.wide); seti(q, "uPics", 4); seti(q, "uWords", 5); seti(q, "uWide", 10);
    let land = 9; for (const m of WL.marks) if (t >= m) land = t - m;
    const a = innerWidth / innerHeight; setv(q, "uV", 540 * a, 540, 640, WHT / WW); setv(q, "uG", g.picsN, Math.exp(-land * 5), glow, FX.bs); setv(q, "uLand", Math.exp(-land * 7)); setv(q, "uInk", 0.006, 0.0075, 0.012); setv(q, "uWarm", 1, 0.62, 0.3);
    setv(q, "uTone", tone ? 1 : 0); setv(q, "uPix", 1 / fh); setv(q, "uWhite", clamp(FX.flash, 0, 1)); setv(q, "uAsp", a); setv(q, "uAl", alpha); void c; void fw;
    gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, L.length); gl.disable(gl.BLEND); gl.bindVertexArray(null);
  }
  function drawWall() {
    const g = G, gl = g.gl, t = T.t - WL.t0, v = WL.speed(t);
    if (!g.wallT) g.wallT = target(gl, g.w, g.h, [[gl.R11F_G11F_B10F, 1], [gl.R8, 1]]);
    const glow = ss(0, 0.4, t) * 0.12 + Math.pow(clamp((t - (WL.dur - 0.9)) / 0.9, 0, 1), 2.4), white = Math.pow(clamp((t - (WL.dur - 0.17)) / 0.17, 0, 1), 2);
    gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND); gl.bindVertexArray(g.empty);
    gl.bindFramebuffer(gl.FRAMEBUFFER, g.wallT.f); gl.viewport(0, 0, g.w, g.h);
    const b = g.pr.wbg; gl.useProgram(b.p); setv(b, "uRes", g.w, g.h); setv(b, "uG", 0, 0, glow, FX.bs); setv(b, "uInk", 0.006, 0.0075, 0.012); setv(b, "uWarm", 1, 0.62, 0.3); gl.drawArrays(gl.TRIANGLES, 0, 3);
    drawWallItems(wallInstances(false), false, 1, g.w, g.h, glow);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.bindVertexArray(g.empty);
    const q = g.pr.wpost; gl.useProgram(q.p); bind(gl, 2, gl.TEXTURE_2D, g.wallT.tex[0]); bind(gl, 3, gl.TEXTURE_2D, g.wallT.tex[1]); seti(q, "uA", 2); seti(q, "uB", 3);
    let land = 9; for (const m of WL.marks) if (t >= m) land = t - m;
    setv(q, "uRes", g.w, g.h); setv(q, "uQ", clamp((v - 1400) / 8000, 0, 1) * 0.4, Math.exp(-land * 9), white, 0); setv(q, "uWarm", 1, 0.62, 0.3); setv(q, "uT", t % 7); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.bindVertexArray(null);
  }

  /* ============================================================ the cards
     Pieces of the app (pictures of its own elements, /__stage/cards/cards.json) that leave a phone's glass and stand in the room.
     They are drawn on a canvas of their own in front of the live phones (the phones are page elements, so nothing the room's canvas
     draws can pass in front of them); the floor's mirror of them is drawn by the room. One picture = one upload, one a frame. */
  const CD = { list: [], meta: null, loading: null, imgs: new Map(), cv: null, G: null, dead: 0, n: 0, on: false };
  const LIFT = 0.42, FLY = 4.6; // seconds off the glass; how briskly it finds its place (1/s)
  function loadCards() {
    if (CD.loading) return CD.loading;
    return (CD.loading = (async () => {
      const r = await fetch("/__stage/cards/cards.json", { cache: "no-store" }).catch(() => null); let j = null; try { j = r && r.ok && r.status !== 204 ? await r.json() : null; } catch {}
      if (!j) { CD.loading = null; CD.retry = performance.now(); return null; }
      CD.meta = j.cards && typeof j.cards === "object" ? j.cards : j;
      for (const [name, m] of Object.entries(CD.meta)) if (m && typeof m.url === "string" && m.url.startsWith("/__stage/cards/")) await picture(name, m);
      return CD.meta;
    })());
  }
  /* what the picture's own corners say: how round they are, and the colour its transparent parts stand on (a dark card has no white corners) */
  function cardSkin(b, scale) {
    const n = Math.round(Math.min(44 * scale, b.width / 2, b.height / 2)), c = new OffscreenCanvas(n * 2, n * 2), g = c.getContext("2d", { willReadFrequently: true }), W1 = b.width - n, H1 = b.height - n;
    [[0, 0], [W1, 0], [0, H1], [W1, H1]].forEach(([x, y], i) => g.drawImage(b, x, y, n, n, (i & 1) * n, (i >> 1) * n, n, n));
    const d = g.getImageData(0, 0, n * 2, n * 2).data, px = (x, y) => (y * n * 2 + x) * 4; let r = 0;
    for (const [x0, y0, dx, dy] of [[0, 0, 1, 1], [2 * n - 1, 0, -1, 1], [0, 2 * n - 1, 1, -1], [2 * n - 1, 2 * n - 1, -1, -1]]) { let i = 0; while (i < n - 1 && d[px(x0 + dx * i, y0 + dy * i) + 3] < 128) i++; r = Math.max(r, i / 0.293 / scale); }
    const at = px(n - 1, Math.min(n - 1, Math.round(4 * scale))), a = d[at + 3] / 255;
    return { r: clamp(r, 10, 34), base: a > 0.5 ? [d[at] / 255, d[at + 1] / 255, d[at + 2] / 255] : [1, 1, 1] };
  }
  async function picture(name, m) {
    if (CD.imgs.has(name)) return CD.imgs.get(name);
    try {
      const b = await (await fetch(m.url)).blob(), full = await createImageBitmap(b, { premultiplyAlpha: "none" }), scale = Number(m.scale) || 3, k = Math.min(1, 1440 / full.width, 1300 / full.height), skin = cardSkin(full, scale);
      const img = k < 1 ? await createImageBitmap(full, { resizeWidth: Math.round(full.width * k), resizeHeight: Math.round(full.height * k), resizeQuality: "high", premultiplyAlpha: "none" }) : full;
      const small = await createImageBitmap(full, { resizeWidth: Math.max(8, full.width >> 2), resizeHeight: Math.max(8, full.height >> 2), resizeQuality: "medium", premultiplyAlpha: "none" });
      const o = { img, small, w: full.width / scale, h: full.height / scale, r: Number(m.radius) >= 0 && m.radius != null ? Number(m.radius) : skin.r, base: skin.base, rect: m.rect || null }; if (full !== img) full.close(); CD.imgs.set(name, o); return o;
    } catch { return null; }
  }
  const CVS = `#version 300 es
precision highp float; layout(location = 0) in vec4 aC; layout(location = 1) in vec4 aR; // corner and direction; how far out, how deep, the normal (out, front)
uniform mat3 uM; uniform vec3 uC, uEye, uLens; uniform vec4 uS; uniform vec2 uVp; uniform float uMir, uSoft; out vec3 vW, vN; out vec2 vU, vQ; out float vF; // uS: half width, half height, corner, thickness; uLens: P, half frame
void main() { vec2 q = aC.xy * (uS.xy - uS.z) + aC.zw * max(uS.z + aR.x, 0.) + aC.xy * uSoft; vec3 p = uC + uM * vec3(q, aR.y < -.5 ? -uS.w * (-aR.y - .5) * 2. : aR.y * 3.); vN = uM * vec3(aC.zw * aR.z, aR.w);
  vU = q / uS.xy * vec2(.5, -.5) + .5; vQ = q; vF = aR.y > -.3 ? aR.w : min(aR.w, 0.); vW = p; if (uMir > 0.) p.y = -904. - p.y;
  float d = max(uEye.z - p.z, 40.); gl_Position = vec4((uVp * d + uLens.x * (p.xy - uEye.xy)) / uLens.yz, d - 120., d); }`;
  const CFS = `#version 300 es
precision highp float; in vec3 vW, vN; in vec2 vU, vQ; in float vF; uniform sampler2D uT; uniform vec3 uEye, uKey, uTint, uShade, uBase; uniform vec4 uS; uniform float uA, uMir, uSoft, uGlow; out vec4 o;
void main() {
  if (uSoft > 0.) { vec2 q = abs(vQ) - uS.xy + uS.z; float d = length(max(q, 0.)) + min(max(q.x, q.y), 0.) - uS.z, a = smoothstep(uSoft, -uSoft * .7, d); o = vec4(0., 0., 0., a * a * uA); return; }
  vec3 n = normalize(vN), v = normalize(uEye - vW), l = normalize(uKey - vW), r = reflect(-v, n); float df = max(dot(n, l), 0.), up = n.y;
  vec3 room = uShade * (.5 + .5 * up) + .1; float box = smoothstep(.24, 0., abs(r.x - .5)) + smoothstep(.2, 0., abs(r.x + .62)); // two soft lights stand at its sides
  vec3 c;
  if (vF > .985) { vec4 t = texture(uT, vU, -.7); c = mix(uBase, t.rgb, t.a);
    c *= mix(vec3(1.), uTint, .06) * (.87 + .17 * df + .03 * (vU.y < .5 ? .5 - vU.y : 0.)); c += (.035 * box + .09 * pow(max(dot(r, l), 0.), 18.)) * c + uGlow * .25;
  } else { c = room + vec3(.34) * df * uTint + box * .55 * uTint + pow(max(up, 0.), 2.) * .5 + .12 * pow(1. - max(dot(n, v), 0.), 3.); c = mix(min(c, vec3(1.)), uBase * (.84 + .17 * df), smoothstep(.2, .95, vF) * .75); }
  float a = uA; if (uMir > 0.) { float h = vW.y + 452.; a *= .34 * exp(-max(h, 0.) / 210.) * step(0., h); c *= .8; }
  o = vec4(clamp(c, 0., 1.) * a, a); }`;
  /* the rounded slab: rings from its face round its worked edge to its back */
  function cardGL(gl) {
    const pr = program(gl, CVS, CFS), v = [], ix = [], per = [];
    for (const [cx, cy, a0] of [[1, 1, 0], [-1, 1, 90], [-1, -1, 180], [1, -1, 270]]) for (let i = 0; i <= 8; i++) { const a = (a0 + (i / 8) * 90) * RAD; per.push([cx, cy, Math.cos(a), Math.sin(a)]); }
    const rings = [[-1.6, 0, 0, 1], [-1.6, 0, 0.35, 0.93], [-0.4, -0.2, 0.75, 0.66], [0, -0.5, 1, 0], [0, -0.95, 1, 0], [-1.2, -1, 0, -1]], n = per.length;
    for (const [o, z, nr, nz] of rings) for (const p of per) v.push(...p, o, z, nr, nz);
    for (let r = 1; r < rings.length - 1; r++) for (let i = 0; i < n; i++) { const a = r * n + i, b = r * n + ((i + 1) % n); ix.push(a, a + n, b, b, a + n, b + n); }
    const cap = v.length / 8; v.push(0, 0, 0, 0, 0, 0, 0, 1); for (let i = 0; i < n; i++) ix.push(cap, i, (i + 1) % n);
    const vao = gl.createVertexArray(); gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 32, 0); gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 32, 16);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(ix), gl.STATIC_DRAW); gl.bindVertexArray(null);
    return { gl, pr, vao, n: ix.length, tex: new Map() };
  }
  function cardTex(c, name, small) {
    const gl = c.gl, o = CD.imgs.get(name); if (c.tex.has(name) || !o) return c.tex.get(name);
    const t = gl.createTexture(), b = small ? o.small : o.img; gl.activeTexture(gl.TEXTURE0 + 11); gl.bindTexture(gl.TEXTURE_2D, t); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, b); gl.generateMipmap(gl.TEXTURE_2D); texPar(gl, gl.TEXTURE_2D, true);
    const an = gl.getExtension("EXT_texture_filter_anisotropic"); if (an && !small) gl.texParameterf(gl.TEXTURE_2D, an.TEXTURE_MAX_ANISOTROPY_EXT, 8);
    c.tex.set(name, t); return t;
  }
  function cardCanvas() {
    if (CD.cv) return CD.G;
    const cv = D.createElement("canvas"); cv.id = "w3-cards"; cv.setAttribute("aria-hidden", "true"); cv.style.display = "none";
    const gl = cv.getContext("webgl2", { alpha: true, premultipliedAlpha: true, antialias: true, depth: true, stencil: false, powerPreference: "high-performance" }); if (!gl) return null;
    CD.cv = cv; D.body.appendChild(cv); CD.G = cardGL(gl); link(CD.G.pr); return CD.G;
  }

  /* where a set stands: {x, y, z, yaw, pitch, roll, s (units a css px)} each, inside a box of the frame [x0, y0, x1, y1] in units */
  function cardPlaces(set, kind, B) {
    const n = set.length, W0 = B[2] - B[0], H0 = B[3] - B[1], cx = (B[0] + B[2]) / 2, cy = (B[1] + B[3]) / 2, mw = Math.max(...set.map((c) => c.o.w)), mh = Math.max(...set.map((c) => c.o.h)), turn = clamp(-cx / 70, -11, 11);
    if (kind === "grid") {
      let best = null; for (let k = 1; k <= Math.min(n, 5); k++) { const rows = Math.ceil(n / k), s = Math.min((W0 - 54 * (k - 1)) / (k * mw), (H0 - 34 * (rows - 1)) / (rows * mh), 2.4); if (!best || s > best.s * 1.02) best = { s, k, rows }; }
      const { s, k, rows } = best; return set.map((c, i) => { const r = Math.floor(i / k), m = r === rows - 1 ? n - r * k : k, q = i - r * k - (m - 1) / 2, e = r - (rows - 1) / 2; return { x: cx + q * (mw * s + 54), y: cy - e * (mh * s + 34), z: 12 * Math.abs(q), yaw: turn - q * 3, pitch: e * 2.4, roll: 0, s }; });
    }
    if (kind === "fan") { // a hand of cards, dealt sideways when they are tall, downwards when they are flat; the last one on top
      const tall = set.reduce((a, c) => a + c.o.w / c.o.h, 0) / n < 1.15;
      if (tall) {
        const e = n > 1 ? Math.min(0.74, 2.1 / n) : 0, s = Math.min(W0 / (mw * (1 + e * (n - 1)) + 40), (H0 * 0.97) / mh, 2.3), st = mw * s * e;
        return set.map((c, i) => { const u = i - (n - 1) / 2; return { x: cx + u * st, y: cy - u * u * 9 + 6, z: i * 62 - 60, yaw: turn * 1.2 - u * 4, pitch: 0.6, roll: -u * 2.6, s }; });
      }
      const lap = 0.9, sum = set.reduce((a, c) => a + c.o.h, 0), run = sum * lap + (1 - lap) * (set[0].o.h + set[n - 1].o.h) / 2, s = Math.min((W0 * 0.86) / mw, (H0 * 0.94) / run, 2.5); let y = cy + (run * s) / 2;
      return set.map((c, i) => { const u = i - (n - 1) / 2, h = c.o.h * s, p = { x: cx + u * 34, y: y - h / 2, z: i * 46 - 30, yaw: turn * 1.5 + u * 2, pitch: -1.5, roll: -u * 1.9 - 0.8, s }; y -= (h + (i + 1 < n ? set[i + 1].o.h * s : h)) / 2 * lap + (h - (i + 1 < n ? set[i + 1].o.h * s : h)) / 2; return p; });
    }
    if (kind === "arc") { // in a bow around us
      const s = Math.min((W0 - 26 * (n - 1)) / (n * mw), H0 / mh, 2.4) * 1.06, st = mw * s + 26, R = Math.max(700, st * n * 0.75);
      return set.map((c, i) => { const a = ((i - (n - 1) / 2) * st) / R; return { x: cx + R * Math.sin(a), y: cy, z: R * (1 - Math.cos(a)) * 0.8, yaw: turn - a / RAD * 0.8, pitch: 0, roll: 0, s }; });
    }
    // column: each a step nearer and a step to the side
    const gap = 24, sum = set.reduce((a, c) => a + c.o.h, 0), s = Math.min((W0 * 0.92) / mw, (H0 - gap * (n - 1)) / sum, 2.5); let y = cy + (sum * s + gap * (n - 1)) / 2;
    return set.map((c, i) => { const h = c.o.h * s, p = { x: cx + (i - (n - 1) / 2) * 13, y: y - h / 2, z: 12 * i, yaw: turn * 1.25, pitch: 0.6, roll: 0, s }; y -= h + gap; return p; });
  }
  function cardBox(o) {
    const u = U(), hw = innerWidth / u / 2, hh = innerHeight / u / 2;
    if (Array.isArray(o.box) && o.box.length === 4) return [o.box[0] * hw * 2 - hw, hh - o.box[3] * hh * 2, o.box[2] * hw * 2 - hw, hh - o.box[1] * hh * 2];
    const y0 = o.area === "top" ? 0 : -430, y1 = o.area === "low" ? 110 : 430;
    if (MC.on) return MC.side ? (MC.side < 0 ? [170, y0, hw - 70, y1] : [70 - hw, y0, -170, y1]) : [-hw * 0.8, y0, hw * 0.8, y1];
    const c = cast(), lay = c.list.length ? layout({ name: SH.name, focus: SH.focus, side: SH.side, t0: SH.t0, free: SH.free, odd: SH.odd }, c, SH.t0 + 3, !!SH.free) : {}, sp = freeSpans(Object.fromEntries(Object.entries(lay).filter(([k, q]) => q.z > -400 && phones.some((p) => p.key === k && isOn(p)))), 78);
    const b = sp.length ? (o.side === "l" ? sp.slice().sort((a, b2) => a[0] - b2[0])[0] : o.side === "r" ? sp.slice().sort((a, b2) => b2[1] - a[1])[0] : sp[0]) : [-hw + 80, hw - 80];
    return [b[0] + 26, y0, b[1] - 10, y1];
  }
  const PXU = (p) => PH / p.h0;
  /* where it lies on the phone's glass right now */
  function glassPose(p, o) {
    const q = p.pose, k = q.k || 1, r = o.rect, d = r && r.vw ? macroTarget(p, r) : { x: 0, y: 0, w: o.w * PXU(p) }, Q = p.q || [0, 0, 0, 1], X = qrot(Q, [1, 0, 0]), Y = qrot(Q, [0, -1, 0]), N = qrot(Q, [0, 0, 1]), y = clamp(d.y, -PH * 0.46, PH * 0.46);
    return { x: q.x + (X[0] * d.x + Y[0] * y) * k, y: q.y - (X[1] * d.x + Y[1] * y) * k, z: q.z + (X[2] * d.x + Y[2] * y) * k, yaw: q.yaw, pitch: q.pitch, roll: q.roll, s: (d.w * k) / o.w, nx: N[0], ny: -N[1], nz: N[2] };
  }
  function cards(o) {
    o = o || {}; if (!FILM && !o.force && !T.on) return false;
    loadCards();
    if (MC.want && T.t - MC.want.t <= 0.6) { CD.wait = o; return true; } // a close-up is on its way (the phone is being asked where the element is): they come with its cut
    const names = (Array.isArray(o.set) ? o.set : String(o.set || "").split(/[\s,]+/)).map(String).filter(Boolean), kind = /^(fan|column|grid|arc|flight)$/.test(o.layout) ? o.layout : "fan", hold = Number(o.hold) > 0 ? Number(o.hold) : 4;
    CD.list.forEach((c) => { c.t1 = Math.min(c.t1, T.t); }); // a new set: the old one makes room
    const set = names.filter((n) => CD.imgs.has(n)).map((name) => ({ name, o: CD.imgs.get(name) })); if (!set.length || !cardCanvas()) return false;
    const B = cardBox(o), pl = kind === "flight" ? null : cardPlaces(set, kind, B), out = B[0] + B[2] >= 0 ? 1 : -1, n = set.length;
    set.forEach((c, i) => CD.list.push({ name: c.name, o: c.o, i, n, kind, out, key: o.from || null, pace: clamp(2.6 / hold, 1, 1.9), t0: T.t + i * (kind === "flight" ? 0 : 0.1 / clamp(2.6 / hold, 1, 1.9)), t1: T.t + hold + i * 0.035, at: pl && pl[i], id: CD.n++, q: T.t }));
    CD.on = true; return true;
  }
  function cardsOff(o) { CD.list.forEach((c) => { c.t1 = Math.min(c.t1, T.t + (o && o.cut ? -9 : c.i * 0.035)); }); }
  const GONE = 0.46;
  function cardPose(c) {
    const a = T.t - c.t0, t = T.t; if (a < 0) return null;
    const gone = clamp((t - c.t1) / GONE, 0, 1); if (gone >= 1) return null;
    let r;
    if (c.kind === "flight") { // a stream of them comes out of the depth and passes us on both sides, again and again
      const L = 4300, v = 950, z = ((a * v + (c.i / c.n) * L) % L) - 3100, lap = Math.floor((a * v + (c.i / c.n) * L) / L), s = (c.i + lap) % 2 ? 1 : -1, w = Math.sin((c.i + 3 * lap) * 12.9) * 0.5 + 0.5, first = z - a * v > -3100 - 1 || lap > 0;
      const size = Math.min(560 / c.o.w, 420 / c.o.h); r = { x: s * (430 + 330 * w), y: -40 + 330 * Math.sin((c.i + 2 * lap) * 4.7 + 1), z, yaw: -s * (26 + 12 * w), pitch: 5 * Math.sin(c.i * 3), roll: s * 3 * w, s: size, a: (first ? 1 : ss(0, 0.5, a)) * ss(-3100, -2300, z) * ss(1250, 950, z), glow: 0 };
    } else {
      const p = c.key && phones.find((q) => q.key === c.key), to = c.at, a1 = a * c.pace, e = Math.max(0, a1 - (c.from0 || c.key ? LIFT * 0.55 : 0)), k = 1 - Math.exp(-FLY * e) * (1 + FLY * e), up = outCubic(a1 / LIFT), arc = Math.sin(Math.PI * Math.pow(k, 0.8)), dir = c.out;
      if (p && p.pose && (p.on || c.from0)) c.from0 = glassPose(p, c.o);
      const f = c.from0 || { x: to.x + dir * 900, y: to.y - 260, z: -1500, yaw: -dir * 70, pitch: 12, roll: dir * 8, s: to.s, nx: 0, ny: 0, nz: 0 }, h = 120 * up;
      const live = ss(0.7, 2.2, a), i = c.i * 1.31 + c.id * 0.7; // and it goes on floating
      r = { x: lerp(f.x + f.nx * h, to.x, k) + live * 5 * Math.sin(t * 0.52 + i), y: lerp(f.y + f.ny * h, to.y, k) + arc * 46 + live * 7 * Math.sin(t * 0.8 + i), z: lerp(f.z + f.nz * h, to.z, k) + arc * 210 + live * 110 * Math.tanh((a - 0.7) / 8),
        yaw: lerp(f.yaw, to.yaw, k) - dir * arc * 52 + live * (2.6 * Math.sin(t * 0.47 + i) + dir * (3.5 - 0.9 * creep(a))), pitch: lerp(f.pitch, to.pitch, k) + arc * 12 + live * 1.1 * Math.sin(t * 0.61 + i), roll: lerp(f.roll, to.roll, k) + dir * arc * 5 + live * 0.5 * Math.sin(t * 0.4 + i), s: lerp(f.s * (1 + 0.05 * up), to.s, k), a: c.from0 ? ss(0, 0.06, a) : ss(0, 0.2, a), glow: c.from0 ? Math.exp(-a * 7) * 0.8 : 0 };
    }
    r.y = Math.max(r.y, FLOOR + 26 + (c.o.h * r.s) / 2); // it floats above the floor, whatever its path
    if (gone > 0) { const g = gone * gone * gone, d = c.out; r.x += d * g * 1500; r.y += g * (120 - 60 * c.i); r.z += g * 420; r.yaw += d * g * 62; r.roll -= d * g * 9; r.a *= 1 - ss(0.75, 1, gone); }
    return r;
  }
  function tickCards() {
    if (CD.wait && !MC.want) { const o = CD.wait; CD.wait = null; cards(o); }
    if (!CD.list.length) return;
    for (const c of CD.list) c.p = cardPose(c);
    CD.list = CD.list.filter((c) => T.t < c.t1 + GONE);
    CD.seen = CD.list.filter((c) => c.p && c.p.a > 0.003).sort((x, y) => x.p.z - y.p.z);
  }
  function drawCards(c, mirror) { // mirror: in the room's canvas, the floor's picture of them
    const { gl, pr } = c, key = M.cur, I = IX, hw = innerWidth / U() / 2, hh = innerHeight / U() / 2; if (!pr.u) link(pr);
    gl.useProgram(pr.p); gl.bindVertexArray(c.vao); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    if (mirror) gl.disable(gl.DEPTH_TEST); else { gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); }
    const lc = [key[I.l + 6], key[I.l + 7], key[I.l + 8]], top = Math.max(...lc, 1e-3), sky = [key[0], key[1], key[2]];
    setv(pr, "uEye", CAM.ex, CAM.ey, MC.on ? P : CAM.d); setv(pr, "uVp", CAM.vx, CAM.vy); setv(pr, "uLens", P, hw, hh); setv(pr, "uKey", clamp(key[I.l], -1400, 1400), 900, 1500); setv(pr, "uTint", lc[0] / top, lc[1] / top, lc[2] / top);
    setv(pr, "uShade", ...sky.map((x) => Math.min(0.7, 0.2 + x * 7))); seti(pr, "uT", 11); setv(pr, "uMir", mirror ? 1 : 0);
    if (!mirror && !MC.on) { // the live phones are page elements under this canvas: their shapes go into the depth alone, so a card that is behind one is hidden by it
      gl.colorMask(false, false, false, false); setv(pr, "uSoft", 0); setv(pr, "uA", 0); setv(pr, "uBase", 0, 0, 0);
      for (const p of phones) {
        if (!p.on || !p.pose || p.pose.k || !(p.seen > 0.5)) continue; const X = qrot(p.q, [1, 0, 0]), Y = qrot(p.q, [0, -1, 0]), Z = qrot(p.q, [0, 0, 1]), w = (p.w0 * PH) / p.h0 / 2, k = -16; // a little behind its glass: a card lifts off from the glass itself
        gl.uniformMatrix3fv(pr.u.uM, false, [X[0], -X[1], X[2], Y[0], -Y[1], Y[2], Z[0], -Z[1], Z[2]]); setv(pr, "uS", w, PH / 2, 60, 6); setv(pr, "uC", p.pose.x + Z[0] * k, p.pose.y - Z[1] * k, p.pose.z + Z[2] * k); gl.drawElements(gl.TRIANGLES, c.n, gl.UNSIGNED_SHORT, 0);
      }
      gl.colorMask(true, true, true, true);
    }
    for (const q of CD.seen) {
      const p = q.p, Q = qmul(qmul(quat(0, 1, 0, p.yaw), quat(1, 0, 0, p.pitch)), quat(0, 0, 1, p.roll)), X = qrot(Q, [1, 0, 0]), Y = qrot(Q, [0, -1, 0]), Z = qrot(Q, [0, 0, 1]), w = (q.o.w * p.s) / 2, h = (q.o.h * p.s) / 2, rad = Math.min(q.o.r * p.s, w * 0.96, h * 0.96);
      if (mirror && p.y - h > FLOOR + 420) continue;
      gl.uniformMatrix3fv(pr.u.uM, false, [X[0], -X[1], X[2], Y[0], -Y[1], Y[2], Z[0], -Z[1], Z[2]]); setv(pr, "uS", w, h, rad, 5 + 4.5 * p.s);
      if (!mirror) { // its shadow on whatever is behind it
        gl.depthMask(false); setv(pr, "uSoft", 46); setv(pr, "uC", p.x + 6, p.y - 24, p.z - 46); setv(pr, "uA", 0.4 * p.a); gl.drawElements(gl.TRIANGLES, 3 * 36, gl.UNSIGNED_SHORT, (c.n - 3 * 36) * 2); gl.depthMask(true);
      }
      const t = cardTex(c, q.name, mirror); if (!t) continue; bind(gl, 11, gl.TEXTURE_2D, t);
      setv(pr, "uSoft", 0); setv(pr, "uC", p.x, p.y, p.z); setv(pr, "uA", p.a); setv(pr, "uGlow", p.glow || 0); setv(pr, "uBase", ...q.o.base); gl.drawElements(gl.TRIANGLES, c.n, gl.UNSIGNED_SHORT, 0);
    }
    gl.disable(gl.BLEND); gl.bindVertexArray(null);
  }
  function paintCards() { // the canvas in front: only there while something is on it
    const c = CD.G; if (!c) return; const up = CD.list.length > 0 && CD.seen && CD.seen.length > 0;
    if (!up && !CD.up) { for (const [name] of CD.imgs) if (!c.tex.has(name)) { cardTex(c, name); break; } return; } // quiet: the next picture goes up to the graphics chip
    const gl = c.gl, fine = clamp(W.devicePixelRatio || 1, innerWidth <= 2000 ? 1.5 : 1, 1.5), w = Math.round(innerWidth * fine), h = Math.round(innerHeight * fine); // finer than the screen: four samples a pixel leave steps on the cards' long edges
    if (CD.cv.width !== w || CD.cv.height !== h) { CD.cv.width = w; CD.cv.height = h; }
    if (up !== !!CD.up) { CD.up = up; CD.cv.style.display = up ? "block" : "none"; }
    gl.viewport(0, 0, w, h); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); if (up) drawCards(c, false);
  }

  /* ============================================================ a frame */
  function moodNow() {
    const k = M.dur > 0 ? clamp((T.t - M.t0) / M.dur, 0, 1) : 1, e = k * k * (3 - 2 * k);
    for (let i = 0; i < M.cur.length; i++) M.cur[i] = lerp(M.from[i], M.to[i], e);
    FX.dark = lerp(M.dk || 0, M.name === "black" ? 1 : 0, e); FX.lit = 99;
    const age = T.t - M.at, b = IX.l, n = IX.lN;
    if (k < 1 && M.t0 === M.at) for (let i = 0; i < 3; i++) { // a change of light: one lamp goes down where it hangs, the next comes up where it hangs
      const a = M.from[b + i * n + 6] + M.from[b + i * n + 7] + M.from[b + i * n + 8] > 0 ? 0.4 : 0, old = k < a, src = old ? M.from : M.to, g = old ? 1 - ss(0, a, k) : ss(a, 1, k);
      for (let j = 0; j < n; j++) M.cur[b + i * n + j] = src[b + i * n + j] * (j > 5 && j < 9 ? g : 1);
    }
    if (M.name === "open") M.cur[b + 14] *= 0.2 + 0.34 * ss(0, 8, age); // the door opens
    if (M.name === "finale") { const n = age - 0.75; FX.lit = n < 0 ? 0 : Math.min(6, Math.floor(n) + Math.min(1, (n % 1) * 2.6)); } // with the six names: one a second from 0.8 s
  }
  function draw() {
    T.queued = false;
    if (!T.on) return;
    const w0 = performance.now();
    T.cutNow = SH.cutAt >= (T.prev == null ? 0 : T.prev) - 1e-6; // cut since the last frame (the cues come before the frame's own time does)
    T.dt = T.prev == null ? 0 : clamp(T.t - T.prev, 0, 0.25); T.prev = T.t;
    const dt = T.dt, still = dt === 0;
    spring(PT.sx, PT.x, 3, dt); spring(PT.sy, PT.y, 3, dt);
    FX.pulse *= Math.exp(-dt / 0.42); FX.flash *= Math.exp(-dt / 0.16); FX.en += (FX.enTo - FX.en) * (1 - Math.exp(-dt / (FX.enTo > FX.en ? 0.1 : 0.7)));
    FX.lv += (FX.level - FX.lv) * (1 - Math.exp(-dt / (FX.level > FX.lv ? 0.05 : 0.3))); FX.bs += (FX.bass - FX.bs) * (1 - Math.exp(-dt / (FX.bass > FX.bs ? 0.03 : 0.22)));
    FX.rise = ((FX.rise || 0) + dt * (520 * FX.en + 260 * FX.pulse)) % 150000;
    moodNow(); readCamera();
    if (!T.lobby) {
      if (!phones.length || phones.some((p) => !p.el.isConnected)) findPhones();
      if (MC.want && T.t - MC.want.t > 0.6) MC.want = null; // no answer, or no such element: we stay where we are
      const fresh = T.t - SH.cutAt < 0.1; if (T.cutCss !== fresh) D.body.classList.toggle("w3-cut", (T.cutCss = fresh));
      movePhones(dt); if (FILM) readCamera(); tickWord(dt); // again: the film's camera moves with the shot, and a cut has just moved it
      for (const p of phones) if (p.pose) placePhone(p);
      tickCards();
      const f = phones.find((p) => p.on && p.key === (SH.focus || cast().hero)) || phones.find((p) => p.on);
      const aim = MC.on ? (FILM ? MC.side * 560 : FX.aim.x) : f && f.pose && T.t >= f.wait ? (f.pose.x * P) / (P - f.pose.z) : 0;
      if (FILM ? T.cutNow : T.t - SH.cutAt < 0.02) FX.aim.x = aim, FX.aim.v = 0; else spring(FX.aim, aim, 3, dt);
      for (const p of phones) {
        const c = p.cover, dark = c && c.classList.contains("hold") ? 0.045 : c && c.classList.contains("on") ? 0.12 : 0.62;
        p.emit += (dark - p.emit) * (1 - Math.exp(-dt * 4));
        p.seen = !p.pose || T.t < (p.wait || 0) || (MC.on && p.hid) ? 0 : p.on ? clamp((T.t - p.wait) / 0.45, 0, 1) : clamp(1 - (T.t - p.left) / 0.35, 0, 1);
        const op = (p.on && T.t < (p.wait || 0)) || (MC.on && p.hid) ? "0" : ""; if (p.op !== op) { p.op = op; p.dev.style.opacity = op; } // not yet here
      }
    }
    if (G && G.linked && !G.lost) {
      G.seen = T.lobby ? [] : phones.filter((p) => p.pose && p.q && p.seen > 0.02).slice(0, 3);
      size(); wallTextures();
      const t = T.t - WL.t0, flying = WL.on && t < WL.dur;
      if (WL.on && !flying && !WL.landed) { WL.landed = true; FX.flash = 1; } // the first frame after it is as white as its last
      const tq = G.tq, gl = G.gl; let q = null;
      if (tq && tq.pend.length < 4) { q = gl.createQuery(); gl.beginQuery(tq.x.TIME_ELAPSED_EXT, q); }
      if (flying) { weekWords(WL.marks.length); drawWall(); }
      else { drawRoom(); if (WL.on) drawWallItems(wallInstances(true), true, 1 - ss(0.12, 0.62, t - WL.dur), G.w, G.h, 0.2); }
      if (q) { gl.endQuery(tq.x.TIME_ELAPSED_EXT); tq.pend.push(q); }
      if (tq && tq.pend.length && gl.getQueryParameter(tq.pend[0], gl.QUERY_RESULT_AVAILABLE)) { const a = tq.pend.shift(); if (!gl.getParameter(tq.x.GPU_DISJOINT_EXT)) tq.ms = lerp(tq.ms, gl.getQueryParameter(a, gl.QUERY_RESULT) / 1e6, 0.1); gl.deleteQuery(a); }
      const front = flying ? "30" : "0"; if (canvas.style.zIndex !== front) canvas.style.zIndex = front;
      if (WL.on && t > WL.dur + WL.tail) WL.on = false;
    } else if (WL.on && T.t - WL.t0 > WL.dur + WL.tail) WL.on = false;
    if (!T.lobby) paintCards();
    if (!still) pace(w0);
    T.cpu = lerp(T.cpu || 0, performance.now() - w0, 0.1);
  }
  /* keep up: the graphics chip's own time for our picture decides (a Mac on battery may hold every page at 30 frames a second:
     that says nothing about us); where it cannot be read, slipping frames do. Over budget for a second: one level simpler is
     wanted; well under it for four: one level better. It changes at a cut (a new shot, light or word, the dark), where nobody can
     see it; only a picture that really stumbles changes at once. A level that failed is not tried again for a minute */
  const COST = [0.62, 0.78, 0.9, 1]; // of the best level's price
  function pace(now) {
    const g = G; if (!g) return;
    const d = now - g.last; g.last = now;
    if (d > 250 || D.hidden || T.lobby || g.held || WL.on) { g.seenN = 0; return; }
    g.ema = lerp(g.ema, d, 0.06); g.seenN = (g.seenN || 0) + d;
    if (g.seenN < 900) return; // the mean must be of this level only
    const t = g.tq && g.tq.ms, slip = g.ema > 19.5 && !(g.ema > 31.5 && g.ema < 35.5), over = t ? t > 13 || (t > 9.5 && slip) : slip, ease = t ? (t * COST[Math.min(3, g.q + 1)]) / COST[g.q] < 8.2 : !slip;
    g.bad = over ? g.bad + d : 0; g.good = ease && !over ? g.good + d : 0; // ms
    if (g.bad > 900 && g.q > 0) { g.want = g.q - 1; g.no = { q: g.q, t: now }; if ((t ? t > 22 : g.ema > 42) && g.bad > 1500) level(g.want); }
    else if (g.good > 4000 && g.q < 3 && !(g.no && g.no.q === g.q + 1 && now - g.no.t < 60000)) g.want = g.q + 1;
    else if (g.want < g.q && !g.bad) g.want = g.q;
  }
  function level(q) { if (!G || q === G.q || G.held) return; G.q = q; G.want = q; G.bad = G.good = G.seenN = 0; }
  const atCut = () => { if (G && !T.lobby) level(G.want); };
  /* every program drawn once before the film needs it, where nobody sees it: the first frame of the flight must not wait for the
     driver. Leaves everything as it was */
  function warm() {
    const g = G, keep = [T.t, WL.on, TY.on, g.seen, canvas.style.zIndex], wl = { ...WL }, ty = { ...TY };
    try {
      T.t = 1; size(); wallTextures();
      planWall(4, 5); Object.assign(WL, { t0: 0.5, dur: 4, weeks: 5 }); weekWords(5); drawWall();
      Object.assign(TY, { on: true, text: "#1", from: null, t0: 0, s0: 0, t1: 9, r0: 0, hard: false, place: { em: 700, n: 1, brk: ["#1"], x: 0, yaw: 0 }, x: { x: 0 }, em: { x: 700 }, yaw: { x: 0 } }); drawWord();
      g.seen = [{ q: [0, 0, 0, 1], pose: { x: 0, y: 0, z: 0, dim: 0 }, seen: 1, emit: 0.5, h0: 906 }]; const d = M.cur[IX.dust]; M.cur[IX.dust] = 1; drawRoom(); M.cur[IX.dust] = d;
      drawWallItems(wallInstances(true), true, 0.5, g.w, g.h, 0.2);
      g.gl.bindFramebuffer(g.gl.FRAMEBUFFER, null); g.gl.clearColor(0, 0, 0, 1); g.gl.clear(g.gl.COLOR_BUFFER_BIT);
    } catch (err) { console.warn("stage-world:", err); }
    Object.assign(WL, wl); Object.assign(TY, ty); [T.t, WL.on, TY.on, g.seen] = keep;
  }

  /* ============================================================ on and off */
  const css = D.createElement("style");
  css.id = "stage-world-css";
  css.textContent = `
#w3 { position: fixed; inset: 0; width: 100%; height: 100%; z-index: 0; pointer-events: none; display: block; background: #000; }
#w3-cards { position: fixed; inset: 0; width: 100%; height: 100%; z-index: 29; pointer-events: none; }
#lobby #w3 { position: absolute; opacity: 0; transition: opacity 1200ms linear; } #lobby #w3.on { opacity: 0.42; -webkit-mask-image: linear-gradient(90deg, rgb(0 0 0 / 0.34) 20%, #000 78%); mask-image: linear-gradient(90deg, rgb(0 0 0 / 0.34) 20%, #000 78%); }
#lobby.w3-in .lb-blob, #lobby.w3-in .lb-dots, #lobby.w3-in .lb-floaters { display: none; }
html body.w3-on #phones .phone { transition: opacity 260ms linear, visibility 0s; will-change: auto; }
html body.w3-on.w3-cut #phones .phone, html body.w3-on.w3-cut #phones .phone.off { transition: none; }
html body.w3-on #phones iframe { color-scheme: light; } /* the live app follows it: bright screens are the light of this set (the stage page alone asks for the app's dark look) */
html body.w3-on #phones .phone.off { transition: opacity 320ms linear, visibility 0s linear 320ms; }
html body.w3-on #phones .phone .device { transition: none; animation: none; filter: none; will-change: transform; background: #050608; box-shadow: inset 0 0 0 1px #14171b; }
html body.w3-on #phones .device::before, html body.w3-on #phones .device::after { display: none; }
html body.w3-on #phones .phone .label { transition: opacity 400ms linear; }
html body.w3-on #phones .phone .label b { font: 650 calc(var(--u) * 44px)/1 var(--font); letter-spacing: -0.015em; color: #f5f7f6; padding: 0; opacity: 0; }
html body.w3-on #phones .phone .label span { display: none; }
.w3-glass { position: absolute; inset: 0; z-index: 6; pointer-events: none; overflow: hidden; border-radius: inherit; }
.w3-glass > i { position: absolute; left: -60%; right: -60%; top: -10%; bottom: -10%; opacity: 0;
  background: linear-gradient(104deg, rgb(255 255 255 / 0) 36%, rgb(255 255 255 / 0.1) 43%, rgb(255 255 255 / 0.2) 46.5%, rgb(255 255 255 / 0.06) 49%, rgb(255 255 255 / 0.03) 55%, rgb(255 255 255 / 0.12) 57%, rgb(255 255 255 / 0) 61%); }
.w3-glass > b { position: absolute; inset: 0; opacity: 0; }
`;
  function onMove(e) { PT.x = clamp((e.clientX / innerWidth) * 2 - 1, -1, 1); PT.y = clamp(1 - (e.clientY / innerHeight) * 2, -1, 1); }
  let readyP = null;
  const ready = () => readyP || (readyP = (async () => {
    if (!buildGL()) return false;
    await Promise.race([Promise.all([D.fonts.load('italic 900 200px "Archivo"', "WEEK 0123456789#%"), D.fonts.load('600 44px "Archivo"', "R")]).catch(() => {}), new Promise((r) => setTimeout(r, 4000))]);
    await new Promise((r) => setTimeout(r, 30));
    try { for (const q of Object.values(G.pr)) link(q); warm(); G.linked = true; } catch (err) { console.warn("stage-world:", err); G.linked = false; return false; }
    return true;
  })());
  function reset() {
    Object.assign(T, { t: 0, prev: null, dt: 0 });
    Object.assign(M, { name: "black", from: FLAT[grading].black, to: FLAT[grading].black, t0: 0, at: 0, dur: 0, dk: 1, asked: false }); M.cur.set(FLAT[grading].black);
    Object.assign(FX, { pulse: 0, level: 0, bass: 0, lv: 0, bs: 0, en: 0, enTo: 0, flash: 0, rise: 0 }); RG.hard = true;
    Object.assign(SH, { name: "front", focus: null, side: 1, dur: 1.6, t0: 0, flat: null, cut: false, cutAt: -9 }); MC.on = false; MC.want = null; TY.on = false; WL.on = false; CD.list = []; CD.seen = [];
  }
  function start() {
    lobby(false);
    if (T.on) return ready();
    if (!buildGL()) { readyP = Promise.resolve(false); return false; }
    reset(); T.on = true; T.lobby = false;
    if (!css.isConnected) D.head.appendChild(css);
    canvas.style.zIndex = "0"; D.body.insertBefore(canvas, D.body.firstChild); D.body.classList.add("w3-on");
    W.addEventListener("mousemove", onMove, { passive: true }); W.addEventListener("message", onRect);
    findPhones(); ready().then((ok) => { if (!ok) return; loadWall(); if (FILM) { cardCanvas(); loadCards(); } }); // the names on the photos need the typeface
    return ready();
  }
  function stop() {
    if (!T.on || T.lobby) return;
    T.on = false; WL.on = false; TY.on = false; SH.flat = null;
    W.removeEventListener("mousemove", onMove); W.removeEventListener("message", onRect); MC.on = false; MC.want = null;
    for (const p of phones) p.dev.style.removeProperty("opacity");
    clearPhones(); D.body.classList.remove("w3-on", "w3-cut"); T.cutCss = false;
    if (canvas) { canvas.remove(); canvas.style.zIndex = ""; } css.remove(); CD.list = []; CD.seen = []; CD.up = false; if (CD.cv) CD.cv.style.display = "none";
    if (G && !G.lost) { const gl = G.gl; drop(gl, G.wallT); G.wallT = null; }
  }

  /* the lobby's own quiet room: dawn, 30 frames a second, the pointer moves the eye. Nothing of it outside #lobby */
  const LB = { raf: 0, at: 0 };
  function lobby(on) {
    const el = D.getElementById("lobby"), bg = el && el.querySelector(".lb-bg");
    if (!on) { if (T.lobby) { T.on = false; T.lobby = false; cancelAnimationFrame(LB.raf); canvas.classList.remove("on"); canvas.remove(); el && el.classList.remove("w3-in"); css.remove(); W.removeEventListener("mousemove", onMove); } return; }
    if (T.on || !bg || !buildGL()) return;
    reset(); T.on = T.lobby = true; D.head.appendChild(css); bg.appendChild(canvas); canvas.style.zIndex = ""; W.addEventListener("mousemove", onMove, { passive: true });
    ready().then((ok) => {
      if (!T.lobby) return; if (!ok) return lobby(false);
      mood("open", 0); const t0 = performance.now() / 1000 - 4;
      const step = () => { if (!T.lobby) return; LB.raf = requestAnimationFrame(step); const n = performance.now(); if (D.hidden || n - LB.at < 31) return; LB.at = n; T.t = n / 1000 - t0; draw(); };
      step(); el.classList.add("w3-in"); canvas.classList.add("on");
    });
  }
  function watchLobby() {
    const el = D.getElementById("lobby"); if (!el) return;
    const look = () => { const up = el.classList.contains("on") && !el.hidden && !el.classList.contains("out"); if (up && !T.on) lobby(true); else if (T.lobby && el.hidden) lobby(false); };
    new MutationObserver(look).observe(el, { attributes: true, attributeFilter: ["class", "hidden"] }); look();
  }

  /* ============================================================ the cues */
  function mood(name, dur) {
    const to = FLAT[grading][name]; if (!to) return;
    moodNow(); M.from = Float64Array.from(M.cur); M.dk = FX.dark;
    if (M.name === "black") { const f = Float64Array.from(to); for (let i = 0; i < 6; i++) f[i] = 0; for (let i = 0; i < 3; i++) for (let j = 6; j < 9; j++) f[IX.l + i * IX.lN + j] = 0; f[IX.dust] = 0; M.from = f; } // the lamps are already where they belong: they come on
    M.dur = Number.isFinite(Number(dur)) && dur != null ? Math.max(0, Number(dur)) : M.name === "black" ? 0.3 : name === "black" ? 0.5 : 1.4;
    M.name = name; M.to = to; M.t0 = M.at = T.t; M.asked = true; atCut();
    if (T.t - SH.cutAt < 0.1 && dur == null) M.dur = 0; // a cut came with it: the light changes on the same frame
  }
  /* "on" | "off": the set with its lights up (the default), or the darker one for a bright screen. -> which one it is */
  function grade(g) {
    if ((g !== "on" && g !== "off") || g === grading) return grading;
    moodNow(); grading = g; M.from = Float64Array.from(M.cur); M.to = FLAT[g][M.name]; M.dk = FX.dark; M.t0 = T.t; M.dur = 0.6; // from where it is now
    return grading;
  }
  function pulse(k) { FX.pulse = Math.max(FX.pulse, clamp(Number(k == null ? 1 : k) || 0, 0, 1.4)); }
  function shot(name, o) {
    o = o || {}; const n = /^(front|hero-left|hero-right|fan|orbit|drift|macro)$/.test(name) ? name : "front";
    MC.want = null;
    if (n === "macro") { // it needs the element's box: with the cue, or from the phone; we cut on the frame it is there
      const key = o.focus || SH.focus, sel = String(o.sel || ""), r = o.rect;
      if (!(r && Number(r.w) > 0 && Number(r.vw) > 0)) { if (key && sel) { MC.want = { key, sel, t: T.t, o: Object.assign({}, o, { focus: key }) }; askRect(MC.want); } return; }
      Object.assign(MC, { on: true, first: true, key, sel, rect: r, zoom: clamp(Number(o.zoom) || 3, 1.2, 5), t0: T.t, asked: o.to ? -9 : T.t, id: null, id2: null,
        to: o.to ? String(o.to) : null, rect2: o.to && o.toRect && Number(o.toRect.w) > 0 ? o.toRect : null, dur: clamp(Number(o.dur) || 1.6, 0.3, 12), wait: Number.isFinite(Number(o.wait)) && o.wait != null ? Number(o.wait) : 0.5, g0: null, turn: false, side: o.side === "l" ? -1 : o.side === "r" ? 1 : 0, drift: (MC.k = !MC.k) ? 1 : -1 });
    }
    const cut = !!o.cut || n === "macro" || MC.on; // nobody can travel into a close-up or out of one
    if (!M.asked) mood(phones.some((p) => isOn(p) && p.key === "day1") ? "day1" : "later"); // a film that starts in the middle: nobody asked for a light yet
    if (n === "hero-left") SH.side = -1; else if (n === "hero-right") SH.side = 1;
    SH.name = n; SH.focus = o.focus || SH.focus || null; SH.dur = Number(o.dur) > 0 ? Number(o.dur) : n === "front" ? 1.4 : 1.8; SH.t0 = T.t + 1e-4 * (1 + (SH.n = (SH.n || 0) + 1) % 50); SH.free = o.free === "l" || o.free === "r" ? o.free : null; SH.odd = SH.n % 2 === 0; atCut(); // odd: the camera goes the other way than in the shot before
    if (n !== "macro") MC.on = false;
    if (!cut) return;
    CD.list = CD.list.filter((c) => c.q >= T.t - 1e-3); // the cards that stood there belong to the shot before; the ones cued with this one stay
    SH.cut = true; SH.cutAt = T.t; // all of it on the next frame: the phones, the light, the word that stands there
    M.dur = 0;
    if (TY.on) { if (T.t >= TY.t1 - 0.05) TY.on = false; else { TY.place = null; TY.hard = true; } }
  }
  function focusPhone(key) { SH.flat = key || null; }
  function wall(o) {
    o = o || {}; const dur = clamp(Number(o.dur) || 3.6, 1, 12), weeks = clamp(Math.round(Number(o.weeks) || 5), 1, 9);
    planWall(dur, weeks); Object.assign(WL, { on: true, landed: false, t0: T.t, dur, weeks }); TY.on = false; MC.on = false; MC.want = null;
    if (G && G.linked && !G.lost) weekWords(weeks);
  }
  function big(o) {
    o = o || {}; const text = String(o.text == null ? "" : o.text).trim(); if (!text || !tc) return;
    const hold = Number(o.hold), from = o.from == null || o.from === "" ? null : String(o.from).trim(), hard = (TY.on && T.t < TY.t1 + 0.3) || T.t - SH.cutAt < 0.1; // one stands there, or a cut came with it: it takes its place on one frame
    Object.assign(TY, { on: true, text, from, t0: T.t, s0: T.t, r0: T.t + 0.18, t1: T.t + (Number.isFinite(hold) && hold > 0 ? hold : 4), roll: clamp(Number(o.dur) || 0.9, 0.2, 4), hard, place: null, done: false });
  }
  function bigOff() { if (TY.on) TY.t1 = Math.min(TY.t1, T.t); }

  W.StageWorld = {
    start, stop, grade, mood, pulse, shot, focusPhone, wall, big, bigOff, cards, cardsOff,
    tick(t) { if (!T.on || T.lobby || !Number.isFinite(Number(t))) return; T.t = Number(t); if (!T.queued) { T.queued = true; queueMicrotask(() => { try { draw(); } catch (err) { if (!T.said) { T.said = true; console.warn("stage-world:", err); } } }); } },
    audio(a) { a = a || {}; FX.level = clamp(Number(a.level) || 0, 0, 1); FX.bass = clamp(Number(a.bass) || 0, 0, 1); },
    energy(x) { FX.enTo = clamp(Number(x) || 0, 0, 1); },
    get ready() { return ready(); },
    get state() {
      return { on: T.on && !T.lobby, lobby: !!T.lobby, t: T.t, mood: M.name, shot: SH.name, focus: SH.focus, flat: SH.flat, wall: WL.on, marks: WL.marks, grade: grading, macro: MC.on ? { key: MC.key, sel: MC.sel } : null, big: TY.on ? TY.text : null, word: TY.place && TY.on ? { em: +TY.em.x.toFixed(1), x: +TY.x.x.toFixed(1), lines: TY.place.brk } : null,
        photos: G ? G.picsN : 0, cards: { known: CD.imgs.size, up: CD.G ? CD.G.tex.size : 0, on: CD.list.map((c) => c.name) }, gl: !!(G && G.linked), quality: G ? G.q : null, gpuMs: G && G.tq ? +G.tq.ms.toFixed(2) : null, cpuMs: +(T.cpu || 0).toFixed(2), frameMs: G ? +G.ema.toFixed(1) : null, eye: [CAM.ex, CAM.ey, CAM.d, FX.aim.x].map((x) => Math.round(x)), size: G ? [G.w, G.h] : null, fog: G && G.fog ? [G.fog.w, G.fog.h] : null, lit: G && G.lit ? [G.lit.w, G.lit.h] : null,
        phones: phones.map((p) => ({ key: p.key, on: p.on, ...(p.pose ? Object.fromEntries(Object.entries(p.pose).map(([k, v]) => [k, +v.toFixed(2)])) : {}) })) };
    },
    quality(q) { if (G) { G.q = clamp(q | 0, 0, 3); G.held = true; } }, // look-development: hold one level
  };
  if (D.readyState === "loading") D.addEventListener("DOMContentLoaded", watchLobby); else watchLobby();
})();

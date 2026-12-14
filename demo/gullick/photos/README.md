# Demo photos

Photos for the Gullick Family feed go in this folder. Image files here are git-ignored, so they stay on this computer. Every photo is re-encoded, so no location, date or phone model gets into the demo.

- **Naming:** use the shot id, like `S07.jpg`, or start the name with the shot id followed by `-`, `_` or a space, like `S07-yoga mat.HEIC`. jpg, jpeg, png, heic, heif and webp all work, in upper or lower case.
- **What to photograph:** run `npm run demo:photos -- --report`. It lists every shot, who it's for and what to shoot. The same list is under `shots` in `../family.json`.
- **Missing shots are fine:** any shot without a photo shows a calm emoji picture instead.
- **Profile photos (optional):** put them in `avatars/<member>.jpg`, like `avatars/ollie.jpg` or `avatars/grandma.heic`. They're cropped to the centre square.
- **The live photo** doesn't go here. It goes in `../live/workout.jpg`.

After adding photos, run `npm run demo:photos`. It only processes new or changed photos. If the demo is already running, also run `npm run demo:reset`.

If a photo shows up sideways, export it from Photos as a JPEG and use that file instead.

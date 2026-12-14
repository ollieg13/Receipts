# Demo photos

Photos and clips for the Gullick Family party go in this folder. The full shooting plan, grouped by room, is **`../PHOTO-LIST.md`**. Photo and clip files here are git-ignored, so they stay on this computer. Every file is re-encoded, so no location, date or phone model gets into the demo.

| What | Where | Example |
| --- | --- | --- |
| Scene shots (the scripted posts) | this folder | `S07.jpg`, `S07-yoga mat.HEIC` |
| Profile photos | `avatars/<member>` | `avatars/ollie.jpg`, `avatars/grandma.heic` |
| Extra photos for the ~300 older posts | `pool/<kind>-<n>` | `pool/walk-1.jpg`, `pool/read-2.png` |
| Clips (penalty video proof) | `video/<id>` | `video/V01.mov` (Nick washing Grandma's car) |
| The photo you post live | `../live/workout.jpg` | not here |

- **Names:** the id, or the id followed by `-`, `_` or a space and anything you like. Photos: jpg, jpeg, png, heic, heif or webp. Clips: mov or mp4 (the only clip types git ignores). Upper or lower case is fine.
- **What's still missing:** `npm run demo:photos -- --list` prints the checklist with what you already have ticked; `-- --report` prints a shorter table.
- **Everything is optional.** A scene shot without a photo borrows a pool photo of the same kind, else shows a calm emoji picture. A member without a profile photo keeps the avatar the app draws. The pool falls back to emoji pictures per kind.
- **Profile photos** are cropped square around the face (macOS finds it), or around a pet, else the upper third of a portrait photo. Only use someone's face if they agreed; a pet, an object that stands for them, or their initial on paper works too.
- **Pool photos** are used in turn for posts of that kind, so neighbouring posts differ. With fewer than 3 photos of a kind, crops of them are added.
- **Clips** are cut to the first 8 seconds, cropped to the centre square at 480 px and saved without sound (the app's own limits for video proof). A clip replaces the still for the same proof (V01 replaces S01). Shoot upright and keep the action in the middle.

After adding files, run `npm run demo:photos`. It only redoes new or changed files. If the demo is already running, also run `npm run demo:reset`. If the demo's photo upload page is running, dropping files there saves them under these names for you.

If a photo shows up sideways, export it from Photos as a JPEG and use that file instead. If a clip is refused, export it from Photos as "Most Compatible" (H.264) .mov.

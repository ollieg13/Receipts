# The live photo

Save the workout photo you'll post during the demo here as `workout.jpg`, and make sure it's a real JPEG. The demo copies it to your Desktop so it's one click away in the photo picker. Image files here are git-ignored.

To convert an iPhone HEIC: `sips -s format jpeg IMG_1234.HEIC --out demo/gullick/live/workout.jpg`

To check it: `npm run demo:photos -- --report`. The `LIVE photo` line says whether it's ready or missing.

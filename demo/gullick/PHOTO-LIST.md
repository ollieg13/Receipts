# Photo list: the Gullick Family demo

The shooting plan for the live demo, made from `demo/gullick/family.json` by `python3 scripts/demo/photos.py --write-list`. To see what you already have, ticked: `python3 scripts/demo/photos.py --list`.

Every slot is optional. Anything missing gets a stand-in: a scene shot borrows a pool photo of the same kind, else a calm emoji picture; a member without a profile photo keeps the avatar the app draws. Nothing breaks if you only do the minimum.

## How to add them

1. Save each file under the name shown, in the folder shown. Any of jpg, jpeg, png, heic, heif or webp for photos; mov, mp4 for clips. Upper or lower case is fine, and `S07-yoga mat.HEIC` counts as `S07`.
2. Run `npm run demo:photos` (it only redoes what changed and prints what is still missing). If the demo is already running, then run `npm run demo:reset`.
3. If the demo's photo upload page is running, you can drop files there instead: it saves them under these same names.

Sizes are handled for you: photos are re-encoded (longest side 1080 px), profile photos are cropped square around the face, clips are cut to their first 8 seconds, cropped to the centre square and saved without sound. Shoot photos upright with the subject in the middle: the feed shows the centre square.

**Privacy.** These files stay on this Mac: `demo/gullick/photos/` and `demo/gullick/live/` are ignored by git, and the manifest strips location, date and camera data. Only use a real person's face as their profile photo, or in a shot, if they agreed. Otherwise use a pet, an object that stands for them, or their initial drawn on paper. Crop names and faces out of screenshots (call screens, sleep and run apps).

**It's evening.** Outdoor shots (walks, the car, the yard) can come from your camera roll: AirDrop them over. A clean car or a walk photo from last month is fine.

## Minimum set (about 15 minutes)

What the audience sees without anyone scrolling: the live photo, Nick's pinned proof, the first posts in the feed, Ollie's own posts, and the three phones' profile photos.

- [ ] **LIVE** The photo you post LIVE during the demo (Workout): A workout photo you took yourself: weights, a gym, shoes by the door. The demo copies it to your Desktop so it is one click away in the file picker. Save as `demo/gullick/live/workout.jpg`
- [ ] **S01** Nick's penalty proof: Grandma's car, washed: A freshly washed car, ideally with a bucket and sponge next to it. Any car is fine. Save as `demo/gullick/photos/S01.jpg`
- [ ] **S02** Grandma, Walk 30 minutes (Monday morning): A street or path in early morning light, or walking shoes on the sidewalk. Save as `demo/gullick/photos/S02.jpg`
- [ ] **S03** Grandma, Garden (Monday morning): Houseplants or a plant on a windowsill being watered. Save as `demo/gullick/photos/S03.jpg`
- [ ] **S04** Matthew's FAKE run (the post you void live): A TV remote on an unmade bed, in daylight. The film's camera goes in on the remote: keep it sharp, a bit right of the middle, in the lower half. Save as `demo/gullick/photos/S04.jpg`
- [ ] **S11** Ollie, Sleep 8 hours: A made bed, or a phone alarm or sleep app screen showing the morning. Save as `demo/gullick/photos/S11.jpg`
- [ ] **S28** Ollie, Read 30 minutes (Monday morning): A book on your desk or nightstand (a different one from S06). Save as `demo/gullick/photos/S28.jpg`
- [ ] **avatar-ollie** Ollie's profile photo: Ollie's face, with their OK (a selfie is fine: the crop finds the face). Or something that stands for Ollie: dumbbells or a guitar. Or their initial drawn big on paper. Save as `demo/gullick/photos/avatars/ollie.jpg`
- [ ] **avatar-mom** Mom's profile photo: Mom's face, with their OK (a selfie is fine: the crop finds the face). Or something that stands for Mom: a yoga mat or a favourite mug. Or their initial drawn big on paper. Save as `demo/gullick/photos/avatars/mom.jpg`
- [ ] **avatar-grandma** Grandma's profile photo: Grandma's face, with their OK (a selfie is fine: the crop finds the face). Or something that stands for Grandma: her garden or a crossword. Or their initial drawn big on paper. Save as `demo/gullick/photos/avatars/grandma.jpg`

## Ideal set, grouped by where you shoot

Priority 1 = on screen during the 5-minute demo; 2 = seen if someone scrolls; 3 = history and profile grids.

### People: profile photos (text the family now, the answers take a while)

- [ ] P1 **avatar-ollie** Ollie's profile photo. *Shoot:* Ollie's face, with their OK (a selfie is fine: the crop finds the face). Or something that stands for Ollie: dumbbells or a guitar. Or their initial drawn big on paper. *Shows:* Next to every post and comment by Ollie, the story rings on Home, standings and profiles. Save as `demo/gullick/photos/avatars/ollie.jpg`
- [ ] P1 **avatar-mom** Mom's profile photo. *Shoot:* Mom's face, with their OK (a selfie is fine: the crop finds the face). Or something that stands for Mom: a yoga mat or a favourite mug. Or their initial drawn big on paper. *Shows:* Next to every post and comment by Mom, the story rings on Home, standings and profiles. Save as `demo/gullick/photos/avatars/mom.jpg`
- [ ] P1 **avatar-grandma** Grandma's profile photo. *Shoot:* Grandma's face, with their OK (a selfie is fine: the crop finds the face). Or something that stands for Grandma: her garden or a crossword. Or their initial drawn big on paper. *Shows:* Next to every post and comment by Grandma, the story rings on Home, standings and profiles. Save as `demo/gullick/photos/avatars/grandma.jpg`
- [ ] P1 **avatar-joe** Joe's profile photo. *Shoot:* Joe's face, with their OK (a selfie is fine: the crop finds the face). Or something that stands for Joe: the grill or a golf ball. Or their initial drawn big on paper. *Shows:* Next to every post and comment by Joe, the story rings on Home, standings and profiles. Save as `demo/gullick/photos/avatars/joe.jpg`
- [ ] P1 **avatar-matthew** Matthew's profile photo. *Shoot:* Matthew's face, with their OK (a selfie is fine: the crop finds the face). Or something that stands for Matthew: a meal-prep box or a dumbbell. Or their initial drawn big on paper. *Shows:* Next to every post and comment by Matthew, the story rings on Home, standings and profiles. Save as `demo/gullick/photos/avatars/matthew.jpg`
- [ ] P1 **avatar-nick** Nick's profile photo. *Shoot:* Nick's face, with their OK (a selfie is fine: the crop finds the face). Or something that stands for Nick: a games controller or a soapy sponge. Or their initial drawn big on paper. *Shows:* Next to every post and comment by Nick, the story rings on Home, standings and profiles. Save as `demo/gullick/photos/avatars/nick.jpg`
- [ ] P2 **avatar-mollie** Mollie's profile photo. *Shoot:* Mollie's face, with their OK (a selfie is fine: the crop finds the face). Or something that stands for Mollie: running shoes or a book. Or their initial drawn big on paper. *Shows:* Next to every post and comment by Mollie, the story rings on Home, standings and profiles. Save as `demo/gullick/photos/avatars/mollie.jpg`
- [ ] P2 **avatar-dad** Dad's profile photo. *Shoot:* Dad's face, with their OK (a selfie is fine: the crop finds the face). Or something that stands for Dad: a rake or a bike helmet. Or their initial drawn big on paper. *Shows:* Next to every post and comment by Dad, the story rings on Home, standings and profiles. Save as `demo/gullick/photos/avatars/dad.jpg`
- [ ] P2 **avatar-tracy** Tracy's profile photo. *Shoot:* Tracy's face, with their OK (a selfie is fine: the crop finds the face). Or something that stands for Tracy: a set dinner table. Or their initial drawn big on paper. *Shows:* Next to every post and comment by Tracy, the story rings on Home, standings and profiles. Save as `demo/gullick/photos/avatars/tracy.jpg`
- [ ] P2 **avatar-keilah** Keilah's profile photo. *Shoot:* Keilah's face, with their OK (a selfie is fine: the crop finds the face). Or something that stands for Keilah: a coffee cup or a spin bike. Or their initial drawn big on paper. *Shows:* Next to every post and comment by Keilah, the story rings on Home, standings and profiles. Save as `demo/gullick/photos/avatars/keilah.jpg`
- [ ] P2 **avatar-maddy** Maddy's profile photo. *Shoot:* Maddy's face, with their OK (a selfie is fine: the crop finds the face). Or something that stands for Maddy: a plant or hiking boots. Or their initial drawn big on paper. *Shows:* Next to every post and comment by Maddy, the story rings on Home, standings and profiles. Save as `demo/gullick/photos/avatars/maddy.jpg`
- [ ] P2 **avatar-zach** Zach's profile photo. *Shoot:* Zach's face, with their OK (a selfie is fine: the crop finds the face). Or something that stands for Zach: a basketball. Or their initial drawn big on paper. *Shows:* Next to every post and comment by Zach, the story rings on Home, standings and profiles. Save as `demo/gullick/photos/avatars/zach.jpg`
- [ ] P2 **avatar-olivia** Olivia's profile photo. *Shoot:* Olivia's face, with their OK (a selfie is fine: the crop finds the face). Or something that stands for Olivia: a soccer ball. Or their initial drawn big on paper. *Shows:* Next to every post and comment by Olivia, the story rings on Home, standings and profiles. Save as `demo/gullick/photos/avatars/olivia.jpg`

### Kitchen

- [ ] P1 **S13** Nick, Do the dishes. *Shoot:* A full dish rack or an empty, clean sink. *Shows:* Scene 2: near the top of every feed; Nick's story ring. Save as `demo/gullick/photos/S13.jpg`
- [ ] P2 **S14** Mom, Cook dinner for the family (Sunday). *Shoot:* Dinner on the table or a dish fresh out of the oven. *Shows:* Sunday's posts, just below Monday's in the feed; Mom's profile. Save as `demo/gullick/photos/S14.jpg`
- [ ] P2 **S15** Tracy, Family dinner, phones away. *Shoot:* Phones in a basket or bowl, or a set dinner table. *Shows:* Sunday's posts in the feed; Tracy's profile. Save as `demo/gullick/photos/S15.jpg`
- [ ] P2 **S18** Grandma, Bake something. *Shoot:* Cookies on a tray or a plate of baked goods. *Shows:* Sunday's posts in the feed; Grandma's profile. Save as `demo/gullick/photos/S18.jpg`
- [ ] P2 **S20** Dad, Do the dishes (after Sunday dinner). *Shoot:* A big stack of clean dishes or a dishwasher being loaded. *Shows:* Sunday's posts in the feed (the first one below Monday's); Dad's profile. Save as `demo/gullick/photos/S20.jpg`
- [ ] P2 **S22** Matthew, Meal prep for the week. *Shoot:* Food containers lined up on a counter. *Shows:* Sunday's posts in the feed; Matthew's profile. Save as `demo/gullick/photos/S22.jpg`
- [ ] P2 **S26** Keilah, Cook dinner for the family. *Shoot:* A pot of soup on the stove. *Shows:* Saturday's posts in the feed; Keilah's profile. Save as `demo/gullick/photos/S26.jpg`
- [ ] P3 **V02** Dad's penalty proof: the dishes after Sunday dinner (clip). *Shoot:* A short video of someone scrubbing a big pan or drying a stack of plates. Keep the action in the middle; the first 8 seconds are used, without sound. *Shows:* Dad's profile grid and the feed two weeks back. Replaces S34. Save as `demo/gullick/photos/video/V02.mov`
- [ ] P3 **S33** Keilah's penalty proof: breakfast for everyone (3 weeks ago). *Shoot:* A stack of pancakes, or a big breakfast on the table. *Shows:* Keilah's profile grid and the feed three weeks back. Save as `demo/gullick/photos/S33.jpg`
- [ ] P3 **S34** Dad's penalty proof: dishes after Sunday dinner (2 weeks ago). *Shoot:* A clean roasting pan on the drying rack, or a full rack of clean dishes. *Shows:* Dad's profile grid and the feed two weeks back. Only used when there is no clip V02. Save as `demo/gullick/photos/S34.jpg`

### Around the house: bedroom, living room, plants, laundry

- [ ] P1 **S03** Grandma, Garden (Monday morning). *Shoot:* Houseplants or a plant on a windowsill being watered. *Shows:* Scene 2: near the top of every feed, right under Matthew's fake run; Grandma's story ring. Save as `demo/gullick/photos/S03.jpg`
- [ ] P1 **S04** Matthew's FAKE run (the post you void live). *Shoot:* A TV remote on an unmade bed, in daylight. The film's camera goes in on the remote: keep it sharp, a bit right of the middle, in the lower half. *Shows:* Scene 2: the newest post in every feed and in Standings > Posts, where Ollie voids it. Save as `demo/gullick/photos/S04.jpg`
- [ ] P1 **S11** Ollie, Sleep 8 hours. *Shoot:* A made bed, or a phone alarm or sleep app screen showing the morning. *Shows:* Scene 2: Ollie's Monday post: every feed, his story ring and the first row of his profile. Save as `demo/gullick/photos/S11.jpg`
- [ ] P1 **S12** Mollie, Sleep 8 hours. *Shoot:* A different made bed, or a phone on a nightstand. *Shows:* Scene 2: this week's posts in every feed; Mollie's story ring. Save as `demo/gullick/photos/S12.jpg`
- [ ] P1 **S17** Ollie, Clean a room. *Shoot:* A tidy bedroom or desk. *Shows:* Scene 2: Ollie's profile grid, top rows; Sunday in the feed. Save as `demo/gullick/photos/S17.jpg`
- [ ] P1 **S29** Matthew, Sleep 8 hours (Monday morning). *Shoot:* A phone alarm or sleep-tracker screen showing about 8 hours (crop out names), or a bed in morning light. Different from S11 and S12. *Shows:* Scene 2: this week's posts in every feed; Matthew's story ring. Save as `demo/gullick/photos/S29.jpg`
- [ ] P1 **S30** Zach, Sleep 8 hours: "Slept in" (Monday morning). *Shoot:* Sun coming through the curtains, or a messy bed with a game controller on it. *Shows:* Scene 2: this week's posts in every feed; Zach's story ring. Save as `demo/gullick/photos/S30.jpg`

### Desk, books and music

- [ ] P1 **S06** Maddy, Read 30 minutes. *Shoot:* An open book next to a cup of coffee. *Shows:* Scene 2: this week's posts in every feed; Maddy's story ring. Save as `demo/gullick/photos/S06.jpg`
- [ ] P1 **S16** Ollie, Walk 30 minutes (Sunday). *Shoot:* A park or a path in daylight. *Shows:* Scene 2: Ollie's profile grid, top rows; Sunday in the feed. Save as `demo/gullick/photos/S16.jpg`
- [ ] P1 **S28** Ollie, Read 30 minutes (Monday morning). *Shoot:* A book on your desk or nightstand (a different one from S06). *Shows:* Scene 2: Ollie's Monday post: every feed, his story ring and the first row of his profile. Save as `demo/gullick/photos/S28.jpg`

### Workout gear and sport (indoors is fine)

- [ ] P1 **LIVE** The photo you post LIVE during the demo (Workout). *Shoot:* A workout photo you took yourself: weights, a gym, shoes by the door. The demo copies it to your Desktop so it is one click away in the file picker. *Shows:* Scene 2: Ollie posts it live (Workout, +15 pts, up to #1); it shows up on Mom's and Grandma's phones at once. Save as `demo/gullick/live/workout.jpg`
- [ ] P1 **S05** Keilah, Workout (spin class). *Shoot:* Gym equipment, a stationary bike, or dumbbells. *Shows:* Scene 2: this week's posts in every feed; Keilah's story ring. Save as `demo/gullick/photos/S05.jpg`
- [ ] P1 **S07** Mom, Yoga or stretching. *Shoot:* A yoga mat rolled out on the floor. *Shows:* Scene 2: Mom's own Monday post, in every feed and her story ring. Save as `demo/gullick/photos/S07.jpg`
- [ ] P1 **S10** Olivia, Yoga or stretching. *Shoot:* Sneakers and a water bottle on the floor. *Shows:* Scene 2: this week's posts in every feed; Olivia's story ring. Save as `demo/gullick/photos/S10.jpg`
- [ ] P1 **S27** Ollie, Workout (Saturday). *Shoot:* Weights, a gym, or workout shoes. *Shows:* Scene 2: Ollie's profile grid, top rows; Saturday in the feed. Save as `demo/gullick/photos/S27.jpg`
- [ ] P2 **S19** Mollie, Go for a run. *Shoot:* Running shoes, or a run route on a phone screen. *Shows:* Sunday's posts in the feed; Mollie's profile. Save as `demo/gullick/photos/S19.jpg`
- [ ] P2 **S24** Zach, Play a sport. *Shoot:* A basketball, hoop, or court. *Shows:* Saturday's posts in the feed; Zach's profile. Save as `demo/gullick/photos/S24.jpg`
- [ ] P2 **S25** Olivia, Play a sport. *Shoot:* A soccer ball, cleats, or a field. *Shows:* Saturday's posts in the feed; Olivia's profile. Save as `demo/gullick/photos/S25.jpg`

### Car and garage

- [ ] P1 **V01** Nick's penalty proof: washing Grandma's car (clip). *Shoot:* A short video, 5 to 15 seconds, of someone sponging or rinsing a car. Hold the phone upright and keep the action in the middle: the app shows the centre square. The first 8 seconds are used, without sound. *Shows:* Scene 2: pinned at the top of every phone's feed, playing by itself (muted, looping); Nick's profile grid. Replaces S01. Save as `demo/gullick/photos/video/V01.mov`
- [ ] P1 **S01** Nick's penalty proof: Grandma's car, washed. *Shoot:* A freshly washed car, ideally with a bucket and sponge next to it. Any car is fine. *Shows:* Scene 2: pinned at the top of every phone's feed. Only used when there is no clip V01. Save as `demo/gullick/photos/S01.jpg`
- [ ] P3 **S32** Joe's penalty proof: cleaned out the garage (4 weeks ago). *Shoot:* A tidy garage shelf, or golf clubs leaning on a wall. *Shows:* Joe's profile grid and the feed four weeks back. Save as `demo/gullick/photos/S32.jpg`

### Outdoors (after dark: use photos already on your phone)

- [ ] P1 **S02** Grandma, Walk 30 minutes (Monday morning). *Shoot:* A street or path in early morning light, or walking shoes on the sidewalk. *Shows:* Scene 1: the first photo in the brand-new party (Grandma's first post, on the Day-1 phone and Mom's). Scene 2: in every feed and Grandma's story ring. Save as `demo/gullick/photos/S02.jpg`
- [ ] P1 **S08** Dad, Walk 30 minutes. *Shoot:* A different street or path, or the dog on a leash if you have one. *Shows:* Scene 2: this week's posts in every feed; Dad's story ring. Save as `demo/gullick/photos/S08.jpg`
- [ ] P1 **S09** Tracy, Walk 30 minutes. *Shoot:* Trees or houses along a neighborhood walk. *Shows:* Scene 2: near the top of every feed; Tracy's story ring. Save as `demo/gullick/photos/S09.jpg`
- [ ] P2 **S21** Joe, Yard work. *Shoot:* Raked leaves, a rake, or a lawn. *Shows:* Saturday's posts in the feed; Joe's profile. Save as `demo/gullick/photos/S21.jpg`
- [ ] P2 **S23** Maddy, Hike. *Shoot:* A trail, hill, or view outdoors. *Shows:* Saturday's posts in the feed; Maddy's profile. Save as `demo/gullick/photos/S23.jpg`
- [ ] P3 **S31** Zach's penalty proof: raked the leaves (5 weeks ago). *Shoot:* Bags or a pile of raked leaves, or a rake leaning on a fence. *Shows:* Zach's profile grid and the feed five weeks back. Save as `demo/gullick/photos/S31.jpg`

## Extra photos for older posts (all priority 3)

The seeder makes up about 300 older posts. Each takes a photo of its kind from `demo/gullick/photos/pool/` (in turn, so neighbouring posts differ; with fewer than 3 photos it adds crops of them). Name them `<kind>-<n>.jpg`; more than the count shown is fine, up to 4 per kind. A kind without any keeps its emoji pictures, which also looks deliberate. Ordered by how often the kind appears.

### Kitchen

- **Cook dinner for the family** (cook): A pot on the stove, dinner on a plate, vegetables on a board. Mostly Mom, Keilah, Tracy, Matthew. [ ] `cook-1` [ ] `cook-2` [ ] `cook-3`
- **Do the dishes** (dishes): A clean sink, a full drying rack, a dishwasher. Mostly Dad, Joe, Nick. [ ] `dishes-1` [ ] `dishes-2`
- **Bake something** (bake): Cookies, bread, a cake, a muffin tray. Mostly Grandma, Mollie, Olivia, Maddy. [ ] `bake-1` [ ] `bake-2` [ ] `bake-3`
- **Meal prep for the week** (mealprep): Food boxes lined up on the counter. Mostly Matthew. [ ] `mealprep-1` [ ] `mealprep-2`
- **Family dinner, phones away** (dinner): A set table, phones in a basket. Mostly Tracy. [ ] `dinner-1` [ ] `dinner-2`

### Around the house: bedroom, living room, plants, laundry

- **Sleep 8 hours** (sleep): A made bed, a nightstand, an alarm or sleep screen. Mostly Mollie, Ollie, Matthew, Dad. [ ] `sleep-1` [ ] `sleep-2` [ ] `sleep-3`
- **Phone off by 10pm** (phone): A phone face down or in a drawer, a book instead of a screen. Mostly Mom. [ ] `phone-1` [ ] `phone-2`
- **Clean a room** (clean): A tidy room, a vacuum cleaner, a clean desk. Mostly Mom, Mollie, Ollie, Tracy. [ ] `clean-1` [ ] `clean-2` [ ] `clean-3`
- **Fold the laundry** (laundry): Folded laundry, a laundry basket. Mostly Ollie, Zach. [ ] `laundry-1` [ ] `laundry-2`
- **Garden** (garden): Houseplants, a watering can, a garden bed. Mostly Grandma, Maddy. [ ] `garden-1` [ ] `garden-2`
- **Call a family member** (call): A phone on a call or video call. Crop out names, and faces of anyone who hasn't agreed. Mostly Grandma, Mom, Tracy. [ ] `call-1` [ ] `call-2` [ ] `call-3`

### Desk, books and music

- **Read 30 minutes** (read): An open book, a stack of books, an e-reader. Mostly Grandma, Mom, Mollie, Ollie. [ ] `read-1` [ ] `read-2` [ ] `read-3`
- **Crossword or puzzle** (puzzle): A crossword, a jigsaw puzzle, a sudoku. Mostly Grandma. [ ] `puzzle-1` [ ] `puzzle-2`
- **Practice an instrument** (music): An instrument: guitar, piano keys, sheet music. Mostly Ollie. [ ] `music-1` [ ] `music-2`

### Workout gear and sport (indoors is fine)

- **Workout** (workout): Dumbbells, a gym, a bench, workout shoes. Mostly Ollie, Keilah, Matthew, Dad. [ ] `workout-1` [ ] `workout-2` [ ] `workout-3`
- **Go for a run** (run): Running shoes, a trail, a running app's map (crop out names). Mostly Mollie, Ollie, Keilah, Olivia. [ ] `run-1` [ ] `run-2` [ ] `run-3`
- **Play a sport** (sport): A ball (basketball, soccer, golf), a court, a field. Mostly Olivia, Joe, Zach, Nick. [ ] `sport-1` [ ] `sport-2` [ ] `sport-3`
- **Yoga or stretching** (yoga): A yoga mat, a stretch, a quiet corner of the living room. Mostly Mom, Mollie, Keilah, Tracy. [ ] `yoga-1` [ ] `yoga-2` [ ] `yoga-3`

### Outdoors (after dark: use photos already on your phone)

- **Walk 30 minutes** (walk): A sidewalk, a path, walking shoes, a street. Any walk from your camera roll. Mostly Grandma, Mom, Tracy, Maddy. [ ] `walk-1` [ ] `walk-2` [ ] `walk-3`
- **Bike ride** (bike): A bike, a helmet, a bike path. Mostly Dad, Nick. [ ] `bike-1` [ ] `bike-2`
- **Hike** (hike): A trail, a hill, a view. Mostly Maddy. [ ] `hike-1` [ ] `hike-2`
- **Yard work** (yard): A rake, a mown lawn, a bag of leaves. Mostly Dad, Joe. [ ] `yard-1` [ ] `yard-2`
- **Help a neighbor** (help): Carrying a neighbour's bins in, a shovelled path, a borrowed ladder. [ ] `help-1` [ ] `help-2`

Pool photos go in `demo/gullick/photos/pool/`, profile photos in `demo/gullick/photos/avatars/`, clips in `demo/gullick/photos/video/`, scene shots straight in `demo/gullick/photos/`, and the live photo is `demo/gullick/live/workout.jpg`.

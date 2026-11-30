# Local sound proof fixture

## Spatial Claw proof

In the local checkout, install the client and scripts dependencies with `npm ci` in each directory. From the repository root, launch the proof and open the printed URL.

```powershell
npm --prefix scripts run sound-lab -- --claw-proof
```

Open [The switch · Claw proof](http://127.0.0.1:5195/claw-proof.html). The command uses a single loopback listener and generates separate fixture source and build directories under `fixtures/sound-lab/`. Press Ctrl+C to stop it. Add `--build` to generate the content without listening.

1. Press **Start proof**. The simulated target is found and the scene video plays. Use **Pause / play video** to isolate the Claw for A/B listening.
2. Choose **Mono** or **Stereo · left click / right scrape**, wait for **cue ready**, and press **Trigger Claw** or click the Claw model. Either cue fires the same placed sampler. Changing cue replaces its current playback.
3. Use **Playback** and **Output** to compare the centred authored dry route with the spatial route on speakers or headphones. A cold headphone selection plays the latency-aligned speaker return until the HRTF probe is ready, then fades over 50 ms.
4. Drag the knobs vertically or use the arrow keys while focused. **Width** is full stereo separation in centimetres. Press Home or drag down to reach 0 cm during a cue. **Distance** is the full-level reference distance in centimetres. **Rolloff** is the inverse-distance attenuation factor. **Muffle** applies a low-pass filter to the spatial return, with bypass at 0%.
5. Change **Simulated camera** to move the active listener, toggle **Target in view** to lose and regain tracking, and toggle **Sounds** to mute and unmute the scene. The video goes directly to Master and also drives the voice sidechain. Claw goes through Duck → Page, so a speaking video lowers Claw while the video stays at its own level.

The reference is the **Centre · 25 cm** camera pose at 20 cm Width, 25 cm Distance, rolloff 1 and muffle 0%. The proof computes a dry-only trim for each cue and output mode using whole-cue stereo RMS with an additional 150 ms for the HRTF tail. Dry trim stays fixed as the listener moves and the spatial controls change. Changes in level caused by distance or filtering are audible.

For a printed page check on Android, use `adb reverse tcp:5195 tcp:5195` and open the [device camera view](http://127.0.0.1:5195/claw-proof.html?tracking=camera) on that device. Print the [target image](http://127.0.0.1:5195/assets/content/entries/screen/target.jpg) at 90 mm wide. Allow camera access, aim at the target, and use the same Claw controls. Real-device tracking and listening are the subsequent checks in #427.

## Sound Lab reader and editor

From the repository root, run `npm --prefix scripts run sound-lab`. It prepares the assets, builds the
fixture and starts the reader, API and editor on localhost. Stop the three processes with Ctrl+C.

- [Reader](http://localhost:5174/sound-lab/)
- [Editor](http://localhost:5175/editor/)
- [Local API health](http://127.0.0.1:8080/api/health)

Use a narrow desktop window to open the reader instead of its desktop landing page.

The local API uses the SQLite and sign-in configuration in [Try it](../../docs/editor.md#try-it-the-demo-experience-or-the-fixtures-studio-scenes).
In the editor, choose **New → From an export → URL** and import
`http://localhost:5174/src/game.config.json` with assets at `http://localhost:5174` into `sound-lab`.
On this machine the local Demo Book draft also has the [sound scene on pages 5–6](http://localhost:5175/editor/demo/the-switch/). The two green hoses run from the crosses to the pitch and pan sockets on the claw.
Open **5–6 The switch**. The editor starts with **The screen** lost. In Logic, fire **targetFound** to show it and start the video. Fire **targetLost** to hide it and pause the video. The tree’s eye drives the same tracker.

The target image, video and four subtitle tracks come from the checkout's demo. The asset script
copies the local sandbox models when they exist and generates simple shapes otherwise. It also
generates the sample. All generated and copied assets are ignored.

The sound lab replaces the reader’s generated content. Client tests that expect the standard fixture fail
until you rebuild it. Run these commands in a fresh PowerShell window at the repository root.

```powershell
$env:OSCT_CONTENT_DIR = 'fixtures/content'
npm --prefix client run content
```

Drag the round centre of either cross to turn its LFO frequency. Release it to spring back to the authored frequency. The two outputs still feed the claw’s pitch and pan.

Select the **Claw** card in Logic. In the Inspector, choose an audio file under **Sample**, then press **Fire** beside **trigger** to hear it through the page mix while the target is found.

Select **voice** in Logic to adjust its **threshold** (dBFS). Above the threshold the detector lowers the **Page** mix, including new sounds connected to Page. The video feeds **Master** directly, so its voice keeps its level. Attack and release control how quickly the background falls and returns.
The sampler's read-only waveform appears below **Sample** in the Inspector and as a compact strip on Claw's Logic card. Fire **targetFound** to run the scene. The two crosses move the live sample start and length over the recorded waveform. Fire Claw's trigger to see the playhead. Attack and release shape the fade overlay.

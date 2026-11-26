# Local sound proof fixture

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

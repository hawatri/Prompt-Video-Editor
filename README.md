# PromptVideoEditor

**Describe an edit. Watch a crew of AI agents make it on a real timeline. Change anything yourself.**

A video editor that runs on your own computer, on Windows, macOS and Linux. You add clips and write one sentence. The agents cut, grade, title, caption and mix while you watch their cursors work, and every change they make is an ordinary clip or setting that you can drag, trim or undo.

[![Preview of the demo: agents cut a video on the timeline, then the finished edit plays](docs/images/demo.webp)](https://cdn.jsdelivr.net/gh/hawatri/Prompt-Video-Editor@67f5e34/docs/demo.mp4)

**[▶ Watch the demo with sound](https://cdn.jsdelivr.net/gh/hawatri/Prompt-Video-Editor@67f5e34/docs/demo.mp4)** (85 seconds). One prompt, *"Copy the style of the reference"*, and five agents build an edit with 20 picture layers and 4 sound tracks. It is a real run that took 3 min 45 s, sped up, with the speed shown on screen.

### Set it up with one paste
Paste this into **Claude Code, Codex, OpenCode or any other coding agent**. It does the whole installation for you:

```text
Set up PromptVideoEditor on this computer for me.
1. Clone https://github.com/hawatri/Prompt-Video-Editor.git into a new folder here and go into it. If Git or Node.js 22 or newer is missing, tell me and offer to install it.
2. Run "node setup.mjs --check" and tell me in plain words what is missing. Ask me before you install anything on my system, and ask if I want speech recognition and cut-outs (about 1.5 GB).
3. When I agree, run "node setup.mjs --yes", or "node setup.mjs --yes --basic" without that part. It can take several minutes. Fix what fails, using "If something goes wrong" in README.md.
4. Run "npm run smoke" to prove that it works.
5. Start the editor with "npm start" in the background, open http://localhost:4310 in my browser, and tell me how to start it again next time.
Never ask me for passwords or API keys. I sign in to my AI and enter keys myself.
```

Prefer to do it yourself? One command does it if you already have Git and Node.js 22, on Windows, macOS and Linux:

```bash
git clone https://github.com/hawatri/Prompt-Video-Editor.git && cd Prompt-Video-Editor && node setup.mjs && npm start
```
Then open http://localhost:4310. In the older Windows PowerShell, use **Command Prompt** instead, or follow the [steps below](#install).

![Five agents editing a film at the same time, each with its own named cursor on the timeline](docs/images/agents.jpg)

**Jump to:** [Install](#install) · [Your first video](#your-first-video) · [Meet the crew](#meet-the-crew) · [Templates](#templates) · [Tour](#a-tour-of-the-editor) · [Shortcuts](#shortcuts) · [If something goes wrong](#if-something-goes-wrong) · [How it works](#how-it-works)

## Why it is different
- **A crew, not a chatbot.** A lead editor cuts while specialists prepare, then they all work at once.
- **A real timeline.** Nothing is locked inside an AI result. One click undoes a whole request.
- **Your choice of AI.** Claude Code, Codex, OpenCode, or your own API key, including local models.
- **Local.** Projects, footage and exports stay on your computer. Only what the agents look at goes to the AI you chose.
- **Accurate.** Cuts snap to the measured sound, not to guesses in the transcript, and content can shift by 1 ms.

## Install

### 1. Get the files
With [Git](https://git-scm.com):
```bash
git clone https://github.com/hawatri/Prompt-Video-Editor.git
cd Prompt-Video-Editor
```
Without Git: press the green **Code** button on the GitHub page, choose **Download ZIP**, and unpack it. Use a folder with plenty of free space, because your projects are saved inside it.

### 2. Run the setup
The setup is the same on every system. It looks at what you already have, asks before it installs anything, and is safe to run again.

| Your system | Do this |
|---|---|
| **Windows** 10 or 11 | Double-click **`Setup.bat`** |
| **macOS** | Open Terminal in the folder and run `./setup.sh` |
| **Linux** | Open a terminal in the folder and run `./setup.sh` |

<details><summary>How do I open a terminal in the folder?</summary>

- **macOS:** right-click the folder in Finder and choose **Services > New Terminal at Folder**. Or type `cd ` (with a space) in Terminal, drag the folder in and press Enter.
- **Linux:** right-click inside the folder and choose **Open in Terminal**.
- If you see *permission denied*, run `chmod +x setup.sh start.sh` once. A ZIP download can lose that setting.
</details>

What it does, step by step:

| Step | What | Why |
|---|---|---|
| 1. The basics | Checks [Node.js](https://nodejs.org) 22 or newer and [FFmpeg](https://ffmpeg.org) | Node runs the editor, FFmpeg reads and writes video |
| 2. The editor | Downloads the packages and a small browser | The browser draws previews and exports |
| 3. Speech and cut-outs | Optional, about 1.5 GB: Python packages in a private `.venv` folder | Transcripts, captions, removing backgrounds, words behind a person |
| 4. The AI | Looks for Claude Code, Codex and OpenCode | One of them, or an API key, runs the agents |

When it is happy, it ends like this:
```text
1. The basics
  ok    Node.js 26.8.1
  ok    FFmpeg
2. The editor
  ok    Packages are installed
  ok    Preview browser is ready
3. Speech recognition and cut-outs
  ok    Speech recognition and cut-outs are installed
4. The AI that edits
  ok    Claude Code found

All set
```
It installs missing programs with your system's own package manager: winget on Windows, [Homebrew](https://brew.sh) on macOS, and apt, dnf, pacman or zypper on Linux. If you have none of these, it tells you what to download.

Options: `node setup.mjs --check` only looks and changes nothing, `--basic` skips step 3, and `--yes` answers yes to everything.

### 3. Connect an AI
You need **one** of these. All of them use your own account.

| | Install | Sign in |
|---|---|---|
| [Claude Code](https://claude.com/claude-code) | `npm install -g @anthropic-ai/claude-code` | run `claude` once and follow the steps |
| [Codex](https://developers.openai.com/codex) | `npm install -g @openai/codex` | `codex login` |
| [OpenCode](https://opencode.ai) | `npm install -g opencode-ai` | `opencode auth login` |
| An API key | nothing | paste it in the editor under **File > Settings** |

An API key works with Anthropic, OpenAI, OpenRouter, Google Gemini, or any address that speaks the OpenAI format, such as Ollama. The model must support tool use, and should be able to see pictures. Keys are stored in `settings.json` on your computer and are never shown again.

### 4. Start the editor

| Your system | Do this |
|---|---|
| **Windows** | Double-click **`Start Editor.bat`** |
| **macOS** | Double-click **`Start Editor.command`**, or run `./start.sh`. If macOS blocks the file the first time, right-click it and choose **Open** |
| **Linux** | Run `./start.sh` |
| Any, by hand | `npm start`, then open http://localhost:4310 |

The editor opens in your browser. Keep the small black window open while you work; closing it stops the editor. The first start takes a little longer because it builds the interface.

To update later: `git pull`, then run the setup again. Your projects are not touched.

### Without a terminal: the installer
There is also a normal installer with Node.js and FFmpeg inside. It is new and not published as a download yet: GitHub builds and tests it (**Actions > Installer** on this repository; open a finished run and take the file for your computer, which needs a GitHub account). The first start fetches a small browser for drawing previews, so be online.

- **Windows 10 and 11:** run the setup; no administrator needed. It is not signed, so SmartScreen may warn: *More info*, *Run anyway*. The icon next to the clock opens and quits the editor.
- **macOS:** drag the app to Applications. It is not signed with an Apple certificate, so macOS blocks it the first time: *System Settings, Privacy & Security, Open Anyway*.
- **Linux x64 (Ubuntu 22.04 or newer):** unpack, run `./add-to-menu.sh`, start it from the menu.

Projects are in the folder `PromptVideoEditor` in your home folder; updating or removing the editor never deletes them. Transcripts and cut-outs are optional (about 1.5 GB): choose *Set up speech and cut-outs*. You still need Claude Code, Codex, OpenCode or an API key.

## Your first video

### 1. Create a project and pick your AI
Give the video a name, choose a format (9:16 for Reels and Shorts, 16:9 for YouTube, square or 4:5) and press **Create**. The first time, the editor asks which AI should edit. It marks the ones that are ready on your computer. You can change this later in **File > Settings**.

![The start page: a new video on the left, recent projects with cover pictures on the right](docs/images/projects.jpg)

Your projects are listed on the same page. **Duplicate** makes a second copy of one, to try another direction without risking the first.

![The question which AI should edit, with Claude Code, Codex, OpenCode and API key to choose from](docs/images/choose-ai.jpg)

### 2. Add a style and your clips

![A new project: Style and Your clips on the left, imported media beside them, an empty timeline below](docs/images/new-project.jpg)

- **Style** is optional. Drop in one or more videos whose look you like, or choose a [template](#templates). The agents measure a reference's shot lengths, cuts on the beat, speech pace and colour, and imitate them. Its pictures are never used. With several references you can say what each is for: pacing, colour, captions, graphics, movement or sound.
- **Your clips** takes video, music and pictures. Speech is transcribed by itself. You do not have to wait for it.

### 3. Say what you want
Write it in the box at the bottom left and press Enter. Be as short or as exact as you like:

> Copy the style of the reference with my clips, and use the song I imported.

> A punchy 15 second reel with a hook title and captions. Cut on the beat.

> Remove the pauses, add captions like @stacked-word-captions, and put FOCUS behind my head.

Type `@` to pick a template or name one of your files. The menu under the box sets how many agents work. **Auto** starts five for the first edit, then one who calls in help when a request needs it. More agents use more of your plan or credit.

### 4. Watch, then fine-tune

![The finished edit with title, labels, transitions and music on the timeline](docs/images/finished.jpg)

Each agent has a named cursor that goes where it is really working. When a title is being made you see its code and the picture appear together. You can edit at the same time, and **Undo this edit** takes back everything a request did.

Select any clip to change it in the **Inspector** on the right, or just ask for the next change: *"make the title bigger and start it later"*.

**Check the edit** (File menu, Shift+K) looks for what viewers would notice: black frames, words cut in half, text that is gone before it can be read or lies on the captions, music that drowns the voice, long pauses. Click one to go there; many have a one-click fix. The agents run the same check before they say they are done. It measures, it has no taste: still watch your video once.

### 5. Export
Open **Deliver** at the bottom, choose a format and press export. The file is saved in the project's `exports` folder.

Tick **Export when done** under the agent box (or **Export after every build** on the Deliver page) and the whole video is exported by itself each time the agents finish an edit. Only the stretches that changed are rendered again. Every version is kept unless you choose to keep only the newest.

**Even out loudness for social media** brings the whole mix to -14 LUFS, the level YouTube, Instagram and TikTok play at.

![The Deliver page: export after every build, finished exports and the formats to choose from](docs/images/export.jpg)

## Meet the crew
The small text in brackets is the job. The rest is personality.

| Agent | Job |
|---|---|
| **Gigachad** (lead editor) | Picks the shots, cuts them, sets the pace, checks everyone's work |
| **Doge** (colour) | Matches the shots and gives the video one look |
| **Nyan Cat** (titles and graphics) | Writes animated graphics in code |
| **Keyboard Cat** (sound and music) | Effects, music, levels, voice clean-up |
| **Yapper** (captions) | Captions and misheard words |
| **Dramatic Chipmunk** (effects and transitions) | Movement, transitions, zooms |
| **Pointing Spider-Man** (callouts) | Labels, arrows, counters |
| **This Is Fine Dog** (checks every cut) | Looks for black gaps and clipped words |
| **Chill Guy** (editor) | Works alone on smaller requests, and calls the others when needed |
| **Surprised Pikachu** (thumbnails) | Designs thumbnails |

Names and jobs are in `MEMES` in `shared/crew.ts`. To teach the crew your taste, edit `server/prompt.ts`.

## Templates
![The template picker with a small drawing of every style](docs/images/templates.jpg)

31 editing styles are included, such as stacked words, numbered list, podcast clip and simple YouTube cuts. They are optional.

- **For a whole project:** choose one to three under *Style*, or File > *Choose a template*.
- **For one request:** type `@` or `/` in the request box and pick a template. `@` also lists your files, so you can write *"captions like @stacked-word-captions, colours from "beach.mp4""*.
- **Your own:** put a folder with a `SKILL.md` file in `skills/` and describe the style in it. It appears at the top of the list.

The styles come from [reels-edit](https://github.com/ryansimmpson/reels-edit), which was made for another program on a Mac. Here the agents follow the design rules with this editor's tools. One thing differs: there is no computer voice for narrated styles, so record or import your own.

## A tour of the editor

### Editing by hand
The agents and you work on the same timeline, and every edit can be undone.
- **Drop between clips.** With **Insert** on, a clip dropped on another one pushes it aside. Hold <kbd>Shift</kbd> to replace instead. <kbd>Alt</kbd>+<kbd>,</kbd> and <kbd>Alt</kbd>+<kbd>.</kbd> swap a clip with its neighbour.
- **Volume and fades on the clip.** Drag the line up or down, double-click it to add points, and pull the round handles for fades.
- **Keyframes.** Drag the diamonds on a selected clip, or open the curve editor with <kbd>Shift</kbd>+<kbd>C</kbd>.
- **Trim before adding.** The scissors next to a file in Media let you play it and mark the part to use.
- **Transitions.** Drag one from Effects onto a cut, or onto the free start or end of a clip, then pull its edge to make it longer.
- **Trimming** shows the last frame before the cut and the first one after it. <kbd>Esc</kbd> cancels any drag, and the timeline scrolls when you reach its edge.
- **Tracks.** Drag the bottom edge of a track's name to resize it. Several selected clips can move to another track together.
- **Speed ramps.** In the Inspector, under Time. **Keep the pitch** makes voices sound normal at the new speed.
- **Nested clips.** <kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>G</kbd> folds several clips into one that moves, scales and fades as a whole. Double-click it to edit what is inside.
- **Replace footage.** Select a clip and press the swap button next to a file in Media, or hold <kbd>Alt</kbd> while dropping a file on it. Length, effects and keyframes stay.
- **Slide.** With the slide tool (<kbd>U</kbd>), drag a clip and its neighbours give and take.
- **Linked sound.** Detached sound stays with its picture. If it slips, a red badge says by how many frames; click it to fix.
- **Copy keyframes.** Shift-click several diamonds, then copy and paste them onto other clips.
- **Long videos.** The strip under the timeline shows the whole video; drag in it to get around. On a touch screen, pinch to zoom.
- **Track order.** Right-click a track name to move, rename or delete it.
- **Multicam.** Select clips from different cameras and choose Camera, Make multicam. They are lined up by their sound; press <kbd>1</kbd> to <kbd>9</kbd> to cut between them.

### Colour
Shadows, midtones and highlights wheels, ready-made looks, ten adjustments with keyframes, and scopes that show the real picture.

![The Colour page with three colour wheels and scopes](docs/images/colour.jpg)

### Audio
A mixer with a fader and meter for every track, voice clean-up, music that ducks under speech, beat markers and voice-over recording.

![The Audio page with the mixer](docs/images/audio.jpg)

### Thumbnails
**Design with AI** makes one to four different options from the video itself. **Start from this frame yourself** opens the current frame with layers, text, cut-out and outline tools. Each thumbnail stays editable and saves as JPG (under 2 MB) or PNG.

![The Thumbnails page beside the preview](docs/images/thumbnails.jpg)

### Shorts from a long video
Open a project with a talk, podcast or interview and choose **File > Shorts from this video**, or just write *"make 5 shorts from this"*. An agent reads what is said and picks moments that stand on their own. Each becomes its own vertical project with clean cuts, no pauses, captions, a hook title and the person kept in frame. Watch them in the list, let an agent polish them if you like, and export them all at once. The long video is not changed, and the shorts take almost no extra space.

![The list of shorts made from one long video, each with its hook, length and reason](docs/images/shorts.jpg)

### Try other openings
**File > Try other openings** makes two to four copies of your video, each with different first seconds. Watch them side by side and keep the best one. It comes back into your project as a single step you can undo.

### Speech
- **Clean up speech** (Audio menu, Shift+U) finds ums, stutters, sentences said twice and long pauses, and shows each with the words around it. Listen, tick what should go, and cut it all in one step. Cuts sit on the real edges of the sound.
- **Who is speaking** (Audio menu) compares the voices in a recording on your own computer and marks who says what. Name the speakers, correct the transcript, give each person their own caption colour, and let a multicam clip cut to whoever is talking. It is a suggestion: similar voices can be mistaken for one, and it works better when you say how many people there are.

![Clean up speech: a filler word, a sentence said twice and long pauses, ticked and ready to cut](docs/images/cleanup.jpg)

### Other languages
- **Insert > Translate captions** lets your AI translate what is said. Show it below your captions or instead of them, correct any phrase by hand, and save subtitles (SRT) per language. Translations follow every later cut, and phrases whose words you correct are marked. Scripts beyond Latin and Devanagari load a font from Google Fonts the first time they are used.
- **Audio > Dub the voice** speaks a translation, or the original words, with a synthetic voice, phrase by phrase, with your original voice turned down or muted. It uses the voices installed on your computer (on Linux, install `espeak-ng`) or a speech service you have a key for. A language without an installed voice cannot be spoken; the window says how to add one. It cannot copy a real person's voice. Tell your viewers the voice is synthetic.

### It learns how you like things
When you change what the agents made in the same way in two videos, or three times, they remember it: caption size, music level, transitions, looks, pauses and more. See, change or remove every line under **Settings > What the agents have learned**, or add your own rules. Your request, templates and references always go first. It is all kept on your computer; only the short lines go to the AI you chose.

### Your work survives a crash
Edits are saved as you make them, with a second copy beside them. After a crash or power cut the project opens where you left it, undo included; only the last fraction of a second can be missing. Imports finish by themselves, and requests and exports that were cut off have a **Continue** button. If the disk is full or a file is in use, the editor tells you and keeps trying.

### Keep the person in frame
Wide footage in a vertical video loses two thirds of its width. Select the clips and choose **Clip > Keep the person in frame**: the editor finds the people and sets which part of the picture shows. It holds still while they do, follows calmly when they walk, and jumps with the shots. Agents do this by themselves. To frame by hand, use **Pan X** or **Pan Y** in the Inspector; both can have keyframes. It uses the same model as the next feature, and folders for Premiere or Resolve get the framing of the first frame only.

### Words behind the person
Any title, caption, graphic or picture can sit behind the people in a clip.

- Use **Insert > Title behind the person**, or select a clip and switch on **Behind the person** in the Inspector (Shift+B). You can also just ask: *"put FOCUS behind my head"*.
- The person is cut out in the background, once per stretch of footage: about 2 to 3 seconds of work per second of video on a laptop with 16 cores. The cut-out follows trims, moves, zooms, colour and transitions.
- A full-frame picture or graphic behind the person replaces the whole background. Fast hands and loose hair can show soft edges there.
- The first time, the editor asks to download the model, [Robust Video Matting](https://github.com/PeterL1n/RobustVideoMatting) (15 MB, GPL-3.0, kept outside the source code). Everything runs on your computer.
- A folder exported for Premiere or Resolve has these words in front of the person.

### B-roll
The **B-roll** tab searches stock video and photos and adds them at the playhead. Wikimedia Commons works without a key; free Pexels and Pixabay keys add far more. It can also draw a picture with AI (Codex sign-in, or an OpenAI or Google key). Agents use the same sources when you ask for B-roll. Generating video clips with AI is not included.

### Panels and small screens
<img src="docs/images/phone.jpg" alt="The phone layout: picture on top, tools below" width="240" align="right">

Every panel can collapse to a strip or open in its own window (Shift-click: a tab), for example the preview on a second monitor. Windows stay in step; close one and the panel returns. Below 700 pixels the layout becomes a phone layout. **Light mode** (automatic on weak devices) only plays finished video and never draws layers live.

<br clear="right">

### Everything else
| Area | |
|---|---|
| Cutting | Blade, split, ripple and roll trims, 1 ms slip, box select, groups, freeze frame, reverse, stabilise, smooth slow motion, cut at shot changes, markers, in/out range, history |
| Picture | Transform, crop, flip, masks, green screen, 16 blend modes, split-screen layouts, 13 transitions, 18 movement presets, keyframes, adjustment layers |
| Colour | Shadows, midtones and highlights wheels, 9 looks, 10 adjustments, waveform, parade, vectorscope, histogram |
| Sound | Mixer with meters, voice clean-up and 13 other processes, music ducking, beat markers, voice-over recording, real sound effects from Freesound and Wikimedia Commons, plus built-in basics |
| Text | Titles, callouts, shapes, captions that follow every cut, subtitle (SRT) import, editing by transcript |
| Motion graphics | Agents write them in [Remotion](https://remotion.dev); you see them draw as the code is written |
| Reuse | Save any clip, group or graphic to a library shared by all projects |
| Export | MP4 (H.264, H.265), ProRes, transparent ProRes, WebM, GIF, WAV, MP3, SRT, EDL, and project folders for Premiere Pro and DaVinci Resolve. By itself after every build if you like, with loudness evened out for social media |

Not included: node-based grading, motion tracking and LUT files.

## Shortcuts
Press <kbd>Ctrl</kbd>+<kbd>K</kbd> to search every command, and <kbd>?</kbd> to see all shortcuts. On a Mac use <kbd>Cmd</kbd> for <kbd>Ctrl</kbd>.

| Key | |
|---|---|
| <kbd>Space</kbd> · <kbd>J</kbd> <kbd>K</kbd> <kbd>L</kbd> | Play or pause · backwards, stop, forwards (again for faster) |
| <kbd>S</kbd> · <kbd>Q</kbd> <kbd>W</kbd> | Split at the playhead · trim the start or end to it |
| <kbd>Del</kbd> · <kbd>Shift</kbd>+<kbd>Del</kbd> | Delete and leave a gap · delete and close it |
| <kbd>←</kbd> <kbd>→</kbd> · <kbd>↑</kbd> <kbd>↓</kbd> | One frame · previous or next cut |
| <kbd>T</kbd> · <kbd>C</kbd> · <kbd>M</kbd> | Text · captions · marker |
| <kbd>Shift</kbd>+<kbd>B</kbd> | Put the selected words behind the person |
| <kbd>Ctrl</kbd>+<kbd>Z</kbd> · <kbd>Ctrl</kbd>+<kbd>E</kbd> | Undo · export |

## Where your files are
Each project is a folder in `projects/`, named after the project. **File > Open project folder** takes you there; **File > Storage** shows sizes and frees space.

| In the project folder | |
|---|---|
| `media/` | your original files, plus light copies used while editing |
| `graphics/` | the code of every motion graphic, one `.tsx` file each |
| `exports/` | finished videos |
| `cache/`, `parts/` | the smooth preview and finished pieces of exports; safe to delete |
| `project.json` | the edit itself |

Files chosen with **Import files** are linked when they are on the same drive as the editor: instant, and no extra space. Files dropped from Explorer, or on another drive, are copied. Saved items and downloaded sounds are in `library/`.

## Speed
- The timeline is rendered in the background into one smooth video (the green line on the ruler). After an edit only the pieces that changed are rendered again, usually within a few seconds. MP4 exports work the same way: exporting again after a small change takes seconds, not minutes.
- Drawing, video decoding and H.264/H.265 encoding use the NVIDIA card when there is one, also on laptops with a second, built-in graphics chip. If a driver causes trouble, set `EDITOR_GPU=default` (let Windows choose, encode on the processor) or `EDITOR_GL=swangle` (no graphics card at all).
- The processor still lays out each frame, runs speech recognition and makes ProRes, WebM and GIF files.
- Clips shown small use a much smaller copy. Exports use your originals wherever the difference could be seen.

## Settings
Environment variables, all optional:

| Name | Default | |
|---|---|---|
| `PORT` | `4310` | |
| `WHISPER_MODEL` | `small` | `medium` is more accurate, especially for Hindi, but slower |
| `EDITOR_PROJECTS` | `./projects` | projects, media and exports |
| `EDITOR_LIBRARY` | `library` next to the projects folder | saved items |
| `FREESOUND_API_KEY` | none | a free key from freesound.org gives far more sound searches |
| `EDITOR_GPU` | NVIDIA if present | `default` lets Windows choose the card |
| `EDITOR_GL` | `angle`, on Linux `swangle` | `swangle` renders without the graphics card |
| `PEXELS_API_KEY`, `PIXABAY_API_KEY` | none | same as entering them in Settings |
| `EDITOR_SETTINGS` | `settings.json` next to the projects folder | your choices and keys |
| `EDITOR_CUTOUT_MODEL` | `isnet-general-use` | another `rembg` model |
| `EDITOR_PYTHON` | `.venv`, else the system's Python | the Python for speech recognition and cut-outs |
| `EDITOR_OPEN` | none | `1` opens the browser when the editor is ready |
| `CLAUDE_BIN`, `CODEX_BIN`, `OPENCODE_BIN` | found on PATH | path to each program |

## If something goes wrong
Run `node setup.mjs --check` first. It shows what is missing. `npm run smoke` goes further: it starts the editor with a throwaway project, draws a frame and exports a short video, without using any AI.

| What you see | What to do |
|---|---|
| **Port 4310 is in use** | The editor is already open in another window. Or start it on another port: `PORT=4320 npm start` (PowerShell: `$env:PORT=4320; npm start`) |
| **ffmpeg is not installed or not on PATH**, right after installing it | Close the terminal and open a new one |
| **Claude Code is not ready**, or an agent stops at once | Run `claude`, `codex login` or `opencode auth login` in a terminal, then **File > Settings > Check this computer again** |
| **Speech recognition or cut-outs could not be installed** | Very new Python versions sometimes lack packages for a while. Install Python 3.12 or 3.13, delete the `.venv` folder and run the setup again |
| **Transcription is slow or inaccurate** | Set `WHISPER_MODEL` to `base` for speed or `medium` for accuracy |
| **Linux: exports fail with a missing `lib...so`** | Run `./setup.sh` again and say yes to the browser libraries |
| **Black preview or driver trouble** | Start with `EDITOR_GL=swangle`, which does not use the graphics card |
| **The preview stutters** | Wait for the line above the timeline to turn green, or switch on **Light mode** in Settings |
| **macOS says the file cannot be opened** | Right-click `Start Editor.command` and choose **Open**, or run `./start.sh` in Terminal |

Still stuck? Open an issue on GitHub with your system, what you did, and the text from the terminal window.

## How it works
```
shared/   the timeline format, every edit operation, looks, elements, crew roles
server/   projects, media, agents and their tools, rendering, exports
src/
  remotion/   what the video looks like (preview and export share it)
  app/        the editor interface
```
The server owns the project. The interface and the agents both change it through the same operations in `shared/ops.ts`, so anything an agent does can be undone and edited. Each agent is a separate process of the AI you chose, or an API conversation, that can only use the editor's own tools (`server/mcp.ts`), with no file or shell access.

```bash
npm run dev         # serve the source and reload on every change
npm test            # unit tests
npm run typecheck
npm run smoke       # start, import, draw a frame and export, without AI
npm run ui          # click through the whole interface in a real browser (--browser firefox or a path)
npm run installer   # build the installer for this system
npm run crash       # kill the editor at bad moments and check that nothing is lost
npm run bench       # score real edits by your AI; uses your plan, so it asks for --yes
```

The benchmark gives your AI a set of jobs in throwaway projects, runs the edit check on every result, saves a strip of frames to look at, and compares the numbers with the last time. Put your own footage in `bench/cases/<name>/` with a `brief.txt` that says what you want; the folder stays on your computer.

Every change on GitHub runs the setup, the tests and a real export on Windows, macOS and Linux.

## Privacy and safety
- Projects and media stay on your computer. The server only listens on `127.0.0.1` and refuses other websites.
- Frames, transcripts and measurements that agents look at are sent to the AI you chose.
- Stock searches go to Pexels, Pixabay and Wikimedia Commons; picture descriptions go to the service that draws them.
- Sound searches go to [Openverse](https://openverse.org) and Wikimedia Commons; only sounds cleared for commercial use are shown, and required credits are kept with each sound.
- Graphics written by agents run in the editor page with network and browser access hidden. That is a guard rail, not a full sandbox.

## Licence
[MIT](LICENSE), copyright 2026 Fardin Rahaman.

Parts that come from others keep their own licences:
- The templates, pictures and sounds in `skills/` come from [reels-edit](https://github.com/ryansimmpson/reels-edit) (MIT), see `skills/LICENSE` and `skills/NOTICE.md`.
- [Remotion](https://remotion.dev) draws the video. It is free for individuals and companies of up to three people; larger companies need a [licence](https://remotion.dev/license).
- The cut-out model is GPL-3.0. It is downloaded separately when you ask for it and is not part of this repository.
- The agents are named after internet memes for fun. The names belong to their owners, who have nothing to do with this project.

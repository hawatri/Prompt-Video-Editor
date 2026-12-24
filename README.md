# Claude Video Editor

A video editor that runs on your own computer. You describe an edit, a crew of Claude agents makes it on a real timeline while you watch, and you fine-tune everything by hand, down to the frame.

- **Reference, clips, prompt.** Optionally drop in a video whose style you like, add your footage, say what you want.
- **A crew, not a chatbot.** A lead editor cuts while a colourist, motion designer, sound designer and caption artist prepare, then they all work at once. Each has a named cursor on the timeline. Use one agent or up to eight.
- **Real edits, not a black box.** Every change is an ordinary clip, keyframe or setting you can change, and one click undoes a whole prompt.
- **Accurate.** Cuts snap to the measured waveform, not to transcript guesses, and content can be shifted by 1 ms.

## Getting started

### You need
| | Why |
|---|---|
| Windows, macOS or Linux with [Node.js](https://nodejs.org) 22 or newer | runs the editor (developed and tested on Windows 11) |
| [FFmpeg](https://ffmpeg.org) (`ffmpeg` and `ffprobe` on PATH) | reads and processes media |
| [Claude Code](https://claude.com/claude-code), signed in | runs the agents on your own Claude plan |
| Python with `openai-whisper` | transcripts and captions (optional) |

### Run it
```bash
npm install
npm start
```
Then open http://localhost:4310. On Windows you can double-click `Start Editor.bat` instead. The first export or frame check downloads a small headless browser for rendering.

## Making a video
1. **Reference (optional).** Drop a video into *Reference*. Agents measure its shot lengths, beat-matching, speech pace and colour, and look at its frames. They imitate the style; its footage is never used.
2. **Your clips.** Drop in video, music and images. Speech is transcribed automatically. You can send the prompt right away; agents wait until files are ready.
3. **Prompt.** For example: *"A punchy 15 second reel in the style of the reference, with a hook title and captions."*
4. **Fine-tune.** Trim, move and restyle anything, even while agents work.

The agent picker under the prompt box is on **Auto**: the first edit of a project gets a crew of five, and later requests get one editor who brings in specialists only when needed. You can also choose 1 to 8 agents yourself; more agents use more of your Claude plan. Specialists run on Sonnet when the lead runs on Opus.

## Features
Press <kbd>Ctrl</kbd>+<kbd>K</kbd> to search every command and <kbd>?</kbd> for shortcuts.

| Area | |
|---|---|
| Cutting | Blade, split, ripple and roll trims, 1 ms slip, box select, groups, freeze frame, reverse, stabilise, smooth slow motion, cut at shot changes, markers, in/out range, history |
| Picture | Transform, crop, flip, masks, green screen, 16 blend modes, split-screen layouts, 13 transitions, 18 movement presets, keyframes, adjustment layers |
| Colour | Shadows, midtones and highlights wheels, 9 looks, 10 adjustments, waveform, parade, vectorscope, histogram |
| Sound | Mixer with meters, voice clean-up and 13 other processes, music ducking, beat markers, voice-over recording, real sound effects from Freesound and Wikimedia Commons, plus built-in basics |
| Text | Titles, callouts, shapes, captions that follow every cut, subtitle (SRT) import, editing by transcript |
| Motion graphics | Agents write them in [Remotion](https://remotion.dev); you see them draw as the code is written |
| Reuse | Save any clip, group or graphic to a library shared by all projects |
| Export | MP4 (H.264, H.265), ProRes, transparent ProRes, WebM, GIF, WAV, MP3, SRT, EDL, and project folders for Premiere Pro and DaVinci Resolve |

Not included: node-based grading, motion tracking, multicam, LUT files and speed curves.

## Where your files are
Each project is a folder in `projects/`, named after the project. **File > Open project folder** takes you there; **File > Storage** shows sizes and frees space.

| In the project folder | |
|---|---|
| `media/` | your original files, plus light copies used while editing |
| `graphics/` | the code of every motion graphic, one `.tsx` file each |
| `exports/` | finished videos |
| `cache/` | the smooth preview; safe to delete |
| `project.json` | the edit itself |

Files chosen with **Import files** are linked when they are on the same drive as the editor: instant, and no extra space. Files dropped from Explorer, or on another drive, are copied. Saved items and downloaded sounds are in `library/`.

## Speed
- The timeline is rendered in the background into one smooth video (the green line on the ruler). After an edit only the changed 2-second pieces are rendered again.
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
| `EDITOR_GL` | `angle` | `swangle` renders without the graphics card |
| `CLAUDE_BIN` | found on PATH | path to the Claude Code program |

## How it works
```
shared/   the timeline format, every edit operation, looks, elements, crew roles
server/   projects, media, agents and their tools, rendering, exports
src/
  remotion/   what the video looks like (preview and export share it)
  app/        the editor interface
```
The server owns the project. The interface and the agents both change it through the same operations in `shared/ops.ts`, so anything an agent does can be undone and edited. Each agent is a `claude -p` process that can only use the editor's own tools (`server/mcp.ts`), with no file or shell access.

To teach the agents your taste, edit `server/prompt.ts` (editing guidance) and `shared/crew.ts` (who does what).

```bash
npm test            # unit tests
npm run typecheck
```

## Privacy and safety
- Projects and media stay on your computer. The server only listens on `127.0.0.1` and refuses other websites.
- Frames, transcripts and measurements that agents look at are sent to Claude.
- Sound searches go to [Openverse](https://openverse.org) and Wikimedia Commons; only sounds cleared for commercial use are shown, and required credits are kept with each sound.
- Graphics written by agents run in the editor page with network and browser access hidden. That is a guard rail, not a full sandbox.

## Licences
Remotion is free for individuals and companies of up to three people; larger companies need a [licence](https://remotion.dev/license).

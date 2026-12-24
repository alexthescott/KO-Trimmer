# Sample Trimmer

Trims silence from the start and end of every sample in a folder, so more of them fit on
hardware with limited storage: Teenage Engineering OP-1, OP-Z, and EP series, Pocket
Operators, and MPC. It can also shrink files by converting to mono, lowering the sample
rate or bitrate, and speeding samples up like tape.

Use it at [sampletrimmer.com](https://sampletrimmer.com). Your browser does all the
processing, so samples are never uploaded. You can install the app from Chrome, and it
works offline.

![Sample Trimmer with a file list and waveform editor](docs/screenshots/main.png)

## How to use

1. Drop audio files or a folder onto the app, or click the drop area to choose a folder.
   On iPhone and iPad, use **Choose files…** instead. The app adds every WAV, AIFF, MP3,
   FLAC, M4A, OGG, and Opus file, including those in subfolders.
2. Choose a preset, or adjust the settings yourself. Presets set the output format and
   leave the trim settings alone.
3. Select a file to check its trim. The green and red handles mark where the app cuts.
   Drag a handle to override the automatic trim for that file, or double-click it to go
   back. Press Space to hear the result.

   ![Waveform editor with trim handles and before/after preview](docs/screenshots/editor.png)

4. Click **Process files**. Chrome and Edge write the trimmed files to a
   `<folder>_trimmed/` subfolder, or to a location you pick with **Choose output folder…**.
   Other browsers download a ZIP. To replace the original WAV, AIFF, and MP3 files, turn on
   **Overwrite original** (Chrome and Edge only).

   ![Processing results](docs/screenshots/results.png)

MP3 files stay MP3, AIFF stays AIFF, and everything else is saved as WAV. WAV and AIFF
output is 16-bit unless you turn on **Preserve bit depth** or the file would clip, in which
case it's saved as 32-bit float. Files longer than 20 seconds after processing get a `_`
prefix for KO II sorting.

## Development

Vanilla TypeScript + Vite, no UI framework.

```bash
npm install
npm run dev        # local dev server
npm test           # unit tests (Vitest)
npm run check      # typecheck + lint + format check + unit tests (what CI runs)
npm run test:e2e   # Playwright end-to-end tests in Chromium, Firefox and WebKit
npm run build      # typecheck + production build to dist/
npm run preview    # serve dist/ locally
npm run icons      # regenerate PWA icons from assets/Knockout.svg
npm run screenshots # regenerate docs/screenshots/ from the production build
```

Unit tests cover the DSP (energy envelope, silence detection, leading+trailing trim,
resampling, WAV/AIFF codecs, naming rules, size estimates) and the orchestration and UI
logic against fakes. The Playwright suite runs the production build in all three browser
engines. It covers ZIP output for WAV, AIFF, and MP3, every ZIP fallback, the estimate and
preview workers, and (in Chromium) folder output and in-place overwrite.
Run `npm test` before changing anything under `src/audio/`.

### Deploy

Pushing to `main` triggers `.github/workflows/deploy-pwa.yml`, which tests, builds, and
deploys `dist/` to GitHub Pages. One-time setup: Settings → Pages → source = "GitHub
Actions". The site is served from the custom domain `sampletrimmer.com` (`public/CNAME`), so the
Vite `base` is `/`.

### Browser support

Overwriting files and writing to a folder require the File System Access API, which Chrome
and Edge support. Firefox and Safari use a folder or file picker and download a ZIP. The
app streams the ZIP to disk where the browser allows it, so memory doesn't limit batch size.
iPhone and iPad can only add individual files.

WAV and AIFF work in every browser. Other formats depend on the browser's codecs.

## License

MIT

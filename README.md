# 📷 Smart Image Sorter

**Sort the photos in any folder by *people*, *scenes/places* or *content* — fast, local and private.**
Built-in on-device AI (TensorFlow.js COCO-SSD, free, no API key) **or** plug in your own AI API (OpenAI, Gemini, Groq, OpenRouter, Anthropic, Ollama, any OpenAI-compatible endpoint) for accurate, fully custom categories.

**Phân loại ảnh trong thư mục theo *người* / *khung cảnh* / *nội dung* — nhanh gọn, chạy trên máy, riêng tư.** AI tích hợp miễn phí **hoặc** kết nối API AI riêng của bạn. Hướng dẫn tiếng Việt: [README.vi.md](README.vi.md)

![Node](https://img.shields.io/badge/Node.js-%E2%89%A518-F97316?logo=node.js&logoColor=white) ![Dependencies](https://img.shields.io/badge/dependencies-0-F97316) ![UI](https://img.shields.io/badge/UI-orange%20%2F%20white-F97316) ![Languages](https://img.shields.io/badge/EN%20%2F%20VI-bilingual-F97316) ![License](https://img.shields.io/badge/license-MIT-F97316)

---

## ✨ Why this tool?

Most of us have folders with thousands of mixed photos: family shots, landscapes, food, screenshots, documents… Finding "the photos with people" or "the trip photos" by hand takes hours.

**Smart Image Sorter** does the boring part:

1. **Scan** a folder (recursively if you want).
2. **Classify** every image — *People* vs *Scenes*, a detailed 9-category preset, or **your own categories**.
3. **Sort** the files into `<Category>/` sub-folders by **copy** (safe) or **move**, with optional `YYYY-MM` month sub-folders, a review step before anything touches your disk, **undo**, and a CSV report.

| Built-in AI (free)                        | Your AI API                                             |
| ----------------------------------------- | ------------------------------------------------------- |
| Runs **in your browser** (TensorFlow.js)  | Runs on **your provider** (OpenAI, Gemini, Groq, …)     |
| No account, no key, works offline*        | Needs an API key (or local Ollama)                      |
| Best for *People vs Scenes* / Detailed    | **Any custom categories**, understands context          |
| ~0.2–1 s per image on a laptop            | ~1–3 s per image, parallel requests                     |
| Nothing leaves your computer              | Images are sent to the provider you choose              |

\* The 18 MB detection model is downloaded once on first run, then cached in `public/models/`.

---

## 🚀 Quick start (60 seconds)

**Requirements:** [Node.js 18+](https://nodejs.org) (that's all — no `npm install`, no database, no build step).

```bash
git clone https://github.com/Aniworld123/smart-image-sorter.git
cd smart-image-sorter
node server.js            # or: npm start   •   Windows: double-click start.bat
```

The app opens at **http://localhost:3000**. Click **“Try the bundled sample folder”** to see it work on the 7 sample photos, then point it at your own folder.

> The first start downloads the built-in AI model (~18 MB). If you only want to use your own AI API, start with `SKIP_MODEL_DOWNLOAD=1 node server.js`.

---

## 🧭 Step-by-step guide

### Step 1 · Source folder
- Paste a folder path (`C:\Users\you\Pictures`, `~/Pictures`, `/home/you/photos`) or click the **folder icon** to browse.
- **Include subfolders** — scan recursively (skips hidden folders, `node_modules`, `_sorted`).
- Supported: `.jpg .jpeg .png .gif .webp .bmp .avif .svg .heic .heif .jfif` (HEIC can be classified via the API engine even if the browser can't preview it).
- Up to 5 000 images per scan.

### Step 2 · Classify
**Engine**

- **Built-in AI · free** — COCO-SSD object detection (80 classes incl. *person*) + colour/scene heuristics + screenshot heuristics, executed on your GPU/CPU in the browser. Status line shows model download / load / ready.
- **Your AI API** — pick a provider, paste your key, press **Test**. Each image (resized to ≤1024 px, JPEG) is sent to your vision model with the category list; the model answers with strict JSON.

**Categories**

| Preset | Categories |
| --- | --- |
| **People vs. Scenes** (default) | `People`, `Scenes` |
| **Detailed** | `People`, `Nature`, `Urban`, `Indoor`, `Food`, `Animals`, `Vehicles`, `Screenshots`, `Other` |
| **Custom** | type any list, e.g. `Family, Travel, Food, Documents, Other` |

- Remove categories with the **×** on a chip, add with the input below (works for presets too).
- Category names become **folder names**, in whichever language you type them (diacritics are fine).
- **Extra instructions** (API mode) — e.g. *“Photos of my kids → Family”*, *“Close-ups of dishes → Food”*, *“Night street photos → Urban”*.
- **Skip images that already have a category** — re-runs only touch new images.
- **Stop** cancels at any time; results already obtained are kept.

### Step 3 · Review & sort
- The grid shows a coloured badge per image (category + confidence %). **Low confidence (<50 %)** gets a dashed badge — worth a look.
- Click an image to open the **viewer**: assign a category with the dropdown or keys **1–9** (**0** clears), navigate with **← →**, re-classify a single image with AI.
- Filter chips (`All`, each category, `Unclassified`) narrow the view; order by name / date / category.
- Tick images → bulk-assign a category.
- **Output folder** (defaults to `<source>/_sorted`), **Copy (safe)** or **Move files**, optional **month sub-folders**, optional *include unclassified*.
- **Sort now** → confirmation with the exact folder tree → done. You get a summary, **Open output folder**, **Undo this sort**, and **Export CSV** (`name, folder, category, confidence, source, date, path`).

Example output:

```
Pictures/_sorted/
├─ People/2024-07/IMG_1234.jpg
├─ Nature/2024-07/IMG_1235.jpg
├─ Food/2024-08/IMG_1301.jpg
└─ Screenshots/2024-08/Screenshot_20240812.png
```

Name clashes never overwrite: a second `IMG_1234.jpg` becomes `IMG_1234 (1).jpg`. Every run writes a log to `<output>/.sort-logs/`; **Undo** reverses the latest run (moves files back, or deletes the copies).

---

## 🔌 Connecting your own AI API

Any provider that exposes an **OpenAI-compatible `chat/completions`** endpoint works, plus **Anthropic** natively. Presets included:

| Provider | Base URL (preset) | Example vision model | Get a key |
| --- | --- | --- | --- |
| **OpenAI** | `https://api.openai.com/v1` | `gpt-4o-mini` | platform.openai.com/api-keys |
| **Google Gemini** | `https://generativelanguage.googleapis.com/v1beta/openai` | `gemini-2.5-flash` | aistudio.google.com/apikey |
| **Groq** (very fast) | `https://api.groq.com/openai/v1` | `meta-llama/llama-4-scout-17b-16e-instruct` | console.groq.com/keys |
| **OpenRouter** (300+ models) | `https://openrouter.ai/api/v1` | `google/gemini-2.5-flash` | openrouter.ai/keys |
| **Anthropic** | `https://api.anthropic.com/v1` | `claude-3-5-haiku-latest` | console.anthropic.com |
| **Ollama** (local, no key) | `http://localhost:11434/v1` | `qwen2.5vl`, `llava`, `llama3.2-vision` | — |
| **Custom** | any OpenAI-compatible URL | e.g. `gpt-4o-mini` on Azure/Together/DeepInfra/LM Studio/LocalAI… | — |

Model names change over time — the model field is free text, so just type whatever your provider currently offers (any **vision** model).

**Tips**
- **Speed:** set *Parallel requests* to 3–5 (default 3). Groq and Gemini Flash are the quickest/cheapest for bulk sorting.
- **Cost:** each image is resized to ≤1024 px JPEG (~100–200 KB → roughly 250–1 000 tokens per image depending on the provider). Sorting 1 000 photos with `gpt-4o-mini` or `gemini-flash` typically costs well under a few dollars; with Ollama it's free.
- **Privacy:** the key is used only by the local server to call **your** provider. It is stored on disk nowhere; it is kept in the browser's `localStorage` **only if** you tick “Remember key”.
- **Local & offline:** `ollama pull qwen2.5vl` → choose *Ollama (local)* → no key, no cloud.

---

## ⌨️ Keyboard & review workflow

| Key | Action (viewer open) |
| --- | --- |
| `←` / `→` | previous / next image |
| `1`–`9` | assign the n-th category |
| `0` | clear the assignment |
| `Esc` | close |

Suggested workflow for big folders: run the built-in engine first (free), then switch to *Unclassified* or low-confidence items and use the API engine only where it matters.

---

## 🔒 Privacy & security

- Everything runs on **your machine**: a tiny Node.js server (no dependencies) + a browser UI. No telemetry, no accounts.
- The server only reads/writes folders **you scanned or chose as output**, and binds to `127.0.0.1` by default.
- **Move** mode is reversible through the sort log; **Copy** mode never touches the source.
- If you share the tool on your LAN (`HOST=0.0.0.0`), remember anyone on that network can use the UI.

---

## ⚙️ Configuration

| Variable / flag | Default | Meaning |
| --- | --- | --- |
| `PORT` | `3000` | HTTP port |
| `HOST` | `127.0.0.1` | Bind address (`0.0.0.0` to share on the LAN) |
| `NO_OPEN=1` / `--no-open` | – | Don't auto-open the browser |
| `SKIP_MODEL_DOWNLOAD=1` / `--no-models` | – | Don't download the built-in model (API mode only) |

---

## 📁 Project structure

```
smart-image-sorter/
├─ server.js            # zero-dependency Node.js server: scan, serve images, AI proxy, sort/undo
├─ public/
│  ├─ index.html        # UI (orange & white, EN/VI)
│  ├─ style.css
│  ├─ i18n.js           # EN / VI translations
│  ├─ app.js            # classification engines, review grid, viewer, sorting flow
│  ├─ vendor/           # TensorFlow.js + COCO-SSD (bundled, no CDN needed)
│  └─ models/           # detection model weights (auto-downloaded on first run, git-ignored)
├─ samples/             # 7 AI-generated sample photos for a quick demo
├─ start.bat / start.sh # one-click launchers
└─ README.md · README.vi.md · LICENSE
```

---

## ❓ Troubleshooting

**“Folder not found”** — use an absolute path. On Windows paste e.g. `C:\Users\name\Pictures`; on macOS/Linux `~/Pictures` works. Network drives must be mounted first.

**Built-in AI status stays on “downloading…” / shows an error** — the model comes from `storage.googleapis.com`; check your connection/firewall, delete `public/models/coco-ssd` and restart. Or use your AI API.

**Test connection fails (401/403)** — wrong key or no credit. **404** — wrong Base URL or model name (must be a *vision* model). **“Could not reach the provider”** — wrong URL, VPN/proxy, or Ollama not running (`ollama serve`).

**Some thumbnails show “Unsupported preview”** — the browser can't decode that file (common for HEIC/HEIF on Windows/Linux). The API engine can still classify it; the built-in engine needs a decodable image.

**Classification feels slow** — the built-in engine uses WebGL; close other GPU-heavy tabs, or lower the image count per run. For the API engine raise *Parallel requests*.

**I moved files by mistake** — Step 3 → **Undo this sort** (latest run only). Logs live in `<output>/.sort-logs/`.

---

## 🗺️ Roadmap

- [ ] Duplicate & near-duplicate detection
- [ ] EXIF-based filters (camera, GPS, date range)
- [ ] Batch re-run for low-confidence items
- [ ] PWA / installable app

Contributions are welcome — open an issue or a pull request.

## License

MIT © 2026 Aniworld123 — see [LICENSE](LICENSE). Bundled libraries: TensorFlow.js and COCO-SSD (Apache-2.0). Sample photos are AI-generated for demonstration.

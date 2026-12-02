#!/usr/bin/env node
'use strict';
/**
 * Smart Image Sorter — local, zero-dependency web app
 * ----------------------------------------------------
 * Scans a folder of images, classifies them (built-in on-device AI in the
 * browser, or your own AI API), and sorts them into category folders
 * (copy or move). Everything runs on your machine.
 *
 * Requirements : Node.js >= 18 (uses the global fetch)
 * Run          : node server.js            →  http://localhost:3000
 * Env          : PORT=3000 HOST=127.0.0.1 NO_OPEN=1 SKIP_MODEL_DOWNLOAD=1
 */
const http = require('http');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');

const pkg = require('./package.json');
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '127.0.0.1';
const NO_OPEN = process.env.NO_OPEN === '1' || process.argv.includes('--no-open');
const SKIP_MODELS = process.env.SKIP_MODEL_DOWNLOAD === '1' || process.argv.includes('--no-models');

const PUBLIC_DIR = path.join(__dirname, 'public');
const MODELS_DIR = path.join(PUBLIC_DIR, 'models');
const SAMPLES_DIR = path.join(__dirname, 'samples');

const IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.jfif', '.png', '.gif', '.webp', '.bmp', '.avif', '.svg', '.heic', '.heif']);
const SKIP_DIRS = new Set(['node_modules', '_sorted', '.git', '__pycache__', 'dist', 'build', '.sort-logs']);
const MAX_IMAGES = 5000;
const MAX_BODY = 16 * 1024 * 1024;
const MAX_IMAGE_BYTES = 40 * 1024 * 1024;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.jfif': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
  '.avif': 'image/avif',
  '.heic': 'image/heic',
  '.heif': 'image/heif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json',
};

/** AI providers supported through the "Your AI API" engine. */
const PROVIDERS = {
  openai:     { label: 'OpenAI',            base: 'https://api.openai.com/v1',                               model: 'gpt-4o-mini',                              docs: 'https://platform.openai.com/api-keys' },
  gemini:     { label: 'Google Gemini',     base: 'https://generativelanguage.googleapis.com/v1beta/openai',  model: 'gemini-2.5-flash',                         docs: 'https://aistudio.google.com/apikey' },
  groq:       { label: 'Groq (very fast)',  base: 'https://api.groq.com/openai/v1',                          model: 'meta-llama/llama-4-scout-17b-16e-instruct', docs: 'https://console.groq.com/keys' },
  openrouter: { label: 'OpenRouter',        base: 'https://openrouter.ai/api/v1',                            model: 'google/gemini-2.5-flash',                  docs: 'https://openrouter.ai/keys' },
  anthropic:  { label: 'Anthropic Claude',  base: 'https://api.anthropic.com/v1',                            model: 'claude-3-5-haiku-latest',                  docs: 'https://console.anthropic.com/settings/keys', kind: 'anthropic' },
  ollama:     { label: 'Ollama (local)',    base: 'http://localhost:11434/v1',                               model: 'qwen2.5vl',                                docs: 'https://ollama.com', noKey: true },
  custom:     { label: 'Custom (OpenAI-compatible)', base: '', model: '', docs: '' },
};

/** Folders the server may read from / write to (registered by /api/scan). */
const allowedRoots = new Set();
function isAllowed(p) {
  for (const root of allowedRoots) {
    if (p === root || p.startsWith(root + path.sep)) return true;
  }
  return false;
}

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */
function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body), 'Cache-Control': 'no-store' });
  res.end(body);
}
function sendText(res, status, text) {
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end(text);
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) { reject(new Error('Request body too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
      catch { reject(new Error('Invalid JSON body')); }
    });
    req.on('error', reject);
  });
}
/** Expands a leading "~", strips quotes / trailing slashes. */
function expandHome(p) {
  let s = String(p || '').trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) s = s.slice(1, -1);
  if (s === '~' || s.startsWith('~/') || s.startsWith('~\\')) s = path.join(os.homedir(), s.slice(2));
  return s.replace(/[\\/]+$/, '') || s;
}
function resolveInput(p) { return path.resolve(expandHome(p)); }

function sanitizeName(name) {
  let s = String(name || '').trim()
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
    .replace(/\s+/g, ' ')
    .replace(/^\.+/, '_')
    .slice(0, 80)
    .trim();
  return s || 'Uncategorized';
}
function uniqueDest(dir, name) {
  let dest = path.join(dir, name);
  if (!fs.existsSync(dest)) return dest;
  const ext = path.extname(name);
  const base = name.slice(0, name.length - ext.length);
  for (let i = 1; i < 1000; i++) {
    dest = path.join(dir, `${base} (${i})${ext}`);
    if (!fs.existsSync(dest)) return dest;
  }
  return path.join(dir, `${base} (${Date.now()})${ext}`);
}
function formatBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

/* ------------------------------------------------------------------ */
/* Minimal EXIF date reader (JPEG only; falls back to file mtime)      */
/* ------------------------------------------------------------------ */
function parseTiff(buf, start) {
  const little = buf.toString('ascii', start, start + 2) === 'II';
  const u16 = (o) => (o + 2 <= buf.length ? (little ? buf.readUInt16LE(o) : buf.readUInt16BE(o)) : 0);
  const u32 = (o) => (o + 4 <= buf.length ? (little ? buf.readUInt32LE(o) : buf.readUInt32BE(o)) : 0);
  const ifd0 = start + u32(start + 4);
  const n = u16(ifd0);
  const wanted = new Set([0x9003, 0x9004]); // DateTimeOriginal, DateTimeDigitized
  for (let i = 0; i < n && i < 500; i++) {
    const entry = ifd0 + 2 + i * 12;
    const tag = u16(entry);
    if (tag === 0x8769) { // Exif IFD pointer
      const exifIfd = start + u32(entry + 8);
      const m = u16(exifIfd);
      for (let j = 0; j < m && j < 500; j++) {
        const e = exifIfd + 2 + j * 12;
        if (wanted.has(u16(e))) {
          const cnt = u32(e + 4);
          const valOff = start + u32(e + 8);
          if (valOff + cnt <= buf.length) return buf.toString('ascii', valOff, valOff + cnt - 1);
        }
      }
    } else if (tag === 0x0132) { // DateTime (IFD0)
      const cnt = u32(entry + 4);
      const valOff = start + u32(entry + 8);
      if (valOff + cnt <= buf.length) return buf.toString('ascii', valOff, valOff + cnt - 1);
    }
  }
  return null;
}
async function readExifDate(file) {
  let fh;
  try {
    fh = await fsp.open(file, 'r');
    const buf = Buffer.alloc(256 * 1024);
    const { bytesRead } = await fh.read(buf, 0, buf.length, 0);
    if (bytesRead < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;
    let offset = 2;
    while (offset + 4 < bytesRead) {
      if (buf[offset] !== 0xff) return null;
      const marker = buf[offset + 1];
      if (marker === 0xda || marker === 0xd9) return null; // start of scan / EOI
      const size = buf.readUInt16BE(offset + 2);
      if (size < 2) return null;
      if (marker === 0xe1) {
        const s = offset + 4;
        if (s + 6 < bytesRead && buf.toString('ascii', s, s + 4) === 'Exif') {
          const raw = parseTiff(buf, s + 6);
          if (raw) {
            const m = raw.match(/^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/);
            if (m && m[1] !== '0000') return new Date(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}`).toISOString();
          }
        }
      }
      offset += 2 + size;
    }
    return null;
  } catch { return null; }
  finally { if (fh) await fh.close().catch(() => {}); }
}

/* ------------------------------------------------------------------ */
/* Folder scanning                                                     */
/* ------------------------------------------------------------------ */
async function walk(dir, root, recursive, out, skipped, depth = 0) {
  if (depth > 32 || out.length >= MAX_IMAGES) return;
  let entries;
  try { entries = await fsp.readdir(dir, { withFileTypes: true }); }
  catch (e) { skipped.push({ path: dir, error: e.message }); return; }
  for (const ent of entries) {
    if (out.length >= MAX_IMAGES) return;
    if (ent.name.startsWith('.')) continue;
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      if (!recursive || SKIP_DIRS.has(ent.name)) continue;
      await walk(full, root, recursive, out, skipped, depth + 1);
    } else if (ent.isFile()) {
      const ext = path.extname(ent.name).toLowerCase();
      if (!IMAGE_EXTS.has(ext)) continue;
      let st;
      try { st = await fsp.stat(full); } catch { continue; }
      const date = (await readExifDate(full)) || st.mtime.toISOString();
      out.push({
        path: full,
        rel: path.relative(root, full),
        name: ent.name,
        ext,
        size: st.size,
        mtime: st.mtimeMs,
        date,
      });
    }
  }
}

async function handleScan(body) {
  const folder = resolveInput(body.folder);
  let st;
  try { st = await fsp.stat(folder); } catch { return { status: 400, json: { error: 'Folder not found', path: folder } }; }
  if (!st.isDirectory()) return { status: 400, json: { error: 'Not a folder', path: folder } };

  allowedRoots.add(folder);
  const recursive = body.recursive !== false;
  const t0 = Date.now();
  const images = [];
  const skipped = [];
  await walk(folder, folder, recursive, images, skipped);
  images.sort((a, b) => a.rel.localeCompare(b.rel, undefined, { numeric: true, sensitivity: 'base' }));
  return {
    status: 200,
    json: {
      root: folder,
      count: images.length,
      truncated: images.length >= MAX_IMAGES,
      limit: MAX_IMAGES,
      recursive,
      skipped: skipped.length,
      ms: Date.now() - t0,
      totalBytes: images.reduce((s, i) => s + i.size, 0),
      images,
    },
  };
}

async function handleFolders(query) {
  const raw = query.get('path');
  const dir = raw ? resolveInput(raw) : os.homedir();
  let entries = [];
  try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch { /* ignore */ }
  const dirs = entries
    .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
    .map((e) => ({ name: e.name, path: path.join(dir, e.name) }))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
  const parent = path.dirname(dir);
  return { path: dir, parent: parent !== dir ? parent : null, exists: entries.length > 0 || fs.existsSync(dir), dirs, home: os.homedir() };
}

/* ------------------------------------------------------------------ */
/* Image streaming                                                     */
/* ------------------------------------------------------------------ */
async function handleImage(query, res) {
  const p = resolveInput(query.get('path'));
  if (!isAllowed(p)) return sendText(res, 403, 'Forbidden');
  let st;
  try { st = await fsp.stat(p); } catch { return sendText(res, 404, 'Not found'); }
  if (!st.isFile()) return sendText(res, 400, 'Not a file');
  const ext = path.extname(p).toLowerCase();
  const type = MIME[ext] || 'application/octet-stream';

  if (query.get('b64') === '1') {
    if (st.size > MAX_IMAGE_BYTES) return sendJson(res, 413, { error: 'File too large to encode' });
    const buf = await fsp.readFile(p);
    return sendJson(res, 200, { dataUrl: `data:${type};base64,${buf.toString('base64')}` });
  }
  res.writeHead(200, {
    'Content-Type': type,
    'Content-Length': st.size,
    'Cache-Control': 'private, max-age=3600',
    'Last-Modified': st.mtime.toUTCString(),
  });
  fs.createReadStream(p).pipe(res);
}

/* ------------------------------------------------------------------ */
/* AI proxy (OpenAI-compatible + Anthropic)                            */
/* ------------------------------------------------------------------ */
const SYSTEM_PROMPT = 'You are an image classification engine. You answer with strict JSON only - no markdown, no code fences, no extra text.';

function buildPrompt(categories, extra, lang) {
  const lines = (categories || []).map((c) => `- ${c.name}: ${c.desc || ''}`.trim());
  const reasonLang = lang === 'vi' ? 'Vietnamese' : 'English';
  return [
    'Classify the attached image into exactly ONE of these categories:',
    lines.join('\n'),
    'Rules:',
    '- Look carefully for people: if one or more persons are clearly visible, prefer the People category unless another category is clearly a better fit.',
    '- If nothing fits, choose the LAST category in the list as the fallback.',
    '- "confidence" is a number from 0 to 1 (how sure you are).',
    `- "reason" is a short explanation (max 8 words) written in ${reasonLang}.`,
    extra ? `Extra instructions from the user: ${extra}` : '',
    '',
    'Respond with JSON only: {"category": "<category name exactly as listed>", "confidence": 0.0, "reason": "..."}',
  ].filter((l, i, arr) => !(l === '' && i < arr.length - 1)).join('\n');
}

function parseAiJson(text) {
  if (!text) return null;
  let s = String(text).trim();
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) s = fence[1];
  const a = s.indexOf('{');
  const b = s.lastIndexOf('}');
  if (a >= 0 && b > a) {
    try {
      const o = JSON.parse(s.slice(a, b + 1));
      const category = String(o.category ?? o.label ?? o.class ?? o.name ?? '').trim();
      let conf = Number(o.confidence ?? o.score ?? o.prob ?? 0.5);
      if (!Number.isFinite(conf)) conf = 0.5;
      if (conf > 1) conf = conf / 100;
      return { category, confidence: Math.min(1, Math.max(0, conf)), reason: String(o.reason ?? o.description ?? o.explanation ?? '').trim() };
    } catch { /* fall through */ }
  }
  return null;
}

async function fetchWithRetry(url, opts, retries = 1, timeoutMs = 90000) {
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const r = await fetch(url, { ...opts, signal: ctrl.signal });
      if (r.ok) return r;
      const bodyText = (await r.text()).slice(0, 400);
      if ((r.status === 429 || r.status >= 500) && attempt < retries) { lastErr = new Error(`HTTP ${r.status}: ${bodyText}`); await sleep(1500 * (attempt + 1)); continue; }
      throw new Error(`HTTP ${r.status}: ${bodyText}`);
    } catch (e) {
      lastErr = e;
      if (e.name === 'AbortError') throw new Error('Request timed out');
      if (attempt < retries && /ECONN|ETIMEDOUT|socket|network/i.test(e.message)) { await sleep(1500 * (attempt + 1)); continue; }
      throw e;
    } finally { clearTimeout(timer); }
  }
  throw lastErr || new Error('Request failed');
}

function splitDataUrl(dataUrl) {
  const m = /^data:([^;,]+)(;base64)?,(.*)$/s.exec(dataUrl || '');
  if (!m) return null;
  const data = m[2] ? m[3] : Buffer.from(decodeURIComponent(m[3])).toString('base64');
  return { mime: m[1], data };
}

async function aiChat({ provider, baseUrl, apiKey, model, image, categories, extra, lang, dryTest }) {
  const def = PROVIDERS[provider] || PROVIDERS.custom;
  const base = String(baseUrl || def.base || '').trim().replace(/\/+$/, '');
  const userModel = String(model || def.model || '').trim();
  if (!base) throw new Error('Base URL is required');
  if (!userModel) throw new Error('Model name is required');
  if (!def.noKey && !apiKey) throw new Error('API key is required');
  const userText = dryTest ? 'Reply with exactly: OK' : buildPrompt(categories, extra, lang);

  if (def.kind === 'anthropic') {
    const content = [];
    if (image && !dryTest) {
      const img = splitDataUrl(image);
      if (img) content.push({ type: 'image', source: { type: 'base64', media_type: img.mime, data: img.data } });
    }
    content.push({ type: 'text', text: userText });
    const payload = { model: userModel, max_tokens: dryTest ? 10 : 200, temperature: 0, system: SYSTEM_PROMPT, messages: [{ role: 'user', content }] };
    const r = await fetchWithRetry(`${base}/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': apiKey || '', 'anthropic-version': '2023-06-01' },
      body: JSON.stringify(payload),
    });
    const data = await r.json();
    const text = (data.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('\n');
    return { text, usage: data.usage, model: data.model };
  }

  // OpenAI-compatible chat completions (OpenAI, Gemini, Groq, OpenRouter, Ollama, ...)
  const userContent = image && !dryTest
    ? [{ type: 'text', text: userText }, { type: 'image_url', image_url: { url: image } }]
    : userText;
  const payload = {
    model: userModel,
    temperature: 0,
    max_tokens: dryTest ? 10 : 200,
    messages: [{ role: 'system', content: SYSTEM_PROMPT }, { role: 'user', content: userContent }],
  };
  const headers = { 'content-type': 'application/json', authorization: `Bearer ${apiKey || 'ollama'}` };
  if (provider === 'openrouter') { headers['HTTP-Referer'] = 'https://github.com/Aniworld123/smart-image-sorter'; headers['X-Title'] = 'Smart Image Sorter'; }
  const r = await fetchWithRetry(`${base}/chat/completions`, { method: 'POST', headers, body: JSON.stringify(payload) });
  const data = await r.json();
  const msg = data.choices?.[0]?.message?.content;
  const text = Array.isArray(msg) ? msg.map((p) => (typeof p === 'string' ? p : p.text || '')).join('\n') : String(msg ?? '');
  return { text, usage: data.usage, model: data.model };
}

async function handleAi(body, dryTest) {
  try {
    const out = await aiChat({ ...body, dryTest });
    if (dryTest) return { status: 200, json: { ok: true, reply: out.text.slice(0, 80), model: out.model } };
    const parsed = parseAiJson(out.text);
    if (!parsed || !parsed.category) return { status: 502, json: { error: 'Model did not return valid JSON', raw: out.text.slice(0, 300) } };
    return { status: 200, json: { ...parsed, model: out.model, usage: out.usage } };
  } catch (e) {
    const msg = /fetch failed|ECONNREFUSED|ENOTFOUND/i.test(e?.message || '') ? `Could not reach the provider at ${body.baseUrl || '(no base URL)'} — check the Base URL and your connection.` : (e.message || String(e));
    return { status: 502, json: { error: msg } };
  }
}

/* ------------------------------------------------------------------ */
/* Sorting (copy / move) + undo                                        */
/* ------------------------------------------------------------------ */
async function handleSort(body, res) {
  const items = Array.isArray(body.items) ? body.items : [];
  if (!items.length) return sendJson(res, 400, { error: 'Nothing to sort' });
  const output = resolveInput(body.output);
  if (!path.isAbsolute(output)) return sendJson(res, 400, { error: 'Output folder must be an absolute path' });
  const mode = body.mode === 'move' ? 'move' : 'copy';
  const groupByDate = !!body.groupByDate;
  const dryRun = !!body.dryRun;

  for (const it of items) {
    if (!it.path || !isAllowed(it.path)) return sendJson(res, 403, { error: `Path not allowed: ${it.path}` });
  }
  if (!dryRun) await fsp.mkdir(output, { recursive: true });
  allowedRoots.add(output);

  const done = [];
  const errors = [];
  const plan = [];
  const t0 = Date.now();
  for (const it of items) {
    const catDir = sanitizeName(it.category);
    let sub = '';
    if (groupByDate && it.date) {
      const d = new Date(it.date);
      if (!Number.isNaN(d.getTime())) sub = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    }
    const destDir = sub ? path.join(output, catDir, sub) : path.join(output, catDir);
    const dest = uniqueDest(destDir, path.basename(it.path));
    plan.push({ from: it.path, to: dest, category: catDir });
    if (dryRun) continue;
    try {
      await fsp.mkdir(destDir, { recursive: true });
      if (mode === 'move') {
        try { await fsp.rename(it.path, dest); }
        catch (e) {
          if (e.code === 'EXDEV') { await fsp.copyFile(it.path, dest); await fsp.unlink(it.path); }
          else throw e;
        }
      } else {
        await fsp.copyFile(it.path, dest, fs.constants.COPYFILE_FICLONE);
      }
      done.push({ from: it.path, to: dest });
    } catch (e) {
      errors.push({ from: it.path, to: dest, error: e.message });
    }
  }

  let logPath = null;
  if (!dryRun && done.length) {
    const logDir = path.join(output, '.sort-logs');
    await fsp.mkdir(logDir, { recursive: true });
    const ts = new Date();
    const stamp = `${ts.getFullYear()}${String(ts.getMonth() + 1).padStart(2, '0')}${String(ts.getDate()).padStart(2, '0')}-${String(ts.getHours()).padStart(2, '0')}${String(ts.getMinutes()).padStart(2, '0')}${String(ts.getSeconds()).padStart(2, '0')}`;
    logPath = path.join(logDir, `sort-${stamp}.json`);
    await fsp.writeFile(logPath, JSON.stringify({ time: ts.toISOString(), mode, output, count: done.length, items: done }, null, 2));
  }

  return sendJson(res, 200, {
    mode, output, dryRun, groupByDate,
    count: dryRun ? plan.length : done.length,
    errors,
    ms: Date.now() - t0,
    logPath,
    plan: dryRun ? plan : undefined,
    done: dryRun ? undefined : done,
  });
}

async function handleUndo(body) {
  const output = resolveInput(body.output);
  const logDir = path.join(output, '.sort-logs');
  if (!fs.existsSync(logDir)) return { status: 400, json: { error: 'No sort log found in the output folder' } };
  const logs = (await fsp.readdir(logDir)).filter((f) => f.endsWith('.json') && !f.endsWith('.undone.json')).sort();
  if (!logs.length) return { status: 400, json: { error: 'No sort log to undo' } };
  const latest = logs[logs.length - 1];
  const log = JSON.parse(await fsp.readFile(path.join(logDir, latest), 'utf8'));
  let restored = 0;
  let removed = 0;
  const errors = [];
  for (const e of [...log.items].reverse()) {
    try {
      if (log.mode === 'move') {
        if (fs.existsSync(e.to) && !fs.existsSync(e.from)) {
          await fsp.mkdir(path.dirname(e.from), { recursive: true });
          await fsp.rename(e.to, e.from);
          restored++;
        }
      } else if (fs.existsSync(e.to)) {
        await fsp.unlink(e.to);
        removed++;
      }
    } catch (err) { errors.push({ to: e.to, error: err.message }); }
  }
  const dirs = new Set(log.items.map((e) => path.dirname(e.to)));
  for (const d of dirs) { try { await fsp.rmdir(d); } catch { /* not empty */ } }
  try { await fsp.rmdir(path.join(output, '.sort-logs')); } catch { /* keep */ }
  await fsp.rename(path.join(logDir, latest), path.join(logDir, latest.replace(/\.json$/, '.undone.json')));
  return { status: 200, json: { mode: log.mode, restored, removed, errors: errors.length, log: latest } };
}

function openInFileManager(target) {
  const p = process.platform;
  let cmd;
  let args;
  if (p === 'win32') { cmd = 'explorer'; args = [target]; }
  else if (p === 'darwin') { cmd = 'open'; args = [target]; }
  else { cmd = 'xdg-open'; args = [target]; }
  const child = spawn(cmd, args, { stdio: 'ignore', detached: true });
  child.on('error', () => {});
  child.unref();
}
function openBrowser(url) {
  if (NO_OPEN) return;
  const p = process.platform;
  const cmd = p === 'win32' ? 'cmd' : p === 'darwin' ? 'open' : 'xdg-open';
  const args = p === 'win32' ? ['/c', 'start', '', url] : [url];
  try { const child = spawn(cmd, args, { stdio: 'ignore', detached: true }); child.on('error', () => {}); child.unref(); }
  catch { /* ignore */ }
}

/* ------------------------------------------------------------------ */
/* Built-in model download (COCO-SSD, TensorFlow.js) — first run only  */
/* ------------------------------------------------------------------ */
const MODELS = {
  'coco-ssd': {
    dir: path.join(MODELS_DIR, 'coco-ssd'),
    url: 'https://storage.googleapis.com/tfjs-models/savedmodel/ssdlite_mobilenet_v2/model.json',
    status: SKIP_MODELS ? 'skipped' : 'idle',
    received: 0,
    total: 0,
    error: null,
  },
};
function modelStatus() {
  return Object.fromEntries(Object.entries(MODELS).map(([k, m]) => [k, { status: m.status, received: m.received, total: m.total, error: m.error }]));
}
const shardsOf = (manifest) => (manifest.weightsManifest || []).flatMap((g) => g.paths || []);

async function fetchBytes(url, onBytes) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`HTTP ${r.status} while downloading ${url}`);
  const chunks = [];
  for await (const chunk of r.body) { chunks.push(Buffer.from(chunk)); onBytes(chunk.length); }
  return Buffer.concat(chunks);
}
async function contentLength(url) {
  try {
    const r = await fetch(url, { method: 'HEAD' });
    return Number(r.headers.get('content-length') || 0);
  } catch { return 0; }
}

async function ensureModels() {
  for (const m of Object.values(MODELS)) {
    if (m.status === 'skipped') continue;
    try {
      const jsonFile = path.join(m.dir, 'model.json');
      let manifest = null;
      if (fs.existsSync(jsonFile)) {
        try { manifest = JSON.parse(await fsp.readFile(jsonFile, 'utf8')); } catch { manifest = null; }
      }
      const shards = manifest ? shardsOf(manifest) : [];
      if (manifest && shards.length && shards.every((s) => fs.existsSync(path.join(m.dir, s)))) {
        m.status = 'ready'; m.received = m.total = 1;
        continue;
      }
      m.status = 'downloading'; m.received = 0; m.total = 0; m.error = null;
      console.log('[models] downloading built-in detection model (first run only)…');
      if (!manifest) {
        m.total = await contentLength(m.url);
        const buf = await fetchBytes(m.url, (n) => { m.received += n; });
        manifest = JSON.parse(buf.toString('utf8'));
        await fsp.mkdir(m.dir, { recursive: true });
        await fsp.writeFile(jsonFile, buf);
      }
      const base = m.url.replace(/model\.json.*$/, '');
      const list = shardsOf(manifest);
      let total = m.received;
      for (const s of list) total += fs.existsSync(path.join(m.dir, s)) ? 0 : await contentLength(base + s);
      m.total = total;
      for (const s of list) {
        const dest = path.join(m.dir, s);
        if (fs.existsSync(dest)) continue;
        const buf = await fetchBytes(base + s, (n) => { m.received += n; });
        await fsp.writeFile(dest, buf);
      }
      m.status = 'ready';
      console.log('[models] ready ✓');
    } catch (e) {
      m.status = 'error'; m.error = e.message;
      console.error('[models] download failed:', e.message);
    }
  }
}

/* ------------------------------------------------------------------ */
/* Routing                                                             */
/* ------------------------------------------------------------------ */
function serveStatic(req, res, pathname) {
  let rel;
  try { rel = decodeURIComponent(pathname); } catch { return sendText(res, 400, 'Bad request'); }
  if (rel === '/') rel = '/index.html';
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR + path.sep)) return sendText(res, 403, 'Forbidden');
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return sendText(res, 404, 'Not found');
    const ext = path.extname(file).toLowerCase();
    const fresh = ext === '.html' || ext === '.js' || ext === '.css';
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': st.size,
      'Cache-Control': fresh ? 'no-cache' : 'public, max-age=86400',
    });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(file).pipe(res);
  });
}

async function handleApi(req, res, u) {
  const p = u.pathname;
  const method = req.method;

  if (method === 'GET' && p === '/api/health') {
    return sendJson(res, 200, {
      ok: true,
      version: pkg.version,
      repo: pkg.repository.url,
      models: modelStatus(),
      providers: PROVIDERS,
      samples: fs.existsSync(SAMPLES_DIR) ? SAMPLES_DIR : null,
      home: os.homedir(),
      platform: process.platform,
    });
  }
  if (method === 'GET' && p === '/api/models/status') return sendJson(res, 200, modelStatus());
  if (method === 'GET' && p === '/api/samples') return sendJson(res, 200, { path: fs.existsSync(SAMPLES_DIR) ? SAMPLES_DIR : null });
  if (method === 'GET' && p === '/api/folders') return sendJson(res, 200, await handleFolders(u.searchParams));

  if (method === 'GET' && p === '/api/image') return handleImage(u.searchParams, res);

  if (method === 'POST' && p === '/api/scan') {
    const r = await handleScan(await readBody(req));
    return sendJson(res, r.status, r.json);
  }
  if (method === 'POST' && (p === '/api/ai/classify' || p === '/api/ai/test')) {
    const body = await readBody(req);
    const r = await handleAi(body, p === '/api/ai/test');
    return sendJson(res, r.status, r.json);
  }
  if (method === 'POST' && p === '/api/sort') return handleSort(await readBody(req), res);
  if (method === 'POST' && p === '/api/undo') {
    const r = await handleUndo(await readBody(req));
    return sendJson(res, r.status, r.json);
  }
  if (method === 'POST' && p === '/api/open') {
    const body = await readBody(req);
    const target = resolveInput(body.path);
    if (!isAllowed(target) || !fs.existsSync(target)) return sendJson(res, 400, { error: 'Folder not found or not allowed' });
    openInFileManager(target);
    return sendJson(res, 200, { ok: true, path: target });
  }
  return sendJson(res, 404, { error: 'Unknown API route' });
}

const server = http.createServer(async (req, res) => {
  try {
    const u = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    if (u.pathname.startsWith('/api/')) return await handleApi(req, res, u);
    if (req.method !== 'GET' && req.method !== 'HEAD') return sendText(res, 405, 'Method not allowed');
    return serveStatic(req, res, u.pathname);
  } catch (e) {
    console.error('[server]', e);
    if (!res.headersSent) sendJson(res, 500, { error: e.message || String(e) });
    else res.end();
  }
});

server.listen(PORT, HOST, () => {
  const shown = HOST === '0.0.0.0' ? 'localhost' : HOST;
  const url = `http://${shown}:${PORT}`;
  console.log('');
  console.log('  📷  Smart Image Sorter  v' + pkg.version);
  console.log('  ───────────────────────────────────────────');
  console.log(`  ➜  Open in browser : ${url}`);
  console.log(`  ➜  Folder          : ${__dirname}`);
  console.log(`  ➜  Node ${process.version} · ${process.platform} · built-in AI: ${SKIP_MODELS ? 'disabled' : 'auto-downloads on first use'}`);
  console.log('  Press Ctrl+C to stop.');
  console.log('');
  openBrowser(url);
  if (!SKIP_MODELS) ensureModels().catch((e) => console.error('[models]', e));
});

process.on('SIGINT', () => { console.log('\n  Bye!'); process.exit(0); });
process.on('SIGTERM', () => process.exit(0));

module.exports = { server, PROVIDERS, IMAGE_EXTS };

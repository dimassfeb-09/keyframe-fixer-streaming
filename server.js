'use strict';

const express = require('express');
const multer = require('multer');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const app = express();

const PORT = Number(process.env.PORT || 7676);
const MAX_UPLOAD_MB = Number(process.env.MAX_UPLOAD_MB || 2000); // 2GB default
const TMP_DIR = process.env.TMP_DIR || path.join(os.tmpdir(), 'gopfixer');

if (!fs.existsSync(TMP_DIR)) fs.mkdirSync(TMP_DIR, { recursive: true });

const upload = multer({
  dest: TMP_DIR,
  limits: { fileSize: MAX_UPLOAD_MB * 1024 * 1024 }
});

function run(cmd, args) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    p.stderr.on('data', d => err += d.toString());
    p.on('error', reject);
    p.on('exit', (code) => {
      if (code === 0) resolve(true);
      else reject(new Error(`${cmd} failed (code=${code})\n${err.slice(-2000)}`));
    });
  });
}

async function ffprobeFps(inputPath) {
  const args = [
    '-v', 'error',
    '-select_streams', 'v:0',
    '-show_entries', 'stream=avg_frame_rate',
    '-of', 'default=nk=1:nw=1',
    inputPath
  ];

  return new Promise((resolve, reject) => {
    const p = spawn('ffprobe', args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    p.stdout.on('data', d => out += d.toString());
    p.stderr.on('data', d => err += d.toString());
    p.on('error', reject);
    p.on('exit', (code) => {
      if (code !== 0) return reject(new Error(err || `ffprobe exit ${code}`));
      const s = out.trim(); // "24/1"
      if (!s) return resolve(24);
      if (s.includes('/')) {
        const [a,b] = s.split('/').map(Number);
        if (a && b) return resolve(a / b);
      }
      const n = Number(s);
      resolve(Number.isFinite(n) && n > 0 ? n : 24);
    });
  });
}

app.use(express.static(path.join(__dirname, 'public')));

app.post('/api/process', upload.single('video'), async (req, res) => {
  const inFile = req.file;
  if (!inFile) return res.status(400).send('No file uploaded.');

  const gopSeconds = Number(req.body.gopSeconds || 2);
  const preset = String(req.body.preset || 'veryfast');
  const scale = String(req.body.scale || '');
  const mode = String(req.body.mode || 'crf');
  const crf = String(req.body.crf || '23');
  const vbitrateK = Number(req.body.vbitrateK || 2500);

  const inputPath = inFile.path;
  const originalName = (inFile.originalname || 'input.mp4').replace(/[^\w.\- ]+/g, '_');
  const base = path.parse(originalName).name;
  const outPath = path.join(TMP_DIR, `${base}.fixed.mp4`);

  try {
    const fps = Math.round(await ffprobeFps(inputPath));
    const g = Math.max(1, Math.round(fps * gopSeconds));

    const args = [
      '-y',
      '-hide_banner',
      '-loglevel', 'warning',
      '-i', inputPath,
      '-fflags', '+genpts+igndts+discardcorrupt',
      '-avoid_negative_ts', 'make_zero',
      ...(scale ? ['-vf', `scale=${scale}`] : []),
      '-c:v', 'libx264',
      '-preset', preset,
      '-tune', 'zerolatency',
      '-r', String(fps),
      '-g', String(g),
      '-keyint_min', String(g),
      '-sc_threshold', '0',
      '-pix_fmt', 'yuv420p',
      ...(mode === 'vbitrate'
        ? ['-b:v', `${vbitrateK}k`, '-maxrate', `${vbitrateK}k`, '-bufsize', `${vbitrateK * 2}k`]
        : ['-crf', crf]
      ),
      '-c:a', 'aac',
      '-b:a', '128k',
      '-ar', '44100',
      '-ac', '2',
      '-movflags', '+faststart',
      outPath
    ];

    await run('ffmpeg', args);

    res.setHeader('Content-Type', 'video/mp4');
    res.setHeader('Content-Disposition', `attachment; filename="${base}.fixed.mp4"`);

    const stream = fs.createReadStream(outPath);
    stream.pipe(res);

    stream.on('close', () => {
      // cleanup temp files
      try { fs.unlinkSync(inputPath); } catch {}
      try { fs.unlinkSync(outPath); } catch {}
    });
  } catch (e) {
    try { fs.unlinkSync(inputPath); } catch {}
    try { fs.unlinkSync(outPath); } catch {}
    res.status(500).send(e.message);
  }
});

app.listen(PORT, () => {
  console.log(`GOP Fixer UI running on http://0.0.0.0:${PORT}`);
});

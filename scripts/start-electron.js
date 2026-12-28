const { spawn, execSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { emptyDirectory, emptyDirectoryWithRetry } = require('../electron/storage');
const { killChildTree } = require('../electron/asrRunner');

const projectRoot = path.resolve(__dirname, '..');
const tempDir = path.join(projectRoot, 'temp');
const distIndex = path.join(projectRoot, 'dist', 'index.html');
const isDev = process.argv.includes('--dev');

function getLatestMtimeMs(dirPath) {
  let latest = 0;
  if (!fs.existsSync(dirPath)) return latest;
  const entries = fs.readdirSync(dirPath, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      const subLatest = getLatestMtimeMs(full);
      if (subLatest > latest) latest = subLatest;
    } else {
      const stat = fs.statSync(full);
      if (stat.mtimeMs > latest) latest = stat.mtimeMs;
    }
  }
  return latest;
}

function ensureBuildIfNeeded() {
  if (isDev) return;
  const srcMtime = Math.max(
    getLatestMtimeMs(path.join(projectRoot, 'src')),
    fs.existsSync(path.join(projectRoot, 'index.html'))
      ? fs.statSync(path.join(projectRoot, 'index.html')).mtimeMs
      : 0
  );
  const distMtime = fs.existsSync(distIndex) ? fs.statSync(distIndex).mtimeMs : 0;

  if (!fs.existsSync(distIndex) || srcMtime > distMtime) {
    console.log('[OD Dub Studio Pro] Building Vite frontend bundle...');
    execSync('npx vite build', { cwd: projectRoot, stdio: 'inherit' });
  }
}

ensureBuildIfNeeded();
emptyDirectory(tempDir);

const electronBinary = require('electron');
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
if (isDev) {
  env.VITE_DEV_SERVER_URL = 'http://localhost:5173';
}

const child = spawn(electronBinary, ['.'], {
  cwd: projectRoot,
  env,
  stdio: ['inherit', 'pipe', 'pipe']
});

const forwardStream = (stream, logFn) => {
  let buffer = '';
  stream.on('data', (chunk) => {
    buffer += chunk.toString();
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      if (line.length > 0) logFn(line);
    }
  });
  stream.on('end', () => {
    if (buffer.length > 0) logFn(buffer);
  });
};

if (child.stdout) forwardStream(child.stdout, console.log);
if (child.stderr) forwardStream(child.stderr, console.error);

let exiting = false;
const cleanupAndExit = async (code = 0) => {
  if (exiting) return;
  exiting = true;
  await emptyDirectoryWithRetry(tempDir, { attempts: 10, delayMs: 120 });
  process.exit(code);
};

for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) {
  process.on(sig, () => {
    if (exiting) return;
    exiting = true;
    killChildTree(child);
    Promise.race([
      new Promise((resolve) => child.once('close', resolve)),
      new Promise((resolve) => setTimeout(resolve, 800))
    ])
      .then(() => emptyDirectoryWithRetry(tempDir, { attempts: 10, delayMs: 120 }))
      .finally(() => process.exit(0));
  });
}

process.on('exit', () => {
  try {
    emptyDirectory(tempDir);
  } catch {}
});

child.on('close', (code) => {
  cleanupAndExit(code ?? 0);
});

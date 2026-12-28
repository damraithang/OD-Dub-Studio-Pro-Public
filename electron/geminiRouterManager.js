const { spawn, execFile } = require('child_process');
const fs = require('fs');
const net = require('net');
const path = require('path');
const { resolvePythonExecutable } = require('./asrRunner');

function normalizePort(port) {
  const num = Number(port);
  if (Number.isInteger(num) && num >= 1024 && num <= 65535) {
    return num;
  }
  return 8000;
}

function isPortAvailable(port, host = '127.0.0.1') {
  return new Promise((resolve) => {
    const server = net.createServer();
    let settled = false;
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      resolve(ok);
    };
    server.once('error', () => finish(false));
    server.once('listening', () => {
      server.close(() => finish(true));
    });
    try {
      server.listen({ port, host, exclusive: true });
    } catch {
      finish(false);
    }
  });
}

async function findAvailablePort(preferredPort = 8000, host = '127.0.0.1') {
  const base = normalizePort(preferredPort);
  if (await isPortAvailable(base, host)) {
    return base;
  }
  const candidates = [];
  for (let p = base + 1; p <= Math.min(65535, base + 25); p += 1) {
    candidates.push(p);
  }
  for (let p = 18000; p <= 18025; p += 1) {
    if (p !== base && !candidates.includes(p)) candidates.push(p);
  }
  for (const cand of candidates) {
    if (await isPortAvailable(cand, host)) {
      return cand;
    }
  }
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.once('listening', () => {
      const addr = server.address();
      const ephemeral = addr && typeof addr === 'object' ? addr.port : 18080;
      server.close(() => resolve(ephemeral));
    });
    server.listen({ port: 0, host });
  });
}

function buildCleanPythonEnv(extra = {}) {
  const env = { ...process.env };
  delete env.NODE_OPTIONS;
  delete env.NODE_INSPECT;
  delete env.VSCODE_INSPECTOR_OPTIONS;
  delete env.ELECTRON_RUN_AS_NODE;
  return {
    ...env,
    PYTHONIOENCODING: 'utf-8',
    PYTHONUTF8: '1',
    ...extra
  };
}

function isInspectorNoiseLine(line) {
  return /^(Debugger attached\.|Waiting for the debugger to disconnect\.\.\.|For help, see: https:\/\/nodejs\.org\/en\/docs\/inspector)/i.test(
    String(line || '').trim()
  );
}

function stripInspectorNoise(text) {
  return String(text || '')
    .split(/\r?\n/)
    .filter((l) => l.trim() && !isInspectorNoiseLine(l))
    .join('\n')
    .trim();
}

function canonicalizeEmail(email) {
  const s = String(email || '').trim().toLowerCase();
  if (!s.includes('@')) return s;
  const atIdx = s.indexOf('@');
  let local = s.slice(0, atIdx);
  let domain = s.slice(atIdx + 1);
  if (domain === 'gmail.com' || domain === 'googlemail.com') {
    const plusIdx = local.indexOf('+');
    if (plusIdx >= 0) {
      local = `${local.slice(0, plusIdx).replace(/\./g, '')}+${local.slice(plusIdx + 1)}`;
    } else {
      local = local.replace(/\./g, '');
    }
    domain = 'gmail.com';
  }
  return `${local}@${domain}`;
}

function findDuplicateAccount(accounts = [], { email = '', googleEmail = '', psid = '', excludeEmail = '' } = {}) {
  const targetEmailC = canonicalizeEmail(email);
  const targetGoogleC = canonicalizeEmail(googleEmail);
  const targetPsid = String(psid || '').trim();
  const excludeC = excludeEmail ? canonicalizeEmail(excludeEmail) : '';

  for (let i = 0; i < accounts.length; i += 1) {
    const acc = accounts[i];
    if (!acc || typeof acc !== 'object') continue;
    const accEmail = String(acc.email || '').trim();
    const accEmailC = canonicalizeEmail(accEmail);
    if (excludeC && accEmailC === excludeC) continue;
    const accGoogleC = canonicalizeEmail(acc.google_email || '');
    const accPsid = String(acc.psid || '').trim();

    if (targetEmailC && (accEmailC === targetEmailC || (accGoogleC && accGoogleC === targetEmailC))) {
      return { account: acc, index: i, reason: 'email' };
    }
    if (targetGoogleC && (accEmailC === targetGoogleC || (accGoogleC && accGoogleC === targetGoogleC))) {
      return { account: acc, index: i, reason: 'google_email' };
    }
    if (targetPsid && accPsid && accPsid === targetPsid) {
      return { account: acc, index: i, reason: 'psid' };
    }
  }
  return null;
}

function dedupeSavedAccounts(accounts = []) {
  const kept = [];
  const duplicates = [];
  const emailOwner = new Map();
  const psidOwner = new Map();

  for (const acc of accounts) {
    if (!acc || typeof acc !== 'object') continue;
    const accEmail = String(acc.email || '').trim();
    const emailC = canonicalizeEmail(accEmail);
    const googleC = canonicalizeEmail(acc.google_email || '');
    const psid = String(acc.psid || '').trim();

    let matchedOwner = '';
    let matchedReason = '';
    if (emailC && emailOwner.has(emailC)) {
      matchedOwner = emailOwner.get(emailC);
      matchedReason = 'email';
    } else if (googleC && emailOwner.has(googleC)) {
      matchedOwner = emailOwner.get(googleC);
      matchedReason = 'google_email';
    } else if (psid && psidOwner.has(psid)) {
      matchedOwner = psidOwner.get(psid);
      matchedReason = 'psid';
    }

    if (matchedOwner) {
      duplicates.push({
        duplicate_email: accEmail,
        kept_email: matchedOwner,
        reason: matchedReason
      });
      if (emailC && !emailOwner.has(emailC)) emailOwner.set(emailC, matchedOwner);
      if (googleC && !emailOwner.has(googleC)) emailOwner.set(googleC, matchedOwner);
      if (psid && !psidOwner.has(psid)) psidOwner.set(psid, matchedOwner);
      continue;
    }

    kept.push(acc);
    if (emailC) emailOwner.set(emailC, accEmail);
    if (googleC) emailOwner.set(googleC, accEmail);
    if (psid) psidOwner.set(psid, accEmail);
  }
  return { accounts: kept, duplicates };
}

class GeminiRouterManager {
  constructor({ appRoot, onLog, onAccountEvent = null }) {
    this.appRoot = appRoot;
    this.onLog = onLog;
    this.onAccountEvent = onAccountEvent;
    this.scriptPath = path.join(appRoot, 'Gemini_Router.py');
    this.accountsFile = path.join(appRoot, 'projects', 'gemini_accounts_pool.json');
    this.statsFile = path.join(path.dirname(this.accountsFile), 'gemini_usage_stats.json');
    this.legacyAccountsFile = path.join(appRoot, 'accounts_pool.json');
    this.child = null;
    this.port = 8000;
    this.startingPromise = null;
    this.reloadingPromise = null;
    this.loginInProgress = false;
    this._depsChecked = null;
    this._lastFileDuplicates = [];
  }

  getBaseUrl(port = this.port) {
    return `http://127.0.0.1:${normalizePort(port)}`;
  }

  readSavedUsageStats() {
    if (!fs.existsSync(this.statsFile)) return {};
    try {
      const parsed = JSON.parse(fs.readFileSync(this.statsFile, 'utf8'));
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }

  removeSavedUsageStat(email) {
    const key = canonicalizeEmail(email);
    if (!key || !fs.existsSync(this.statsFile)) return;
    try {
      const parsed = this.readSavedUsageStats();
      if (key in parsed) {
        delete parsed[key];
        fs.writeFileSync(this.statsFile, JSON.stringify(parsed, null, 2), 'utf8');
      }
    } catch {
      // ignore stats cleanup error
    }
  }

  summarizePoolQuota(accounts = []) {
    let totalFiveHourlyRemaining = 0;
    let totalFiveHourlyCap = 0;
    let totalWeeklyRemaining = 0;
    let totalWeeklyCap = 0;
    let quotaKnownAccounts = 0;
    let depletedAccounts = 0;
    let totalServedToday = 0;
    let totalServedSession = 0;
    let totalInFlight = 0;
    let latestFetchedAt = 0;

    for (const acc of Array.isArray(accounts) ? accounts : []) {
      totalServedToday += Number(acc?.served_today) || 0;
      totalServedSession += Number(acc?.served) || 0;
      totalInFlight += Number(acc?.in_flight) || 0;
      if (acc?.quota_depleted) depletedAccounts += 1;

      const q = acc?.quota;
      if (!q || typeof q !== 'object') continue;
      if (Number(q.fetched_at) > latestFetchedAt) {
        latestFetchedAt = Number(q.fetched_at);
      }
      const fh = q.five_hourly;
      const wk = q.weekly;
      if (fh && typeof fh.remaining_credits === 'number') {
        quotaKnownAccounts += 1;
        totalFiveHourlyRemaining += fh.remaining_credits;
        totalFiveHourlyCap += Number(fh.total_credits) || fh.remaining_credits;
      }
      if (wk && typeof wk.remaining_credits === 'number') {
        totalWeeklyRemaining += wk.remaining_credits;
        totalWeeklyCap += Number(wk.total_credits) || wk.remaining_credits;
      }
    }

    const fiveHourlyRemainingPct =
      totalFiveHourlyCap > 0 ? Math.round((totalFiveHourlyRemaining / totalFiveHourlyCap) * 1000) / 10 : null;
    const weeklyRemainingPct =
      totalWeeklyCap > 0 ? Math.round((totalWeeklyRemaining / totalWeeklyCap) * 1000) / 10 : null;

    return {
      quotaKnownAccounts,
      depletedAccounts,
      totalFiveHourlyRemaining,
      totalFiveHourlyCap,
      fiveHourlyRemainingPct,
      totalWeeklyRemaining,
      totalWeeklyCap,
      weeklyRemainingPct,
      totalServedToday,
      totalServedSession,
      totalInFlight,
      latestFetchedAt
    };
  }

  readSavedAccounts() {
    const candidateFiles = [this.accountsFile, this.legacyAccountsFile];
    for (const file of candidateFiles) {
      if (!fs.existsSync(file)) continue;
      try {
        const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (!Array.isArray(parsed)) continue;
        const normalized = parsed
          .filter((a) => a && typeof a === 'object' && a.email && a.psid)
          .map((a) => ({
            ...a,
            email: String(a.email).trim(),
            ...(a.google_email ? { google_email: String(a.google_email).trim().toLowerCase() } : {}),
            psid: String(a.psid).trim(),
            psidts: String(a.psidts || '').trim()
          }));
        const { accounts, duplicates } = dedupeSavedAccounts(normalized);
        this._lastFileDuplicates = duplicates;
        return accounts;
      } catch {
        // ignore corrupted file
      }
    }
    return [];
  }

  cleanupProfileDir(email, profileDir = '') {
    const profilesRoot = path.resolve(path.dirname(this.accountsFile), 'gemini_profiles');
    const safeId = String(email || '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, '_')
      .replace(/^[._]+|[._]+$/g, '');
    const candidates = [];
    if (profileDir) {
      candidates.push(path.isAbsolute(profileDir) ? path.resolve(profileDir) : path.resolve(path.dirname(this.accountsFile), profileDir));
    }
    if (safeId) {
      candidates.push(path.resolve(profilesRoot, safeId));
    }
    for (const cand of candidates) {
      try {
        if (path.dirname(cand) === profilesRoot && fs.existsSync(cand)) {
          fs.rmSync(cand, { recursive: true, force: true });
        }
      } catch {
        // ignore cleanup error
      }
    }
  }

  writeSavedAccounts(accounts) {
    fs.mkdirSync(path.dirname(this.accountsFile), { recursive: true });
    fs.writeFileSync(this.accountsFile, JSON.stringify(accounts, null, 2), 'utf8');
  }

  async checkDependencies() {
    if (this._depsChecked?.ok) {
      return this._depsChecked;
    }
    const pythonExe = resolvePythonExecutable(this.appRoot);
    const scriptExists = fs.existsSync(this.scriptPath);
    if (!scriptExists) {
      return { ok: false, pythonExe, error: 'Gemini_Router.py not found in project root.' };
    }

    const res = await new Promise((resolve) => {
      execFile(
        pythonExe,
        ['-c', 'import Gemini_Router; print("OK")'],
        { cwd: this.appRoot, windowsHide: true, timeout: 10000, env: buildCleanPythonEnv() },
        (err, stdout, stderr) => {
          if (err) {
            resolve({
              ok: false,
              pythonExe,
              error: (stderr || err.message || '').trim()
            });
          } else {
            resolve({
              ok: String(stdout || '').includes('OK'),
              pythonExe,
              error: ''
            });
          }
        }
      );
    });

    if (res.ok) {
      this._depsChecked = res;
    }
    return res;
  }

  async fetchJson(url, options = {}, timeoutMs = 3500) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const response = await fetch(url, { ...options, signal: ctrl.signal });
      const text = await response.text();
      let data = null;
      try {
        data = JSON.parse(text);
      } catch {
        data = null;
      }
      if (!response.ok) {
        throw new Error(data?.detail || data?.error?.message || text || `HTTP ${response.status}`);
      }
      return data || {};
    } finally {
      clearTimeout(timer);
    }
  }

  isManagedProcessRunning() {
    return Boolean(this.child && !this.child.killed && this.child.exitCode === null);
  }

  async probeGatewayPort(port) {
    const safePort = normalizePort(port);
    const baseUrl = this.getBaseUrl(safePort);
    const poolData = await this.fetchJson(`${baseUrl}/pool/status`, {}, 2500);
    if (
      !poolData ||
      typeof poolData !== 'object' ||
      (typeof poolData.total_in_pool !== 'number' && !Array.isArray(poolData.accounts))
    ) {
      throw new Error(`Port ${safePort} responded with non-Gemini-Router payload`);
    }
    return { safePort, baseUrl, poolData };
  }

  async getStatus(port = this.port) {
    const requestedPort = normalizePort(port);
    const hasManagedChild = this.isManagedProcessRunning();
    const probeOrder = [];
    if (hasManagedChild) {
      probeOrder.push(normalizePort(this.port));
    }
    if (!probeOrder.includes(requestedPort)) {
      probeOrder.push(requestedPort);
    }
    if (!hasManagedChild && normalizePort(this.port) !== requestedPort) {
      probeOrder.push(normalizePort(this.port));
    }

    const saved = this.readSavedAccounts();
    const savedStats = this.readSavedUsageStats();
    const todayDate = new Date();
    const todayKey = `${todayDate.getFullYear()}-${String(todayDate.getMonth() + 1).padStart(2, '0')}-${String(
      todayDate.getDate()
    ).padStart(2, '0')}`;
    const deps = await this.checkDependencies();

    for (const candidatePort of probeOrder) {
      try {
        const { safePort, baseUrl, poolData } = await this.probeGatewayPort(candidatePort);
        this.port = safePort;
        const accounts = Array.isArray(poolData.accounts) ? poolData.accounts : [];
        const quotaSummary = this.summarizePoolQuota(accounts);
        return {
          running: true,
          managed: hasManagedChild,
          initializing: Boolean(poolData.initializing),
          port: safePort,
          baseUrl,
          depsReady: deps.ok,
          depsError: deps.error || '',
          pythonExe: deps.pythonExe,
          savedCount: saved.length,
          totalInPool: Number(poolData.total_in_pool) || 0,
          ready: Number(poolData.ready) || 0,
          inFlight: Number(poolData.in_flight) || 0,
          served: Number(poolData.served) || 0,
          servedToday: Number(poolData.served_today) || quotaSummary.totalServedToday,
          quotaSummary,
          duplicateWarnings: Array.isArray(poolData.duplicate_warnings) ? poolData.duplicate_warnings : [],
          accounts
        };
      } catch {
        // try next candidate port
      }
    }

    const fallbackPort = hasManagedChild ? normalizePort(this.port) : requestedPort;
    const baseUrl = this.getBaseUrl(fallbackPort);
    const isBooting = Boolean(this.startingPromise || this.reloadingPromise);
    const offlineAccounts = saved.map((a) => {
      const st = savedStats[canonicalizeEmail(a.email)] || null;
      const isToday = st?.stats_date === todayKey;
      const cachedQuota = st?.quota && typeof st.quota === 'object' ? st.quota : null;
      return {
        email: a.email,
        ...(a.google_email ? { google_email: a.google_email } : {}),
        ready: false,
        initializing: isBooting,
        in_flight: 0,
        served: 0,
        served_today: isToday ? Number(st?.served_today) || 0 : 0,
        errors_today: isToday ? Number(st?.errors_today) || 0 : 0,
        tokens_today: isToday ? Number(st?.tokens_today) || 0 : 0,
        last_used_at: Number(st?.last_used_at) || 0,
        plan_label: String(st?.plan_label || cachedQuota?.plan_label || ''),
        subscription_tier: String(cachedQuota?.subscription_tier || ''),
        quota: cachedQuota,
        quota_depleted: false,
        last_error: isBooting ? '' : 'Gateway stopped',
        cooldown_remaining: 0
      };
    });
    const quotaSummary = this.summarizePoolQuota(offlineAccounts);
    return {
      running: false,
      managed: false,
      initializing: isBooting,
      port: fallbackPort,
      baseUrl,
      depsReady: deps.ok,
      depsError: deps.error || '',
      pythonExe: deps.pythonExe,
      savedCount: saved.length,
      totalInPool: saved.length,
      ready: 0,
      inFlight: 0,
      served: 0,
      servedToday: quotaSummary.totalServedToday,
      quotaSummary,
      duplicateWarnings: this._lastFileDuplicates || [],
      accounts: offlineAccounts
    };
  }

  async start({ port = this.port } = {}) {
    const safePort = normalizePort(port);
    const existing = await this.getStatus(safePort);
    if (existing.running) {
      return existing;
    }

    if (this.startingPromise) {
      return this.startingPromise;
    }

    this.startingPromise = this._startInternal(safePort).finally(() => {
      this.startingPromise = null;
    });
    return this.startingPromise;
  }

  async _startInternal(requestedPort) {
    const deps = await this.checkDependencies();
    if (!deps.ok) {
      throw new Error(
        `Gemini Router Python dependencies missing (${deps.error || 'fastapi/uvicorn/gemini-webapi/playwright'}).`
      );
    }

    let safePort = normalizePort(requestedPort);
    const preferredFree = await isPortAvailable(safePort);
    if (!preferredFree) {
      const altPort = await findAvailablePort(safePort);
      this.onLog?.(
        'warn',
        `[Gemini Router] Port ${safePort} is already occupied by another process; auto-switching to free port ${altPort}.`
      );
      safePort = altPort;
    }

    this.port = safePort;
    const baseUrl = this.getBaseUrl(safePort);
    const pythonExe = deps.pythonExe;
    this.onLog?.('info', `[Gemini Router] Starting local gateway on ${baseUrl}...`);

    let earlyExitError = null;
    const recentOutput = [];
    const child = spawn(
      pythonExe,
      [this.scriptPath, '--port', String(safePort), '--accounts-file', this.accountsFile],
      {
        cwd: this.appRoot,
        windowsHide: true,
        env: buildCleanPythonEnv({
          GEMINI_ROUTER_ACCOUNTS_FILE: this.accountsFile
        })
      }
    );

    this.child = child;

    const pipeOutput = (stream, defaultLevel = 'info') => {
      let buf = '';
      stream.on('data', (chunk) => {
        buf += chunk.toString();
        const lines = buf.split(/\r?\n/);
        buf = lines.pop() ?? '';
        for (const raw of lines) {
          const line = raw.trim();
          if (!line || isInspectorNoiseLine(line)) continue;
          if (line.startsWith('[GEMINI_ROUTER_META]')) {
            try {
              const metaPayload = JSON.parse(line.slice('[GEMINI_ROUTER_META]'.length).trim());
              if (metaPayload && metaPayload.email) {
                this.onAccountEvent?.({
                  ...metaPayload,
                  status: 'meta',
                  timestamp: Date.now()
                });
              }
            } catch {
              // ignore malformed metadata telemetry
            }
            continue;
          }
          recentOutput.push(line);
          if (recentOutput.length > 20) recentOutput.shift();
          const level = line.startsWith('[-]') || /^ERROR:/i.test(line)
            ? 'warn'
            : line.startsWith('[+]')
              ? 'success'
              : defaultLevel;
          this.onLog?.(level, `[Gemini Router] ${line}`);
          const evt = this.parseAccountEvent(line);
          if (evt) {
            this.onAccountEvent?.(evt);
          }
        }
      });
    };

    if (child.stdout) pipeOutput(child.stdout, 'info');
    if (child.stderr) pipeOutput(child.stderr, 'info');

    child.on('error', (err) => {
      earlyExitError = err;
      this.onLog?.('error', `[Gemini Router] Process error: ${err.message}`);
    });

    child.on('close', (code) => {
      if (this.child === child) {
        this.child = null;
      }
      if (code !== 0 && code !== null && !earlyExitError) {
        const errDetail =
          [...recentOutput].reverse().find((l) => /^ERROR:|Errno|Exception|Error:|Traceback/i.test(l)) ||
          recentOutput[recentOutput.length - 1] ||
          '';
        earlyExitError = new Error(
          errDetail
            ? `Gemini Router exited with code ${code}: ${errDetail}`
            : `Gemini Router exited with code ${code}`
        );
      }
    });

    const deadline = Date.now() + 25000;
    while (Date.now() < deadline) {
      if (earlyExitError) {
        throw earlyExitError;
      }
      try {
        await this.probeGatewayPort(safePort);
        let status = await this.getStatus(safePort);
        const initDeadline = Date.now() + Math.max(90000, (status.savedCount || 0) * 4000);
        while (status.initializing && Date.now() < initDeadline) {
          await new Promise((r) => setTimeout(r, 400));
          status = await this.getStatus(safePort);
        }
        this.onLog?.(
          'success',
          `[Gemini Router] Online at ${baseUrl} (${status.ready}/${status.totalInPool} account(s) ready).`
        );
        return status;
      } catch {
        await new Promise((r) => setTimeout(r, 350));
      }
    }

    await this.stop();
    throw new Error(`Gemini Router failed to respond on ${baseUrl} within 25s.`);
  }

  async ensureRunning({ port = this.port } = {}) {
    const safePort = normalizePort(port);
    let status = await this.getStatus(safePort);

    if (!status.running) {
      if (status.savedCount === 0) {
        throw new Error(
          'No Google accounts logged into Gemini Router yet. Open "កំណត់ Model" → Gemini Router → "+ Login Google Account".'
        );
      }
      status = await this.start({ port: safePort });
    } else if (status.ready === 0 && status.savedCount > 0) {
      status = await this.reloadPool({ port: safePort });
    }

    if (status.ready === 0) {
      const firstErr = status.accounts?.find((a) => a.last_error)?.last_error || '';
      throw new Error(
        firstErr
          ? `Gemini Router has no ready accounts (${firstErr}). Re-login your Google account in "កំណត់ Model".`
          : 'Gemini Router has no ready Google accounts. Please log in via "កំណត់ Model" → Gemini Router.'
      );
    }

    return status;
  }

  async stop() {
    const child = this.child;
    this.child = null;
    if (!child) return { ok: true };

    await this.fetchJson(`${this.getBaseUrl(this.port)}/pool/flush`, { method: 'POST' }, 1200).catch(() => {});

    try {
      child.kill('SIGTERM');
    } catch {
      // ignore
    }

    await new Promise((resolve) => {
      if (child.exitCode !== null) {
        resolve();
        return;
      }
      const timer = setTimeout(() => {
        if (process.platform === 'win32' && child.pid) {
          execFile('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }, () => resolve());
        } else {
          try {
            child.kill('SIGKILL');
          } catch {
            // ignore
          }
          resolve();
        }
      }, 1500);
      child.once('close', () => {
        clearTimeout(timer);
        resolve();
      });
    });

    this.onLog?.('info', '[Gemini Router] Stopped.');
    return { ok: true };
  }

  async reloadPool({ port = this.port } = {}) {
    if (this.reloadingPromise) {
      return this.reloadingPromise;
    }
    this.reloadingPromise = this._reloadPoolInternal({ port }).finally(() => {
      this.reloadingPromise = null;
    });
    return this.reloadingPromise;
  }

  async _reloadPoolInternal({ port = this.port } = {}) {
    const safePort = normalizePort(port);
    if (this.startingPromise) {
      return this.startingPromise;
    }
    const status = await this.getStatus(safePort);
    if (!status.running) {
      return this.start({ port: safePort });
    }
    const reloadTimeoutMs = Math.max(90000, (status.savedCount || 0) * 4000);
    if (!status.initializing) {
      await this.fetchJson(`${this.getBaseUrl(status.port)}/pool/reload`, { method: 'POST' }, reloadTimeoutMs);
    }
    let updated = await this.getStatus(status.port);
    const initDeadline = Date.now() + reloadTimeoutMs;
    while (updated.initializing && Date.now() < initDeadline) {
      await new Promise((r) => setTimeout(r, 400));
      updated = await this.getStatus(safePort);
    }
    return updated;
  }

  async loginAccount({ label = '', mode = 'add', port = this.port } = {}) {
    if (this.loginInProgress) {
      throw new Error('A Gemini Google login browser window is already open.');
    }
    const deps = await this.checkDependencies();
    if (!deps.ok) {
      throw new Error(`Gemini Router dependencies not ready: ${deps.error}`);
    }

    const safePort = normalizePort(port);
    const cleanLabel = String(label || '').trim();
    const cleanMode = String(mode || '').trim().toLowerCase() === 'relogin' ? 'relogin' : 'add';

    if (cleanMode === 'add' && cleanLabel) {
      const saved = this.readSavedAccounts();
      const dup = findDuplicateAccount(saved, { email: cleanLabel });
      if (dup) {
        this.onLog?.('warn', `[Gemini Router Login] Duplicate Gmail blocked before login (${dup.reason}).`);
        return {
          ok: false,
          duplicate: true,
          existingEmail: dup.account.email,
          detectedEmail: '',
          reason: dup.reason,
          status: await this.getStatus(safePort)
        };
      }
    }

    this.loginInProgress = true;
    const args = [this.scriptPath, '--login'];
    if (cleanLabel) {
      args.push(cleanLabel);
    }
    args.push('--mode', cleanMode, '--accounts-file', this.accountsFile);

    this.onLog?.('info', '[Gemini Router] Opening Playwright Chromium for Google Login on gemini.google.com...');

    try {
      const loginResult = await new Promise((resolve, reject) => {
        const proc = spawn(deps.pythonExe, args, {
          cwd: this.appRoot,
          windowsHide: false,
          env: buildCleanPythonEnv({
            GEMINI_ROUTER_ACCOUNTS_FILE: this.accountsFile
          })
        });

        let parsedLogin = null;
        let parsedDuplicate = null;
        let stderrBuf = '';
        let lastErrorOutput = '';

        const handleLine = (raw) => {
          const line = raw.trim();
          if (!line || isInspectorNoiseLine(line)) return;
          if (line.startsWith('[GEMINI_ROUTER_LOGIN_OK]')) {
            try {
              parsedLogin = JSON.parse(line.replace('[GEMINI_ROUTER_LOGIN_OK]', '').trim());
            } catch {
              // ignore parse issue
            }
          } else if (line.startsWith('[GEMINI_ROUTER_LOGIN_DUPLICATE]')) {
            try {
              parsedDuplicate = JSON.parse(line.replace('[GEMINI_ROUTER_LOGIN_DUPLICATE]', '').trim());
            } catch {
              // ignore parse issue
            }
          } else if (line.startsWith('[-]') || line.startsWith('[!]')) {
            lastErrorOutput = line.replace(/^\[[-!]\]\s*/, '').trim();
          }
          this.onLog?.('info', `[Gemini Router Login] ${line}`);
        };

        let outBuf = '';
        proc.stdout?.on('data', (chunk) => {
          outBuf += chunk.toString();
          const lines = outBuf.split(/\r?\n/);
          outBuf = lines.pop() ?? '';
          lines.forEach(handleLine);
        });

        proc.stderr?.on('data', (chunk) => {
          const text = chunk.toString();
          stderrBuf += text;
          for (const l of text.split(/\r?\n/)) {
            const clean = l.trim();
            if (clean && !isInspectorNoiseLine(clean)) {
              this.onLog?.('info', `[Gemini Router Login] ${clean}`);
            }
          }
        });

        proc.on('error', reject);
        proc.on('close', (code) => {
          if (outBuf.trim()) handleLine(outBuf);
          if (parsedDuplicate) {
            resolve({ duplicate: true, ...parsedDuplicate });
            return;
          }
          if (code === 0) {
            resolve(parsedLogin || { email: cleanLabel || 'google-account' });
          } else {
            const cleanStderr = stripInspectorNoise(stderrBuf);
            reject(
              new Error(
                cleanStderr ||
                  lastErrorOutput ||
                  'Google login was cancelled or did not capture __Secure-1PSID cookie.'
              )
            );
          }
        });
      });

      if (loginResult?.duplicate) {
        const status = await this.getStatus(safePort);
        return {
          ok: false,
          duplicate: true,
          existingEmail: loginResult.existing_email || loginResult.email || '',
          detectedEmail: loginResult.detected_email || '',
          reason: loginResult.reason || 'email',
          status
        };
      }

      let status = await this.getStatus(safePort);
      if (status.running && loginResult?.email) {
        await this.fetchJson(
          `${this.getBaseUrl(status.port)}/pool/init_account`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: loginResult.email })
          },
          45000
        );
        status = await this.getStatus(status.port);
      } else {
        status = await this.reloadPool({ port: status.port || safePort });
      }
      const targetCanon = canonicalizeEmail(loginResult.email);
      const matched = (status.accounts || []).find(
        (a) => a.email === loginResult.email || (targetCanon && canonicalizeEmail(a.email) === targetCanon)
      );
      const warning =
        matched && !matched.ready
          ? matched.last_error || 'Account saved, but Gemini session initialization did not succeed.'
          : '';
      return {
        ok: true,
        email: loginResult.email,
        warning,
        status
      };
    } finally {
      this.loginInProgress = false;
    }
  }

  async addCookieAccount({ email, psid, psidts = '', port = this.port }) {
    const cleanEmail = String(email || '').trim() || `cookie_${Date.now()}@gmail.com`;
    const cleanPsid = String(psid || '').trim();
    const cleanPsidts = String(psidts || '').trim();
    if (!cleanPsid || cleanPsid.length < 20) {
      throw new Error('Valid __Secure-1PSID cookie is required.');
    }

    const safePort = normalizePort(port);
    const saved = this.readSavedAccounts();
    const dup = findDuplicateAccount(saved, { email: cleanEmail, psid: cleanPsid });
    if (dup) {
      const status = await this.getStatus(safePort);
      return {
        ok: false,
        duplicate: true,
        existingEmail: dup.account.email,
        reason: dup.reason,
        status
      };
    }

    const current = await this.getStatus(safePort);
    if (current.running) {
      const res = await this.fetchJson(
        `${this.getBaseUrl(current.port)}/pool/add_account`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: cleanEmail, psid: cleanPsid, psidts: cleanPsidts })
        },
        20000
      );
      const status = await this.getStatus(current.port);
      if (res.duplicate) {
        return {
          ok: false,
          duplicate: true,
          existingEmail: res.existing_email || cleanEmail,
          reason: res.reason || 'email',
          status
        };
      }
      if (!res.success) {
        throw new Error(res.error || `Failed to initialize account ${cleanEmail} (cookies may be expired).`);
      }
      return { ok: true, status };
    }

    saved.push({ email: cleanEmail, psid: cleanPsid, psidts: cleanPsidts });
    this.writeSavedAccounts(saved);
    const status = await this.start({ port: safePort });
    return { ok: true, status };
  }

  parseAccountEvent(line) {
    const patterns = [
      { re: /^\[-\]\s+Error on account\s+([^\s:]+):\s*(.+)$/, status: 'error', ready: undefined },
      { re: /^\[-\]\s+Auth expired on\s+([^\s:]+):\s*(.+)$/, status: 'auth_expired', ready: false },
      { re: /^\[!\]\s+Rate\/usage limit on\s+([^\s:(]+)[^:]*:\s*(.+)$/, status: 'cooldown', ready: undefined },
      { re: /^\[-\]\s+Failed to init\s+([^\s:]+):\s*(.+)$/, status: 'error', ready: false },
      { re: /^\[-\]\s+Account\s+([^\s(]+)\s+unavailable[^:]*:\s*(.+)$/, status: 'error', ready: false }
    ];
    for (const { re, status, ready } of patterns) {
      const m = line.match(re);
      if (m) {
        return {
          email: m[1].trim(),
          status,
          ...(typeof ready === 'boolean' ? { ready } : {}),
          message: m[2].trim(),
          timestamp: Date.now()
        };
      }
    }
    const readyMatch = line.match(/^\[\+\]\s+Account\s+(?:Ready|Recovered):\s+(.+)$/);
    if (readyMatch) {
      return {
        email: readyMatch[1].trim(),
        status: 'ready',
        ready: true,
        message: '',
        timestamp: Date.now()
      };
    }
    return null;
  }

  async refreshQuota({ email = '', port = this.port } = {}) {
    const safePort = normalizePort(port);
    const cleanEmail = String(email || '').trim();
    const current = await this.getStatus(safePort);
    if (!current.running) {
      if (current.savedCount === 0) return current;
      return this.start({ port: safePort });
    }
    await this.fetchJson(
      `${this.getBaseUrl(current.port)}/pool/refresh_quota`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: cleanEmail })
      },
      25000
    );
    return this.getStatus(current.port);
  }

  async clearErrors({ email = '', port = this.port } = {}) {
    const safePort = normalizePort(port);
    const current = await this.getStatus(safePort);
    if (current.running) {
      await this.fetchJson(
        `${this.getBaseUrl(current.port)}/pool/clear_errors`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: String(email || '').trim() })
        },
        6000
      ).catch(() => {});
    }
    return this.getStatus(current.port || safePort);
  }

  async removeAccount({ email, port = this.port }) {
    const cleanEmail = String(email || '').trim();
    if (!cleanEmail) return this.getStatus(port);
    const safePort = normalizePort(port);

    const current = await this.getStatus(safePort);
    if (current.running) {
      await this.fetchJson(
        `${this.getBaseUrl(current.port)}/pool/remove_account`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: cleanEmail })
        },
        10000
      );
    }

    const existingList = this.readSavedAccounts();
    const targetCanon = canonicalizeEmail(cleanEmail);
    const matchesTarget = (a) => a.email === cleanEmail || (targetCanon && canonicalizeEmail(a.email) === targetCanon);
    const removed = existingList.find(matchesTarget);
    const filtered = existingList.filter((a) => !matchesTarget(a));
    this.writeSavedAccounts(filtered);
    this.removeSavedUsageStat(cleanEmail);
    this.cleanupProfileDir(cleanEmail, removed?.profile_dir || '');
    return this.getStatus(current.port || safePort);
  }
}

module.exports = {
  GeminiRouterManager,
  normalizePort,
  isPortAvailable,
  findAvailablePort,
  canonicalizeEmail,
  findDuplicateAccount,
  dedupeSavedAccounts,
  buildCleanPythonEnv,
  stripInspectorNoise
};

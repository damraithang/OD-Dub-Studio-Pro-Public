const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const SEVERITY_ORDER = { critical: 4, high: 3, medium: 2, low: 1, info: 0 };

const SOURCE_DIRS = ['electron', 'src', 'scripts'];
const ROOT_SOURCE_FILES = ['main.js', 'preload.js', 'vite.config.js'];
const CODE_EXTENSIONS = new Set(['.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs', '.py', '.html']);

function parseArgs(argv) {
  let failOn = null;
  let jsonOnly = false;
  for (const arg of argv) {
    if (arg === '--json') jsonOnly = true;
    if (arg.startsWith('--fail-on=')) {
      const val = arg.split('=')[1].toLowerCase();
      if (val in SEVERITY_ORDER) failOn = val;
    }
  }
  return { failOn, jsonOnly };
}

function addFinding(findings, { category, severity, file = null, line = null, title, detail }) {
  findings.push({
    category,
    severity,
    file: file ? path.relative(ROOT, file).replace(/\\/g, '/') : null,
    line,
    title,
    detail
  });
}

function collectSourceFiles() {
  const files = [];
  for (const rel of ROOT_SOURCE_FILES) {
    const abs = path.join(ROOT, rel);
    if (fs.existsSync(abs)) files.push(abs);
  }
  const walk = (dir) => {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === '.venv' || entry.name.startsWith('.')) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (CODE_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) {
        if (path.resolve(full) === path.resolve(__filename)) continue;
        files.push(full);
      }
    }
  };
  for (const relDir of SOURCE_DIRS) {
    walk(path.join(ROOT, relDir));
  }
  return files;
}

function runNpmAudit(findings) {
  const res = spawnSync('npm', ['audit', '--json'], {
    cwd: ROOT,
    shell: process.platform === 'win32',
    encoding: 'utf8',
    maxBuffer: 10 * 1024 * 1024
  });

  if (res.error) {
    addFinding(findings, {
      category: 'npm-audit',
      severity: 'medium',
      title: 'Failed to execute npm audit',
      detail: res.error.message
    });
    return { metadata: null };
  }

  let data;
  try {
    data = JSON.parse(res.stdout || '{}');
  } catch (err) {
    addFinding(findings, {
      category: 'npm-audit',
      severity: 'medium',
      title: 'Could not parse npm audit JSON output',
      detail: (res.stderr || err.message || '').slice(0, 300)
    });
    return { metadata: null };
  }

  const vulns = data.vulnerabilities || {};
  for (const [pkg, info] of Object.entries(vulns)) {
    const sev = info.severity && info.severity in SEVERITY_ORDER ? info.severity : 'medium';
    const viaList = Array.isArray(info.via)
      ? info.via.map((v) => (typeof v === 'string' ? v : `${v.title || v.name || 'advisory'} (${v.url || ''})`)).slice(0, 3)
      : [];
    const fixNote = info.fixAvailable
      ? (typeof info.fixAvailable === 'object'
        ? `Fix: upgrade ${info.fixAvailable.name} -> ${info.fixAvailable.version}${info.fixAvailable.isSemVerMajor ? ' (breaking major)' : ''}`
        : 'Fix available via npm audit fix')
      : 'No automatic fix reported';

    addFinding(findings, {
      category: 'npm-audit',
      severity: sev,
      file: path.join(ROOT, 'package.json'),
      title: `Vulnerable npm package: ${pkg} (${info.range || 'installed'})`,
      detail: `${viaList.join('; ') || 'Reported in npm audit'}. ${fixNote}`
    });
  }

  return { metadata: data.metadata?.vulnerabilities || null };
}

function checkElectronConfig(findings) {
  const mainPath = path.join(ROOT, 'main.js');
  if (fs.existsSync(mainPath)) {
    const lines = fs.readFileSync(mainPath, 'utf8').split(/\r?\n/);
    lines.forEach((line, idx) => {
      const ln = idx + 1;
      if (/contextIsolation\s*:\s*false/.test(line)) {
        addFinding(findings, {
          category: 'electron-sast',
          severity: 'high',
          file: mainPath,
          line: ln,
          title: 'Electron contextIsolation is disabled',
          detail: 'Enable contextIsolation: true to isolate preload/Node globals from renderer code.'
        });
      }
      if (/nodeIntegration\s*:\s*true/.test(line)) {
        addFinding(findings, {
          category: 'electron-sast',
          severity: 'high',
          file: mainPath,
          line: ln,
          title: 'Electron nodeIntegration is enabled',
          detail: 'Disable nodeIntegration: false and expose minimal IPC via contextBridge.'
        });
      }
      if (/webSecurity\s*:\s*false/.test(line)) {
        addFinding(findings, {
          category: 'electron-sast',
          severity: 'critical',
          file: mainPath,
          line: ln,
          title: 'Electron webSecurity is disabled',
          detail: 'Disabling same-origin policy exposes the renderer to cross-origin data leaks.'
        });
      }
      if (/sandbox\s*:\s*false/.test(line)) {
        addFinding(findings, {
          category: 'electron-sast',
          severity: 'medium',
          file: mainPath,
          line: ln,
          title: 'Electron renderer sandbox is disabled (sandbox: false)',
          detail: 'Review whether preload.js can run with sandbox: true and Node IPC kept strictly in main.js.'
        });
      }
      if (/const\s+filePath\s*=\s*path\.resolve\(rawPath\)/.test(line)) {
        addFinding(findings, {
          category: 'electron-sast',
          severity: 'medium',
          file: mainPath,
          line: ln,
          title: 'Custom media:// protocol resolves arbitrary local file path',
          detail: 'parsed.searchParams.get("path") is resolved without restricting allowed directories or extensions.'
        });
      }
    });
  }
}

function scanStaticPatterns(files, findings) {
  const jsRules = [
    {
      severity: 'high',
      regex: /(?<!\.)\beval\s*\(|new\s+Function\s*\(/,
      title: 'Dynamic JS code execution (eval / new Function)',
      detail: 'Avoid runtime code evaluation on untrusted strings.'
    },
    {
      severity: 'medium',
      regex: /dangerouslySetInnerHTML|\.innerHTML\s*=/,
      title: 'Raw HTML injection sink (innerHTML / dangerouslySetInnerHTML)',
      detail: 'Ensure input is sanitized or use React text rendering.'
    },
    {
      severity: 'high',
      regex: /rejectUnauthorized\s*:\s*false/,
      title: 'TLS certificate validation disabled (rejectUnauthorized: false)',
      detail: 'Remove TLS bypass so HTTPS connections validate certificates.'
    }
  ];

  const pyRules = [
    {
      severity: 'high',
      regex: /\bshell\s*=\s*True\b/,
      title: 'Python subprocess called with shell=True',
      detail: 'Pass argument arrays without shell=True to prevent command injection.'
    },
    {
      severity: 'high',
      regex: /(?<!\.)\b(eval|exec)\s*\(/,
      title: 'Dynamic Python code execution (eval/exec)',
      detail: 'Avoid eval/exec on dynamic data.'
    },
    {
      severity: 'medium',
      regex: /\bverify\s*=\s*False\b/,
      title: 'TLS verification disabled in Python HTTP client (verify=False)',
      detail: 'Keep TLS verification enabled for external API requests.'
    },
    {
      severity: 'medium',
      regex: /\byaml\.load\s*\([^)]*\)/,
      title: 'Unsafe yaml.load() call',
      detail: 'Use yaml.safe_load() instead of yaml.load() unless SafeLoader is explicit.'
    }
  ];

  const secretPatterns = [
    { name: 'Groq API Key', regex: /\bgsk_[A-Za-z0-9]{20,}\b/ },
    { name: 'Google/Gemini API Key', regex: /\bAIza[0-9A-Za-z\-_]{25,}\b/ },
    { name: 'OpenAI/Secret Key', regex: /\bsk-[A-Za-z0-9]{20,}\b/ },
    { name: 'GitHub Token', regex: /\bghp_[A-Za-z0-9]{20,}\b/ }
  ];

  for (const file of files) {
    const ext = path.extname(file).toLowerCase();
    const content = fs.readFileSync(file, 'utf8');
    const lines = content.split(/\r?\n/);

    lines.forEach((line, idx) => {
      const ln = idx + 1;
      const trimmed = line.trim();
      if (trimmed.startsWith('//') || trimmed.startsWith('#')) return;

      const rules = ext === '.py' ? pyRules : jsRules;
      for (const rule of rules) {
        if (rule.regex.test(line)) {
          if (rule.title.includes('yaml.load') && /SafeLoader|CSafeLoader/.test(line)) continue;
          addFinding(findings, {
            category: 'static-sast',
            severity: rule.severity,
            file,
            line: ln,
            title: rule.title,
            detail: rule.detail
          });
        }
      }

      for (const sec of secretPatterns) {
        if (sec.regex.test(line)) {
          addFinding(findings, {
            category: 'secrets',
            severity: 'critical',
            file,
            line: ln,
            title: `Hardcoded ${sec.name} detected in source file`,
            detail: 'Move credentials to projects/studio-settings.json or environment variables ignored by git.'
          });
        }
      }
    });
  }
}

function checkHygieneAndTools(findings) {
  const gitignorePath = path.join(ROOT, '.gitignore');
  if (!fs.existsSync(gitignorePath)) {
    addFinding(findings, {
      category: 'hygiene',
      severity: 'high',
      title: 'Missing .gitignore file',
      detail: 'API keys in projects/studio-settings.json or local artifacts could be committed.'
    });
  } else {
    const gi = fs.readFileSync(gitignorePath, 'utf8');
    const requiredIgnores = ['projects/', '.env', 'node_modules/', '.venv/'];
    for (const pattern of requiredIgnores) {
      if (!gi.includes(pattern)) {
        addFinding(findings, {
          category: 'hygiene',
          severity: 'high',
          file: gitignorePath,
          title: `Missing "${pattern}" in .gitignore`,
          detail: `Add ${pattern} to .gitignore before committing to GitHub.`
        });
      }
    }
  }

  const requiredConfigs = [
    { rel: '.github/dependabot.yml', tool: 'GitHub Dependabot' },
    { rel: '.snyk', tool: 'Snyk Policy' },
    { rel: 'sonar-project.properties', tool: 'SonarQube / SonarCloud' },
    { rel: '.github/workflows/security-scan.yml', tool: 'GitHub Security CI Workflow' },
    { rel: 'requirements.txt', tool: 'Python Dependency Manifest' }
  ];

  const toolsStatus = {};
  for (const cfg of requiredConfigs) {
    const ok = fs.existsSync(path.join(ROOT, cfg.rel));
    toolsStatus[cfg.tool] = ok ? 'configured' : 'missing';
    if (!ok) {
      addFinding(findings, {
        category: 'config',
        severity: 'medium',
        title: `Missing ${cfg.tool} config (${cfg.rel})`,
        detail: `Create ${cfg.rel} to enable ${cfg.tool}.`
      });
    }
  }

  for (const bin of ['git', 'snyk', 'sonar-scanner', 'docker']) {
    const probe = spawnSync(process.platform === 'win32' ? 'where' : 'which', [bin], {
      encoding: 'utf8'
    });
    toolsStatus[`cli:${bin}`] = probe.status === 0 ? 'installed' : 'not-installed';
  }

  const venvPipAudit = path.join(ROOT, '.venv', 'Scripts', 'pip-audit.exe');
  const pythonExe = path.join(ROOT, '.venv', 'Scripts', 'python.exe');
  if (fs.existsSync(venvPipAudit)) {
    const pa = spawnSync(venvPipAudit, ['-r', path.join(ROOT, 'requirements.txt'), '--format', 'json'], {
      cwd: ROOT,
      encoding: 'utf8',
      maxBuffer: 10 * 1024 * 1024
    });
    toolsStatus['cli:pip-audit'] = 'installed';
    try {
      const parsed = JSON.parse(pa.stdout || '{}');
      for (const dep of parsed.dependencies || []) {
        for (const v of dep.vulns || []) {
          addFinding(findings, {
            category: 'pip-audit',
            severity: 'high',
            file: path.join(ROOT, 'requirements.txt'),
            title: `Vulnerable Python package: ${dep.name}==${dep.version} (${v.id})`,
            detail: v.description || `Fix versions: ${(v.fix_versions || []).join(', ') || 'check advisory'}`
          });
        }
      }
    } catch {
      // Ignore parse failure if pip-audit ran offline or formatted text
    }
  } else {
    toolsStatus['cli:pip-audit'] = fs.existsSync(pythonExe) ? 'not-installed (install via .venv\\Scripts\\pip.exe install pip-audit)' : 'no-venv';
  }

  return toolsStatus;
}

function main() {
  const { failOn, jsonOnly } = parseArgs(process.argv.slice(2));
  const findings = [];

  const sourceFiles = collectSourceFiles();
  const npmSummary = runNpmAudit(findings);
  checkElectronConfig(findings);
  scanStaticPatterns(sourceFiles, findings);
  const toolsStatus = checkHygieneAndTools(findings);

  const counts = { critical: 0, high: 0, medium: 0, low: 0, info: 0 };
  for (const f of findings) {
    counts[f.severity] = (counts[f.severity] || 0) + 1;
  }

  const report = {
    generatedAt: new Date().toISOString(),
    scannedFiles: sourceFiles.length,
    counts,
    npmAuditMetadata: npmSummary.metadata,
    toolsStatus,
    findings
  };

  const reportsDir = path.join(ROOT, 'reports');
  fs.mkdirSync(reportsDir, { recursive: true });
  const reportPath = path.join(reportsDir, 'security-audit.json');
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), 'utf8');

  if (jsonOnly) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log('=== OD Dub Studio Pro — Automated Security Audit ===');
    console.log(`Scanned Source Files: ${sourceFiles.length}`);
    console.log(`Findings -> critical=${counts.critical}, high=${counts.high}, medium=${counts.medium}, low=${counts.low}, info=${counts.info}`);
    console.log('\n--- Tool & Config Status ---');
    for (const [k, v] of Object.entries(toolsStatus)) {
      console.log(`  ${k}: ${v}`);
    }
    console.log('\n--- Findings ---');
    if (findings.length === 0) {
      console.log('  No issues found.');
    } else {
      for (const f of findings) {
        const loc = f.file ? `${f.file}${f.line ? `:${f.line}` : ''}` : 'project';
        console.log(`  [${f.severity.toUpperCase()}] (${f.category}) ${f.title} @ ${loc}`);
        console.log(`    -> ${f.detail}`);
      }
    }
    console.log(`\nSaved JSON report: ${reportPath}`);
  }

  if (failOn) {
    const minLevel = SEVERITY_ORDER[failOn];
    const blocking = findings.some((f) => SEVERITY_ORDER[f.severity] >= minLevel);
    if (blocking) process.exit(1);
  }
}

main();

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const esbuild = require('esbuild');

const { dedupeKeyList, resolveGroqKeys } = require('../electron/groqClient');
const { StudioStorage } = require('../electron/storage');
const { checkConfiguredProviderKeys } = require('../electron/translator');
const {
  GeminiRouterManager,
  canonicalizeEmail,
  findDuplicateAccount,
  dedupeSavedAccounts,
  buildCleanPythonEnv,
  stripInspectorNoise
} = require('../electron/geminiRouterManager');

async function testKeyDedupeAndStorage() {
  // 1. dedupeKeyList preserves active key index after stripping earlier duplicate
  const res = dedupeKeyList(['key_a', 'key_a', 'key_b', ' ', 'key_b', 'key_c'], 2);
  assert.deepStrictEqual(res.keys, ['key_a', 'key_b', 'key_c']);
  assert.strictEqual(res.activeIndex, 1, 'Active key_b at index 2 should shift to index 1');
  assert.strictEqual(res.duplicateCount, 2);

  // 2. resolveGroqKeys deduplicates groqKeys and openaiApiKey overlap
  const groqResolved = resolveGroqKeys({
    groqKeys: ['groq_1', 'groq_1', 'groq_2'],
    activeGroqKeyIndex: 2,
    openaiApiUrl: 'https://api.groq.com/openai/v1',
    openaiApiKey: 'groq_2'
  });
  assert.deepStrictEqual(groqResolved, ['groq_1', 'groq_2']);

  // 3. StudioStorage deduplicates on loadSettings and saveSettings
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'od-dub-storage-'));
  try {
    const storage = new StudioStorage(tmpRoot);
    fs.writeFileSync(
      storage.settingsFile,
      JSON.stringify({
        geminiKeys: ['gem_1', 'gem_1', 'gem_2'],
        activeGeminiKeyIndex: 2,
        groqKeys: ['gq_1', 'gq_2', 'gq_1'],
        activeGroqKeyIndex: 1
      }),
      'utf8'
    );
    const raw = storage.loadRawSettings();
    assert.strictEqual(raw.geminiKeys.length, 3);

    const loaded = storage.loadSettings();
    assert.deepStrictEqual(loaded.geminiKeys, ['gem_1', 'gem_2']);
    assert.strictEqual(loaded.activeGeminiKeyIndex, 1);
    assert.deepStrictEqual(loaded.groqKeys, ['gq_1', 'gq_2']);
    assert.strictEqual(loaded.activeGroqKeyIndex, 1);

    const saved = storage.saveSettings({
      geminiKeys: ['gem_1', 'gem_2', 'gem_1', 'gem_3']
    });
    assert.deepStrictEqual(saved.geminiKeys, ['gem_1', 'gem_2', 'gem_3']);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

async function testCheckConfiguredProviderKeysDeduplication() {
  const originalFetch = global.fetch;
  const fetchedUrls = [];
  global.fetch = async (url) => {
    fetchedUrls.push(String(url));
    return {
      ok: true,
      status: 200,
      json: async () => ({ data: [] })
    };
  };

  try {
    const logs = [];
    const res = await checkConfiguredProviderKeys(
      {
        geminiKeys: ['gem_alpha_1111', 'gem_alpha_1111', 'shared_key_9999'],
        groqKeys: ['groq_beta_2222', 'shared_key_9999', 'groq_beta_2222'],
        openaiApiUrl: 'https://api.groq.com/openai/v1',
        openaiApiKey: 'groq_beta_2222'
      },
      { onLog: (lvl, msg) => logs.push(`[${lvl}] ${msg}`) }
    );

    assert.strictEqual(res.geminiKeys.length, 2, 'Duplicate Gemini key should only be probed once');
    assert.strictEqual(res.groqKeys.length, 2, 'Duplicate Groq key should only be probed once');
    assert.strictEqual(res.openaiCompat, null, 'Duplicate Groq key in Other AI API should not be double-probed');
    assert.strictEqual(res.duplicateCount, 4, 'Should report 2 in-pool + 1 cross-pool + 1 openaiCompat duplicate');
    assert(logs.some((l) => l.includes('[Duplicate Check]')));
    assert.strictEqual(fetchedUrls.length, 4);
  } finally {
    global.fetch = originalFetch;
  }
}

async function testRouterAccountDeduplication() {
  assert.strictEqual(canonicalizeEmail('John.Doe@Gmail.com'), 'johndoe@gmail.com');
  assert.strictEqual(canonicalizeEmail('john.doe@googlemail.com'), 'johndoe@gmail.com');

  const sample = [
    { email: 'Alice.Smith@gmail.com', google_email: 'alicesmith@gmail.com', psid: 'psid_aaa_12345678901234567890' },
    { email: 'alicesmith@googlemail.com', psid: 'psid_bbb_12345678901234567890' },
    { email: 'WorkLabel', psid: 'psid_aaa_12345678901234567890' },
    { email: 'bob@gmail.com', psid: 'psid_ccc_12345678901234567890' }
  ];
  const { accounts, duplicates } = dedupeSavedAccounts(sample);
  assert.strictEqual(accounts.length, 2);
  assert.strictEqual(duplicates.length, 2);
  assert(findDuplicateAccount(accounts, { email: 'alice.smith@gmail.com' }));
  assert(findDuplicateAccount(accounts, { googleEmail: 'alicesmith@gmail.com' }));
  assert(findDuplicateAccount(accounts, { psid: 'psid_ccc_12345678901234567890' }));
  assert.strictEqual(
    findDuplicateAccount(accounts, { email: 'alice.smith@gmail.com', excludeEmail: 'Alice.Smith@gmail.com' }),
    null
  );

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'od-dub-router-'));
  try {
    fs.mkdirSync(path.join(tmpRoot, 'projects'), { recursive: true });
    fs.writeFileSync(path.join(tmpRoot, 'Gemini_Router.py'), '# stub\n', 'utf8');
    const mgr = new GeminiRouterManager({ appRoot: tmpRoot, onLog: () => {} });
    mgr._depsChecked = { ok: true, pythonExe: 'python', error: '' };
    mgr.writeSavedAccounts([
      { email: 'User.One@gmail.com', psid: 'psid_user_one_12345678901234567890', psidts: '' }
    ]);

    const loginDup = await mgr.loginAccount({ label: 'userone@googlemail.com', mode: 'add', port: 19999 });
    assert.strictEqual(loginDup.ok, false);
    assert.strictEqual(loginDup.duplicate, true);
    assert.strictEqual(loginDup.existingEmail, 'User.One@gmail.com');

    const cookieDupEmail = await mgr.addCookieAccount({
      email: 'user.one@gmail.com',
      psid: 'psid_brand_new_12345678901234567890',
      port: 19999
    });
    assert.strictEqual(cookieDupEmail.ok, false);
    assert.strictEqual(cookieDupEmail.duplicate, true);

    const cookieDupPsid = await mgr.addCookieAccount({
      email: 'completely.different@gmail.com',
      psid: 'psid_user_one_12345678901234567890',
      port: 19999
    });
    assert.strictEqual(cookieDupPsid.ok, false);
    assert.strictEqual(cookieDupPsid.duplicate, true);
    assert.strictEqual(cookieDupPsid.reason, 'psid');
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

async function testFrontendHelpers() {
  const srcPath = path.resolve(__dirname, '../src/utils/accountErrors.js');
  const transformed = esbuild.transformSync(fs.readFileSync(srcPath, 'utf8'), {
    loader: 'js',
    format: 'cjs'
  });
  const tmpModDir = fs.mkdtempSync(path.join(os.tmpdir(), 'od-dub-fe-'));
  const tmpModFile = path.join(tmpModDir, 'accountErrors.cjs');
  try {
    fs.writeFileSync(tmpModFile, transformed.code, 'utf8');
    const mod = require(tmpModFile);
    const analysis = mod.analyzeAndMergeKeyPool(
      ['key_existing_1111'],
      'key_existing_1111\nkey_new_2222\nkey_new_2222\nkey_other_3333',
      { otherPools: [{ label: 'Groq API', keys: ['key_other_3333'] }] }
    );
    assert.deepStrictEqual(analysis.merged, ['key_existing_1111', 'key_new_2222']);
    assert.deepStrictEqual(analysis.added, ['key_new_2222']);
    assert.strictEqual(analysis.duplicatesExisting.length, 1);
    assert.strictEqual(analysis.duplicatesInInput.length, 1);
    assert.strictEqual(analysis.duplicatesCrossPool.length, 1);
    assert.strictEqual(analysis.hasDuplicates, true);

    const msg = mod.formatKeyDuplicateMessage(analysis, 'Gemini API');
    assert(msg.includes('២ដង'));
    assert(msg.includes('Gemini API #1'));
    assert(msg.includes('Groq API'));

    const dupRouter = mod.findDuplicateRouterAccount(
      [{ email: 'Test.Acc@gmail.com', google_email: 'testacc@gmail.com' }],
      'testacc@googlemail.com'
    );
    assert(dupRouter && dupRouter.slot === 1);
    const routerMsg = mod.formatRouterDuplicateText({
      existingEmail: dupRouter.account.email,
      reason: 'email',
      slot: dupRouter.slot
    });
    assert(routerMsg.includes('២ដង'));
  } finally {
    fs.rmSync(tmpModDir, { recursive: true, force: true });
  }
}

async function testInspectorEnvAndNoiseCleanup() {
  const prevNodeOpts = process.env.NODE_OPTIONS;
  const prevVscodeOpts = process.env.VSCODE_INSPECTOR_OPTIONS;
  process.env.NODE_OPTIONS = '--require /fake/bootloader.js';
  process.env.VSCODE_INSPECTOR_OPTIONS = '{"inspectorIpc":"\\\\.\\pipe\\test"}';
  try {
    const cleanEnv = buildCleanPythonEnv({ CUSTOM_FLAG: '1' });
    assert.strictEqual(cleanEnv.NODE_OPTIONS, undefined);
    assert.strictEqual(cleanEnv.VSCODE_INSPECTOR_OPTIONS, undefined);
    assert.strictEqual(cleanEnv.ELECTRON_RUN_AS_NODE, undefined);
    assert.strictEqual(cleanEnv.CUSTOM_FLAG, '1');
  } finally {
    if (prevNodeOpts === undefined) delete process.env.NODE_OPTIONS;
    else process.env.NODE_OPTIONS = prevNodeOpts;
    if (prevVscodeOpts === undefined) delete process.env.VSCODE_INSPECTOR_OPTIONS;
    else process.env.VSCODE_INSPECTOR_OPTIONS = prevVscodeOpts;
  }

  const noisy = 'Debugger attached.\nWaiting for the debugger to disconnect...\nFor help, see: https://nodejs.org/en/docs/inspector\n';
  assert.strictEqual(stripInspectorNoise(noisy), '');
  assert.strictEqual(stripInspectorNoise(`${noisy}Real Python traceback line`), 'Real Python traceback line');
}

async function main() {
  await testKeyDedupeAndStorage();
  await testCheckConfiguredProviderKeysDeduplication();
  await testRouterAccountDeduplication();
  await testFrontendHelpers();
  await testInspectorEnvAndNoiseCleanup();
  console.log('ALL DUPLICATE GUARD TESTS PASSED!');
}

main().catch((err) => {
  console.error('DUPLICATE GUARD TEST FAILED:', err);
  process.exit(1);
});

const assert = require('assert');
const http = require('http');
const { translateWithGeminiKeyRotation } = require('../electron/translator');

async function testGeminiQuotaAutoSwitch() {
  const calls = [];
  const originalFetch = global.fetch;

  // Mock fetch to simulate Key #1 hitting 429 Quota Exceeded and Key #2 succeeding
  global.fetch = async (url, init) => {
    const u = new URL(url);
    const key = u.searchParams.get('key');
    calls.push(key);

    if (key === 'KEY_QUOTA_1') {
      return {
        ok: false,
        status: 429,
        text: async () => JSON.stringify({
          error: { code: 429, message: 'Quota exceeded for quota metric', status: 'RESOURCE_EXHAUSTED' }
        })
      };
    }

    if (key === 'KEY_NO_FREE_TIER_403') {
      return {
        ok: false,
        status: 403,
        text: async () => JSON.stringify({
          error: {
            code: 403,
            message: 'The Gemini API free tier is not available for this project.',
            status: 'PERMISSION_DENIED'
          }
        })
      };
    }

    if (key === 'KEY_OK_2') {
      const body = JSON.parse(init.body);
      const inputItems = JSON.parse(body.contents[0].parts[0].text);
      const translated = inputItems.map((it) => ({
        i: it.i,
        km: `ខ្មែរ_${it.i}: សួស្តី`
      }));
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({
          candidates: [{ content: { parts: [{ text: JSON.stringify(translated) }] } }]
        })
      };
    }

    return {
      ok: false,
      status: 400,
      text: async () => JSON.stringify({ error: { message: 'API key not valid' } })
    };
  };

  try {
    const statuses = [];
    const logs = [];
    const res = await translateWithGeminiKeyRotation(
      [
        { id: '1', start: 0, end: 1.5, text: '你好', kmText: '' },
        { id: '2', start: 1.5, end: 3.0, text: '谢谢', kmText: '' }
      ],
      {
        geminiModel: 'gemini-2.5-flash',
        geminiKeys: ['KEY_QUOTA_1', 'KEY_OK_2'],
        activeGeminiKeyIndex: 0
      },
      (lvl, msg) => logs.push(`[${lvl}] ${msg}`),
      (st) => statuses.push(st)
    );

    assert.deepStrictEqual(calls, ['KEY_QUOTA_1', 'KEY_OK_2'], 'Expected automatic switch from KEY_QUOTA_1 to KEY_OK_2');
    assert.strictEqual(res.activeKeyIndex, 1, 'Active key index must advance to 1');
    assert.strictEqual(res.lines[0].kmText, 'ខ្មែរ_0: សួស្តី');
    assert.strictEqual(res.lines[1].kmText, 'ខ្មែរ_1: សួស្តី');
    assert(statuses.some((s) => s.key === 'KEY_QUOTA_1' && s.status === 'quota_exhausted'), 'Expected quota_exhausted event');
    assert(statuses.some((s) => s.key === 'KEY_OK_2' && s.status === 'active'), 'Expected active event on Key #2');

    // Verify 403 project free-tier unavailable rotates to KEY_OK_2
    calls.length = 0;
    const statuses403 = [];
    const res403 = await translateWithGeminiKeyRotation(
      [{ id: '1', start: 0, end: 1.5, text: '你好', kmText: '' }],
      { geminiModel: 'gemini-2.5-flash', geminiKeys: ['KEY_NO_FREE_TIER_403', 'KEY_OK_2'], activeGeminiKeyIndex: 0 },
      () => {},
      (st) => statuses403.push(st)
    );
    assert.deepStrictEqual(calls, ['KEY_NO_FREE_TIER_403', 'KEY_OK_2'], 'Expected rotation on 403 project restriction');
    assert.strictEqual(res403.activeKeyIndex, 1, 'Active key index must advance to 1 after 403');
    assert(statuses403.some((s) => s.key === 'KEY_NO_FREE_TIER_403' && s.status === 'invalid'), 'Expected invalid event on 403 key');

    // Verify exhaustion error when all keys fail quota
    let exhaustedErr = null;
    try {
      await translateWithGeminiKeyRotation(
        [{ id: '1', start: 0, end: 1, text: '你好', kmText: '' }],
        { geminiModel: 'gemini-2.5-flash', geminiKeys: ['KEY_QUOTA_1', 'KEY_BAD_3'], activeGeminiKeyIndex: 0 },
        () => {},
        () => {}
      );
    } catch (e) {
      exhaustedErr = e;
    }
    assert(exhaustedErr && exhaustedErr.message.includes('All 2 Gemini API Key(s) exhausted'), 'Expected clean error when all keys fail');
    assert(exhaustedErr.message.includes('API key not valid'), 'Expected last key error reason to be preserved');

    console.log('GEMINI MULTI-KEY QUOTA ROTATION TEST PASSED!');
  } finally {
    global.fetch = originalFetch;
  }
}

testGeminiQuotaAutoSwitch().catch((err) => {
  console.error('GEMINI TEST FAILED:', err);
  process.exit(1);
});

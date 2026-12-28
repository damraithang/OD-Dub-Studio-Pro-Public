const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const {
  translateWithAutoFallback,
  translateWithGroqKeyRotation,
  shouldSkipCueTranslation,
  hasForeignScriptLeak,
  hasRepetitionLoop,
  sanitizeKhmerText
} = require('../electron/translator');
const { runLocalTranscript, alignGroqSegmentsWithWords, isWhisperHallucinationText } = require('../electron/asrRunner');
const { detectAudioGendersForCues } = require('../electron/genderDetector');
const { getFFmpegPath } = require('../electron/ffprobe');

async function testFallbackChain() {
  const originalFetch = global.fetch;

  try {
    assert.strictEqual(shouldSkipCueTranslation('。'), true);
    assert.strictEqual(shouldSkipCueTranslation('   '), true);
    assert.strictEqual(shouldSkipCueTranslation('សួស្តី'), true);
    assert.strictEqual(shouldSkipCueTranslation('你好'), false);

    assert.strictEqual(hasForeignScriptLeak('នេះជាលូឆ्वानនៃបន្ទប់ 504'), true);
    assert.strictEqual(hasForeignScriptLeak('អត់អីទេ 居然ទាយត្រូវ'), true);
    assert.strictEqual(hasForeignScriptLeak('នេះពិតជាលូឈួនពីបន្ទប់ 504 មែនទេ?'), false);
    assert.strictEqual(sanitizeKhmerText('អត់អីទេ 居然ទាយត្រូវ។'), 'អត់អីទេ ទាយត្រូវ។');
    assert.strictEqual(hasRepetitionLoop('តើ បង ហ៊ូ ហ៊ូ ហ៊ូ ហ៊ូ ហ៊ូ ហ៊ូ'), true);
    assert.strictEqual(sanitizeKhmerText('តើ បង ហ៊ូ ហ៊ូ ហ៊ូ ហ៊ូ ហ៊ូ ហ៊ូ'), 'តើ បង ហ៊ូ');
    assert.strictEqual(sanitizeKhmerText('សៀហ្វេង、 កុំអី'), 'សៀហ្វេង, កុំអី');
    assert.strictEqual(isWhisperHallucinationText('并保留标点符号。'), true);
    assert.strictEqual(isWhisperHallucinationText('请不吝点赞 订阅'), true);
    assert.strictEqual(isWhisperHallucinationText('明镜与点点栏目'), true);
    assert.strictEqual(isWhisperHallucinationText('我还是琅琊王氏的人'), false);

    // Case 1: Gemini 403 -> Groq Multi-Key Rotation (Key 1 -> 429, Key 2 -> 200 with <think> block)
    const groqAuthCalls = [];
    global.fetch = async (url, init) => {
      if (String(url).includes('generativelanguage.googleapis.com')) {
        return {
          ok: false,
          status: 403,
          text: async () => JSON.stringify({ error: { message: 'The Gemini API free tier is not available for this project.' } })
        };
      }
      if (String(url).includes('api.groq.com/openai/v1/chat/completions')) {
        const auth = init?.headers?.Authorization || '';
        groqAuthCalls.push(auth);
        if (auth.includes('GROQ_QUOTA_1')) {
          return {
            ok: false,
            status: 429,
            text: async () => JSON.stringify({ error: { message: 'Rate limit exceeded' } })
          };
        }
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({
            choices: [
              {
                message: {
                  content: `<think>reasoning</think>\n${JSON.stringify([
                    { i: 0, gender: 'Female', km: 'សួស្តីចាស' },
                    { i: 1, gender: 'Male', km: '。' }
                  ])}`
                }
              }
            ]
          })
        };
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const groqStatuses = [];
    const res1 = await translateWithAutoFallback(
      [
        { id: '1', start: 0, end: 1, text: '你好', kmText: '' },
        { id: '2', start: 1, end: 2, text: '。', kmText: '' }
      ],
      {
        translateMode: 'auto',
        geminiKeys: ['KEY_403'],
        geminiModel: 'gemini-2.5-flash',
        groqKeys: ['gsk_GROQ_QUOTA_1', 'gsk_GROQ_OK_2'],
        activeGroqKeyIndex: 0,
        groqModel: 'qwen/qwen3-32b'
      },
      () => {},
      null,
      {
        appRoot: path.resolve(__dirname, '..'),
        tempDir: path.resolve(__dirname, '..', 'temp'),
        onGroqKeyStatus: (st) => groqStatuses.push(st)
      }
    );

    assert.strictEqual(res1.provider, 'groq');
    assert.strictEqual(res1.activeGroqKeyIndex, 1);
    assert.strictEqual(res1.lines[0].kmText, 'សួស្តីចាស');
    assert.strictEqual(res1.lines[0].speakerGender, 'Female');
    assert.strictEqual(res1.lines[1].kmText, '。');
    assert.strictEqual(res1.lines[1].speakerGender, 'Unknown');
    assert.strictEqual(res1.genderSummary.femaleCount, 1);
    assert.strictEqual(res1.genderSummary.maleCount, 0);
    assert.strictEqual(groqAuthCalls.length, 2);
    assert(groqStatuses.some((s) => s.key === 'gsk_GROQ_QUOTA_1' && s.status === 'quota_exhausted'));

    // Case 1b: Dead Groq model -> auto-discover live chat model and retry
    global.fetch = async (url, init) => {
      if (String(url).includes('api.groq.com/openai/v1/models')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: [
              { id: 'whisper-large-v3', active: true },
              { id: 'openai/gpt-oss-120b', active: true }
            ]
          })
        };
      }
      if (String(url).includes('api.groq.com/openai/v1/chat/completions')) {
        const body = JSON.parse(init.body);
        if (body.model === 'custom-retired-model') {
          return {
            ok: false,
            status: 404,
            text: async () => JSON.stringify({ error: { message: 'The model `custom-retired-model` does not exist' } })
          };
        }
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({
            choices: [{ message: { content: JSON.stringify([{ i: 0, gender: 'Male', km: 'សួស្តីបាទ' }]) } }]
          })
        };
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const res1b = await translateWithGroqKeyRotation(
      [{ id: '1', start: 0, end: 1, text: '你好', kmText: '' }],
      { groqKeys: ['gsk_LIVE'], groqModel: 'custom-retired-model' }
    );
    assert.strictEqual(res1b.resolvedGroqModel, 'openai/gpt-oss-120b');
    assert.strictEqual(res1b.lines[0].kmText, 'សួស្តីបាទ');

    // Case 2: Gemini 403 -> Pollinations fallback (and Quality Guard repair of leaked line)
    let pollinationsCall = 0;
    global.fetch = async (url) => {
      if (String(url).includes('generativelanguage.googleapis.com')) {
        return {
          ok: false,
          status: 403,
          text: async () => JSON.stringify({ error: { message: 'The Gemini API free tier is not available for this project.' } })
        };
      }
      if (String(url).includes('text.pollinations.ai')) {
        pollinationsCall++;
        if (pollinationsCall === 1) {
          return {
            ok: true,
            status: 200,
            text: async () => JSON.stringify({
              items: [
                { i: 0, km: 'នេះនៅតែជាលូឈួន 居然មែនទេ?' },
                { i: 1, km: '。' }
              ]
            })
          };
        }
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({
            items: [{ i: 0, km: 'នេះនៅតែជាលូឈួនពិតមែនទេ?' }]
          })
        };
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const res2 = await translateWithAutoFallback(
      [
        { id: '1', start: 0, end: 1, text: '这还是陆川吗？', kmText: '' },
        { id: '2', start: 1, end: 2, text: '。', kmText: '' }
      ],
      {
        translateMode: 'auto',
        geminiKeys: ['KEY_403'],
        geminiModel: 'gemini-2.5-flash'
      },
      () => {},
      null,
      { appRoot: path.resolve(__dirname, '..', 'temp', 'no_nllb_here'), tempDir: path.resolve(__dirname, '..', 'temp') }
    );

    assert.strictEqual(res2.provider, 'pollinations');
    assert.strictEqual(res2.lines[0].kmText, 'នេះនៅតែជាលូឈួនពិតមែនទេ?');
    assert.strictEqual(hasForeignScriptLeak(res2.lines[0].kmText), false);
    assert.strictEqual(res2.lines[1].kmText, '。');

    // Case 2b: Gemini Router (Local Web Pool • No API Key) with Quality Guard repair
    let routerCalls = 0;
    global.fetch = async (url, init) => {
      if (String(url).includes('127.0.0.1:8123/v1/chat/completions')) {
        routerCalls++;
        const body = JSON.parse(init.body);
        assert.strictEqual(body.model, 'gemini-3-flash');
        assert(!init.headers.Authorization, 'Gemini Router must not require Authorization API key');
        if (routerCalls === 1) {
          return {
            ok: true,
            status: 200,
            text: async () => JSON.stringify({
              choices: [
                {
                  message: {
                    content: JSON.stringify([
                      { i: 0, gender: 'Female', km: 'បងប្រុស 居然មកដល់ហើយមែនទេ?' },
                      { i: 1, gender: 'Male', km: '。' }
                    ])
                  }
                }
              ]
            })
          };
        }
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify([{ i: 0, gender: 'Female', km: 'បងប្រុសពិតជាមកដល់ហើយមែនទេ?' }])
                }
              }
            ]
          })
        };
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const resRouter = await translateWithAutoFallback(
      [
        { id: '1', start: 0, end: 1.5, text: '哥哥你真的来了吗？', kmText: '' },
        { id: '2', start: 1.5, end: 2.5, text: '。', kmText: '' }
      ],
      {
        translateMode: 'gemini-router',
        geminiRouterModel: 'gemini-3-flash',
        geminiRouterPort: 8123
      },
      () => {},
      null,
      { appRoot: path.resolve(__dirname, '..'), tempDir: path.resolve(__dirname, '..', 'temp') }
    );
    assert.strictEqual(resRouter.provider, 'gemini-router');
    assert.strictEqual(resRouter.lines[0].kmText, 'បងប្រុសពិតជាមកដល់ហើយមែនទេ?');
    assert.strictEqual(resRouter.lines[0].speakerGender, 'Female');
    assert.strictEqual(resRouter.lines[1].kmText, '。');
    assert.strictEqual(routerCalls, 2);

    // Case 3: Groq Whisper Speech-to-Text (whisper-large-v3 & whisper-large-v3-turbo)
    const tmpTestDir = path.resolve(__dirname, '..', 'temp', 'test_groq_stt');
    fs.mkdirSync(tmpTestDir, { recursive: true });
    const sampleWav = path.join(tmpTestDir, 'sample.wav');
    execFileSync(getFFmpegPath(), [
      '-y', '-f', 'lavfi', '-i', 'anullsrc=r=16000:cl=mono', '-t', '1.0', sampleWav
    ], { windowsHide: true, stdio: 'ignore' });

    const seenModels = [];
    global.fetch = async (url, init) => {
      assert(String(url).includes('api.groq.com/openai/v1/audio/transcriptions'));
      assert.strictEqual(init.body.get('prompt'), null, 'Groq Whisper must not inject imperative prompt text');
      const modelVal = init.body.get('model');
      seenModels.push(modelVal);
      const auth = init.headers.Authorization;
      if (auth.includes('GROQ_BAD')) {
        return {
          ok: false,
          status: 401,
          text: async () => JSON.stringify({ error: { message: 'Invalid API key' } })
        };
      }
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({
          segments: [
            { start: 0.1, end: 0.9, text: modelVal === 'whisper-large-v3-turbo' ? '测试Turbo' : '测试V3' }
          ]
        })
      };
    };

    try {
      const sttV3 = await runLocalTranscript({
        appRoot: path.resolve(__dirname, '..'),
        video: { id: 'test_groq_v3', filePath: sampleWav },
        modelId: 'groq-whisper-large-v3',
        tempDir: tmpTestDir,
        settings: { groqKeys: ['gsk_GROQ_BAD', 'gsk_GROQ_GOOD'], activeGroqKeyIndex: 0 }
      });
      assert.strictEqual(sttV3.device, 'groq-cloud');
      assert.strictEqual(sttV3.activeGroqKeyIndex, 1);
      assert.strictEqual(sttV3.cues[0].text, '测试V3');

      const sttTurbo = await runLocalTranscript({
        appRoot: path.resolve(__dirname, '..'),
        video: { id: 'test_groq_turbo', filePath: sampleWav },
        modelId: 'groq-whisper-large-v3-turbo',
        tempDir: tmpTestDir,
        settings: { groqKeys: ['gsk_GROQ_GOOD'], activeGroqKeyIndex: 0 }
      });
      assert.strictEqual(sttTurbo.cues[0].text, '测试Turbo');
      assert.deepStrictEqual(seenModels, ['whisper-large-v3', 'whisper-large-v3', 'whisper-large-v3-turbo']);

      // Case 4: Acoustic + lexical gender detection with synthetic male/female sine waves
      const maleWav = path.join(tmpTestDir, 'male_120hz.wav');
      const femaleWav = path.join(tmpTestDir, 'female_230hz.wav');
      execFileSync(getFFmpegPath(), [
        '-y', '-f', 'lavfi', '-i', 'sine=frequency=120:sample_rate=16000:duration=1.2', maleWav
      ], { windowsHide: true, stdio: 'ignore' });
      execFileSync(getFFmpegPath(), [
        '-y', '-f', 'lavfi', '-i', 'sine=frequency=230:sample_rate=16000:duration=1.2', femaleWav
      ], { windowsHide: true, stdio: 'ignore' });

      const maleRes = await detectAudioGendersForCues(
        [{ start: 0, end: 1.0, text: '好久不见' }],
        {
          video: { id: 'gender_m', filePath: maleWav, hasAudio: true },
          appRoot: path.resolve(__dirname, '..'),
          tempDir: tmpTestDir
        }
      );
      const femaleRes = await detectAudioGendersForCues(
        [{ start: 0, end: 1.0, text: '好久不见' }],
        {
          video: { id: 'gender_f', filePath: femaleWav, hasAudio: true },
          appRoot: path.resolve(__dirname, '..'),
          tempDir: tmpTestDir
        }
      );
      assert.strictEqual(maleRes[0].gender, 'Male');
      assert.strictEqual(femaleRes[0].gender, 'Female');

      // Case 5: Groq Whisper word-level alignment clamps leading/trailing silence stretch
      const aligned = alignGroqSegmentsWithWords(
        [
          { start: 0, end: 5.58, text: '小川' },
          { start: 5.58, end: 15.16, text: '慢点折腾' }
        ],
        [
          { word: '小', start: 4.86, end: 5.16 },
          { word: '川', start: 5.16, end: 5.52 },
          { word: '慢', start: 5.1, end: 14.08 },
          { word: '点', start: 14.08, end: 14.46 },
          { word: '折', start: 14.46, end: 14.9 },
          { word: '腾', start: 14.9, end: 15.08 }
        ],
        0
      );
      assert(aligned[0].start >= 4.7 && aligned[0].start <= 5.0, `Expected cue 0 start ~4.86, got ${aligned[0].start}`);
      assert(aligned[1].start >= 13.3 && aligned[1].start <= 14.0, `Expected cue 1 start ~13.53, got ${aligned[1].start}`);

      // Case 6: Whisper hallucination & no_speech_prob segment filtering
      const filtered = alignGroqSegmentsWithWords(
        [
          { start: 0.1, end: 1.5, text: '我还是琅琊王氏的人' },
          { start: 2.0, end: 3.5, text: '并保留标点符号。' },
          { start: 4.0, end: 6.0, text: '请不吝点赞 订阅' },
          { start: 6.5, end: 8.0, text: '明镜与点点栏目' },
          { start: 8.5, end: 9.5, text: '噪声', no_speech_prob: 0.92, avg_logprob: -1.3 }
        ],
        [],
        0
      );
      assert.strictEqual(filtered.length, 1);
      assert.strictEqual(filtered[0].text, '我还是琅琊王氏的人');

      // Case 7: Vision Hardsub Storyboard extraction + multimodal Gemini Router payload + zh correction
      const sampleVideo = path.join(tmpTestDir, 'sample_vis.mp4');
      execFileSync(getFFmpegPath(), [
        '-y', '-f', 'lavfi', '-i', 'testsrc=duration=1.5:size=640x360:rate=15',
        '-c:v', 'libx264', '-pix_fmt', 'yuv420p', sampleVideo
      ], { windowsHide: true, stdio: 'ignore' });

      let seenImagePart = false;
      global.fetch = async (url, init) => {
        if (String(url).includes('127.0.0.1:8124/v1/chat/completions')) {
          const body = JSON.parse(init.body);
          assert.strictEqual(body.model, 'gemini-3-pro');
          const userContent = body.messages?.[1]?.content;
          if (Array.isArray(userContent)) {
            seenImagePart = userContent.some(
              (p) => p?.type === 'image_url' && String(p?.image_url?.url || '').startsWith('data:image/jpeg;base64,')
            );
          }
          return {
            ok: true,
            status: 200,
            text: async () => JSON.stringify({
              choices: [
                {
                  message: {
                    content: JSON.stringify([
                      { i: 0, zh: '这可是陈郡谢氏啊', gender: 'Male', km: 'នេះជាត្រកូលសៀនៅឈិនជីងណា៎ព្រះអង្គ។' }
                    ])
                  }
                }
              ]
            })
          };
        }
        throw new Error(`Unexpected URL: ${url}`);
      };

      const resVis = await translateWithAutoFallback(
        [{ id: 'v1', start: 0.2, end: 1.2, text: '这可是陈俊谢氏啊', kmText: '' }],
        {
          translateMode: 'gemini-router',
          geminiRouterModel: 'gemini-3-pro',
          geminiRouterPort: 8124,
          visionHardsubVerify: true
        },
        () => {},
        null,
        {
          appRoot: path.resolve(__dirname, '..'),
          tempDir: tmpTestDir,
          video: { id: 'vis1', filePath: sampleVideo }
        }
      );
      assert.strictEqual(seenImagePart, true, 'Expected Vision storyboard image_url part sent to Gemini Router');
      assert.strictEqual(resVis.lines[0].text, '这可是陈郡谢氏啊', 'Expected Vision-verified Chinese correction');
      assert.strictEqual(resVis.lines[0].kmText, 'នេះជាត្រកូលសៀនៅឈិនជីងណា៎ព្រះអង្គ។');
    } finally {
      fs.rmSync(tmpTestDir, { recursive: true, force: true });
    }

    console.log('FALLBACK TRANSLATION & GROQ STT SUITE PASSED!');
  } finally {
    global.fetch = originalFetch;
  }
}

testFallbackChain().catch((err) => {
  console.error('FALLBACK TEST FAILED:', err);
  process.exit(1);
});

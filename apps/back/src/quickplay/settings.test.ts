import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { sessionConfigSchema } from 'game-core';
import { quickSpecs } from 'lobby-core';

/** The settings read the server's environment (the blind test's region), which wants a secret. */
process.env.SECRET ??= 'quick-settings-test-secret-that-is-long-enough';
process.env.NODE_ENV = 'test';

const { quizConfig } = await import('./settings.js');

describe('a quick quiz’s voted time limits', () => {
  it('reads the offered values as seconds', () => {
    const config = quizConfig({ answerTime: '15', revealTime: '3' });
    assert.equal(config.maxAnswerMs, 15_000);
    assert.equal(config.maxRevealMs, 3_000);
  });

  it('plays the rounds’ own times for "normal" and for anything not offered', () => {
    for (const value of ['normal', '2', '600', 'abc', '']) {
      const config = quizConfig({ answerTime: value, revealTime: value });
      assert.equal(config.maxAnswerMs, null, value);
      assert.equal(config.maxRevealMs, null, value);
    }
    assert.equal(quizConfig({}).maxAnswerMs, null);
  });

  it('turns every choice the lobby offers into a config the schema accepts', () => {
    const specs = quickSpecs('quiz');
    for (const key of ['answerTime', 'revealTime']) {
      const spec = specs.find((candidate) => candidate.key === key);
      assert.ok(spec, key);
      assert.equal(spec.roll, false, `${key} must never be rolled`);
      for (const choice of spec.choices) {
        const config = quizConfig({ [key]: choice.value });
        assert.ok(sessionConfigSchema.safeParse(config).success, `${key}=${choice.value}`);
        if (choice.value !== spec.fallback) {
          assert.notEqual(key === 'answerTime' ? config.maxAnswerMs : config.maxRevealMs, null, choice.value);
        }
      }
    }
  });
});

import { ANSWER_LIMIT_CHOICES_MS, REVEAL_LIMIT_CHOICES_MS } from 'game-core';
import { msg } from 'i18n';

import { useT } from '../i18n/locale-context';
import { Field, Select } from './index';

/** The Select's value for "no limit": Radix wants a string, and '' means "nothing selected". */
const NONE = 'none';

/**
 * The room's limits on each round's guess and reveal time, asked the same way on
 * the launch form and in the lobby.
 *
 * One component for both because the host meets the question twice, once while
 * setting the game up and once while watching the phones arrive, and an answer
 * given in one place has to read the same in the other. Only shorter: see
 * `SessionConfig.maxAnswerMs`.
 */
export function TimingLimits({
  maxAnswerMs,
  maxRevealMs,
  showAnswer = true,
  showReveal = true,
  onChange
}: {
  maxAnswerMs: number | null;
  maxRevealMs: number | null;
  /** False where there is no answer deadline to shorten: an oral game nobody advances. */
  showAnswer?: boolean;
  /** False where the reveal never times out: a game the host advances by hand. */
  showReveal?: boolean;
  onChange: (next: { maxAnswerMs?: number | null; maxRevealMs?: number | null }) => void;
}) {
  const t = useT();

  const options = (choices: readonly number[]) => [
    { value: NONE, label: t(msg('launch.limit.none')) },
    ...choices.map((ms) => ({ value: String(ms), label: t(msg('launch.limit.seconds', { count: ms / 1000 })) }))
  ];
  const read = (value: string) => (value === NONE ? null : Number(value));
  // A value set elsewhere that is not one of the offered ones (an older lobby, a
  // hand-written request) still shows, rather than leaving the trigger blank.
  const withCurrent = (choices: readonly number[], current: number | null) =>
    current === null || choices.includes(current) ? choices : [...choices, current].sort((a, b) => b - a);

  return (
    <>
      {showAnswer && (
        <Field label={t(msg('launch.answerLimit'))} hint={t(msg('launch.answerLimit.hint'))}>
          {({ id, describedBy }) => (
            <Select
              id={id}
              aria-describedby={describedBy}
              value={maxAnswerMs === null ? NONE : String(maxAnswerMs)}
              options={options(withCurrent(ANSWER_LIMIT_CHOICES_MS, maxAnswerMs))}
              onValueChange={(next) => onChange({ maxAnswerMs: read(next) })}
            />
          )}
        </Field>
      )}
      {showReveal && (
        <Field label={t(msg('launch.revealLimit'))} hint={t(msg('launch.revealLimit.hint'))}>
          {({ id, describedBy }) => (
            <Select
              id={id}
              aria-describedby={describedBy}
              value={maxRevealMs === null ? NONE : String(maxRevealMs)}
              options={options(withCurrent(REVEAL_LIMIT_CHOICES_MS, maxRevealMs))}
              onValueChange={(next) => onChange({ maxRevealMs: read(next) })}
            />
          )}
        </Field>
      )}
    </>
  );
}

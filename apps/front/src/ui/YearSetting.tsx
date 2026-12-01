import type { SessionConfig } from 'game-core';
import { msg } from 'i18n';

import { useT } from '../i18n/locale-context';
import { Field, Select } from './index';

type YearMode = SessionConfig['year'];

const MODES: YearMode[] = ['off', 'guess', 'clue'];

/**
 * What a song's year does during the guess, asked the same way on the launch
 * form and in the lobby. See `SessionConfig.year`.
 */
export function YearSetting({ value, onChange }: { value: YearMode; onChange: (next: YearMode) => void }) {
  const t = useT();
  return (
    <Field label={t(msg('launch.year'))} hint={t(msg('launch.year.hint'))}>
      {({ id, describedBy }) => (
        <Select
          id={id}
          aria-describedby={describedBy}
          value={value}
          options={MODES.map((mode) => ({ value: mode, label: t(msg(`launch.year.${mode}`)) }))}
          onValueChange={(next) => onChange(MODES.find((mode) => mode === next) ?? 'off')}
        />
      )}
    </Field>
  );
}

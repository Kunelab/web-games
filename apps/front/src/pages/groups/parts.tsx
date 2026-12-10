import { msg, type MsgKey } from 'i18n';
import { useState } from 'react';
import { Link } from 'react-router';

import { api, type Activity, type ActivityAnswer, type Illustration } from '../../api/client';
import { useLocale } from '../../i18n/locale-context';
import { Badge } from '../../ui';
import { refusalText, socialChanged, useNow } from './shared';
import { isHappening, whenText } from './time';

/**
 * An activity's picture: a YouTube thumbnail or the image itself on a card,
 * the video itself on the activity's page. Shown from where it lives, never
 * through the server, and dropped quietly when the address does not load.
 */
export function IllustrationView({
  illustration,
  title,
  full = false
}: {
  illustration: Illustration | null;
  title: string;
  full?: boolean;
}) {
  const [broken, setBroken] = useState(false);
  if (!illustration || broken) return null;

  if (illustration.kind === 'youtube') {
    if (full) {
      return (
        <div className="act-video">
          <iframe
            src={`https://www.youtube-nocookie.com/embed/${illustration.id}`}
            title={title}
            allow="encrypted-media; picture-in-picture; fullscreen"
            referrerPolicy="strict-origin-when-cross-origin"
            allowFullScreen
          />
        </div>
      );
    }
    return (
      <div className="act-picture act-picture-video">
        <img
          src={`https://i.ytimg.com/vi/${illustration.id}/hqdefault.jpg`}
          alt=""
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setBroken(true)}
        />
        <span className="act-play" aria-hidden="true">
          ▶
        </span>
      </div>
    );
  }

  return (
    <div className={full ? 'act-picture act-picture-full' : 'act-picture'}>
      <img src={illustration.url} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setBroken(true)} />
    </div>
  );
}

const CHOICES: { answer: ActivityAnswer; key: MsgKey }[] = [
  { answer: 'yes', key: 'grp.act.yes' },
  { answer: 'maybe', key: 'grp.act.maybe' },
  { answer: 'no', key: 'grp.act.no' }
];

/**
 * Coming, maybe, can't. Pressing the answer already given takes it back,
 * which is what a pressed button looks like it will do.
 */
export function AnswerButtons({ activity, onChange }: { activity: Activity; onChange: (next: Activity) => void }) {
  const { t } = useLocale();
  const [busy, setBusy] = useState<ActivityAnswer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const now = useNow();
  const over = Date.parse(activity.endsAt) <= now.getTime();
  const full = activity.maxPlaces !== null && activity.counts.yes >= activity.maxPlaces && activity.mine !== 'yes';

  async function choose(answer: ActivityAnswer) {
    setBusy(answer);
    setError(null);
    try {
      onChange(await api.answerActivity(activity.id, activity.mine === answer ? null : answer));
      socialChanged();
    } catch (cause) {
      setError(refusalText(cause, t));
    } finally {
      setBusy(null);
    }
  }

  if (over) return null;

  return (
    <div className="act-answers">
      <div className="act-answer-row" role="group">
        {CHOICES.map(({ answer, key }) => (
          <button
            key={answer}
            type="button"
            className={`act-answer act-answer-${answer}`}
            aria-pressed={activity.mine === answer}
            disabled={busy !== null || (answer === 'yes' && full)}
            title={activity.mine === answer ? t(msg('grp.act.clear')) : undefined}
            onClick={() => void choose(answer)}
          >
            {busy === answer ? <span className="spinner" aria-hidden="true" /> : null}
            {t(msg(key))}
          </button>
        ))}
      </div>
      {error && <p className="field-error">{error}</p>}
    </div>
  );
}

/** Where an activity stands: under way, over, full, or not yet answered. */
export function ActivityBadges({ activity }: { activity: Activity }) {
  const { t } = useLocale();
  const now = useNow();
  const over = Date.parse(activity.endsAt) <= now.getTime();
  const full = activity.maxPlaces !== null && activity.counts.yes >= activity.maxPlaces;
  return (
    <span className="act-badges">
      {over && <Badge>{t(msg('grp.act.over'))}</Badge>}
      {!over && isHappening(activity.startsAt, activity.endsAt, now) && (
        <Badge tone="ok">{t(msg('grp.act.now'))}</Badge>
      )}
      {!over && full && <Badge tone="warn">{t(msg('grp.act.full'))}</Badge>}
      {!over && activity.mine === null && <Badge tone="warn">{t(msg('grp.act.unanswered'))}</Badge>}
    </span>
  );
}

export function CountsLine({ activity }: { activity: Activity }) {
  const { t } = useLocale();
  return (
    <p className="act-meta">
      {t(msg('grp.act.counts', { yes: activity.counts.yes, maybe: activity.counts.maybe }))}
      {activity.maxPlaces !== null &&
        ` · ${t(msg('grp.act.places', { taken: activity.counts.yes, max: activity.maxPlaces }))}`}
    </p>
  );
}

/** One activity in a list: its picture, what and when, and the three answers. */
export function ActivityCard({
  activity,
  showGroup = true,
  withDay = true,
  onChange
}: {
  activity: Activity;
  showGroup?: boolean;
  withDay?: boolean;
  onChange: (next: Activity) => void;
}) {
  const { t, locale } = useLocale();
  return (
    <li className="act-card">
      <IllustrationView illustration={activity.illustration} title={activity.title} />
      <div className="act-body">
        <div className="act-head">
          <Link to={`/activites/${activity.id}`} className="act-title">
            {activity.title}
          </Link>
          <ActivityBadges activity={activity} />
        </div>
        <p className="act-when tabular">{whenText(activity.startsAt, activity.endsAt, locale, withDay)}</p>
        <p className="act-meta">
          {[activity.place, showGroup ? t(msg('grp.act.in', { group: activity.group.name })) : '']
            .filter(Boolean)
            .join(' · ')}
        </p>
        <CountsLine activity={activity} />
        <AnswerButtons activity={activity} onChange={onChange} />
      </div>
    </li>
  );
}

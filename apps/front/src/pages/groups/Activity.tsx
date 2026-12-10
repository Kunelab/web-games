import { msg, type MsgKey } from 'i18n';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';

import { api, type ActivityAnswer } from '../../api/client';
import { useAsync } from '../../hooks/useAsync';
import { useLocale } from '../../i18n/locale-context';
import { Button, Dialog, Loading } from '../../ui';
import { ActivityBadges, AnswerButtons, CountsLine, IllustrationView } from './parts';
import { refusalText, socialChanged } from './shared';
import { whenText } from './time';
import './groups.css';

const LISTS: { answer: ActivityAnswer; key: MsgKey }[] = [
  { answer: 'yes', key: 'grp.act.yesList' },
  { answer: 'maybe', key: 'grp.act.maybeList' },
  { answer: 'no', key: 'grp.act.noList' }
];

/** One activity, whole: its picture or video, the details, and who answered what. */
export default function ActivityPage() {
  const { activityId: param } = useParams();
  const activityId = Number(param);
  const { t, locale } = useLocale();
  const navigate = useNavigate();
  const activity = useAsync(() => api.activity(activityId), [activityId]);
  const [deleting, setDeleting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function remove() {
    if (!activity.data) return;
    setBusy(true);
    try {
      await api.deleteActivity(activityId);
      socialChanged();
      void navigate(`/groupes/${activity.data.group.id}`);
    } catch (cause) {
      setError(refusalText(cause, t));
      setDeleting(false);
    } finally {
      setBusy(false);
    }
  }

  if (activity.loading && !activity.data) return <Loading />;
  if (activity.error || !activity.data) {
    return (
      <>
        <Link to="/groupes" className="backlink">
          {t(msg('grp.back'))}
        </Link>
        <p className="field-error">{t(msg('grp.err.notFound'))}</p>
      </>
    );
  }

  const data = activity.data;

  return (
    <>
      <Link to={`/groupes/${data.group.id}`} className="backlink">
        {t(msg('grp.act.backTo', { group: data.group.name }))}
      </Link>

      <div className="page-head">
        <div>
          <h1 className="page-title">{data.title}</h1>
          <p className="page-sub tabular">{whenText(data.startsAt, data.endsAt, locale)}</p>
        </div>
        {data.canEdit && (
          <div className="page-actions">
            <Button variant="secondary" onClick={() => void navigate(`/activites/${data.id}/modifier`)}>
              {t(msg('grp.act.edit'))}
            </Button>
            <Button variant="ghost" onClick={() => setDeleting(true)}>
              {t(msg('grp.act.delete'))}
            </Button>
          </div>
        )}
      </div>

      {error && <p className="field-error">{error}</p>}

      <div className="act-page">
        <div className="act-page-main">
          <IllustrationView illustration={data.illustration} title={data.title} full />
          {data.illustration?.kind === 'youtube' && (
            <a
              className="act-meta"
              href={`https://www.youtube.com/watch?v=${data.illustration.id}`}
              target="_blank"
              rel="noreferrer"
            >
              {t(msg('grp.act.watch'))}
            </a>
          )}
          {data.place && (
            <p className="act-place">
              <strong>{t(msg('grp.act.place'))}</strong> {data.place}
            </p>
          )}
          {data.description && <p className="grp-pre">{data.description}</p>}
          <p className="act-meta">{t(msg('grp.act.by', { login: data.author.login }))}</p>
        </div>

        <aside className="grp-side">
          <ActivityBadges activity={data} />
          <CountsLine activity={data} />
          <AnswerButtons activity={data} onChange={(next) => activity.set(next)} />
          {LISTS.map(({ answer, key }) => (
            <div key={answer} className="act-who">
              <h2 className="grp-subtitle">
                {t(msg(key))} <span className="grp-quiet tabular">{data.counts[answer]}</span>
              </h2>
              {(data.answers?.[answer] ?? []).length === 0 ? (
                <p className="grp-quiet">{t(msg('grp.act.nobody'))}</p>
              ) : (
                <ul className="act-who-list">
                  {(data.answers?.[answer] ?? []).map((person) => (
                    <li key={person.id}>{person.login}</li>
                  ))}
                </ul>
              )}
            </div>
          ))}
        </aside>
      </div>

      <Dialog
        open={deleting}
        onOpenChange={setDeleting}
        title={t(msg('grp.act.deleteTitle'))}
        description={t(msg('grp.act.deleteDesc', { title: data.title }))}
        actions={
          <>
            <Button variant="ghost" onClick={() => setDeleting(false)}>
              {t(msg('grp.cancel'))}
            </Button>
            <Button variant="danger" busy={busy} onClick={() => void remove()}>
              {t(msg('grp.act.delete'))}
            </Button>
          </>
        }
      />
    </>
  );
}

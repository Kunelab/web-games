import { msg } from 'i18n';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';

import { api, type Activity, type Illustration } from '../../api/client';
import { useLocale } from '../../i18n/locale-context';
import { Button, Field, Input, Loading, Switch, Textarea } from '../../ui';
import { IllustrationView } from './parts';
import { refusalText, socialChanged } from './shared';
import { fromLocalInput, nextEvening, shiftEnd, toLocalInput } from './time';
import './groups.css';

interface Draft {
  title: string;
  description: string;
  place: string;
  starts: string;
  ends: string;
  mediaUrl: string;
  limited: boolean;
  places: string;
}

function draftOf(activity: Activity): Draft {
  return {
    title: activity.title,
    description: activity.description,
    place: activity.place,
    starts: toLocalInput(activity.startsAt),
    ends: toLocalInput(activity.endsAt),
    mediaUrl: activity.mediaUrl,
    limited: activity.maxPlaces !== null,
    places: String(activity.maxPlaces ?? 6)
  };
}

const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;

/**
 * What the link will show, read the way the server reads it, so the preview
 * is the picture the card will have. The server decides in the end.
 */
function previewOf(link: string): Illustration | null {
  let url: URL;
  try {
    url = new URL(link.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (/(^|\.)youtube(-nocookie)?\.com$|^youtu\.be$/.test(url.hostname)) {
    const id = url.searchParams.get('v') ?? url.pathname.split('/').filter(Boolean).pop() ?? '';
    return YOUTUBE_ID.test(id) ? { kind: 'youtube', id } : null;
  }
  return { kind: 'image', url: url.href };
}

/**
 * A new activity for a group (`/groupes/:id/nouvelle-activite`), or one to
 * change (`/activites/:id/modifier`).
 */
export default function ActivityEditor() {
  const params = useParams();
  const editing = params.activityId ? Number(params.activityId) : null;
  const groupParam = params.id ? Number(params.id) : null;
  const { t } = useLocale();
  const navigate = useNavigate();

  const [draft, setDraft] = useState<Draft | null>(() => {
    if (editing !== null) return null;
    const evening = nextEvening(new Date());
    return {
      title: '',
      description: '',
      place: '',
      starts: evening.starts,
      ends: evening.ends,
      mediaUrl: '',
      limited: false,
      places: '6'
    };
  });
  const [groupId, setGroupId] = useState<number | null>(groupParam);
  const [groupName, setGroupName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState(false);

  useEffect(() => {
    let cancelled = false;
    if (editing !== null) {
      api
        .activity(editing)
        .then((activity) => {
          if (cancelled) return;
          setDraft(draftOf(activity));
          setGroupId(activity.group.id);
          setGroupName(activity.group.name);
        })
        .catch(() => {
          if (!cancelled) setLoadError(true);
        });
    } else if (groupParam !== null) {
      api
        .group(groupParam)
        .then((group) => {
          if (!cancelled) setGroupName(group.name);
        })
        .catch(() => {
          if (!cancelled) setLoadError(true);
        });
    }
    return () => {
      cancelled = true;
    };
  }, [editing, groupParam]);

  if (loadError) {
    return (
      <>
        <Link to="/groupes" className="backlink">
          {t(msg('grp.back'))}
        </Link>
        <p className="field-error">{t(msg('grp.err.notFound'))}</p>
      </>
    );
  }
  if (!draft) return <Loading />;

  const update = (patch: Partial<Draft>) => setDraft({ ...draft, ...patch });
  const startsAt = fromLocalInput(draft.starts);
  const endsAt = fromLocalInput(draft.ends);
  const places = Number(draft.places);
  const placesOk = !draft.limited || (Number.isInteger(places) && places >= 1 && places <= 500);
  const timesOk = startsAt !== null && endsAt !== null && Date.parse(endsAt) > Date.parse(startsAt);
  const ready = draft.title.trim() !== '' && timesOk && placesOk;
  const preview = draft.mediaUrl.trim() ? previewOf(draft.mediaUrl) : null;

  async function save() {
    if (!draft || !ready || startsAt === null || endsAt === null) return;
    setBusy(true);
    setError(null);
    const body = {
      title: draft.title.trim(),
      description: draft.description,
      place: draft.place,
      startsAt,
      endsAt,
      mediaUrl: draft.mediaUrl.trim(),
      maxPlaces: draft.limited ? places : null
    };
    try {
      const saved =
        editing !== null ? await api.updateActivity(editing, body) : await api.createActivity(groupId ?? 0, body);
      socialChanged();
      void navigate(`/activites/${saved.id}`, { replace: true });
    } catch (cause) {
      setError(refusalText(cause, t));
    } finally {
      setBusy(false);
    }
  }

  const back = editing !== null ? `/activites/${editing}` : `/groupes/${groupId ?? ''}`;

  return (
    <>
      <Link to={back} className="backlink">
        {groupName ? t(msg('grp.act.backTo', { group: groupName })) : t(msg('grp.back'))}
      </Link>

      <div className="page-head">
        <h1 className="page-title">{t(msg(editing !== null ? 'grp.ed.edit' : 'grp.ed.new'))}</h1>
      </div>

      <form
        className="act-editor"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <Field label={t(msg('grp.ed.title'))}>
          {({ id }) => (
            <Input
              id={id}
              value={draft.title}
              maxLength={80}
              autoFocus={editing === null}
              placeholder={t(msg('grp.ed.titlePlaceholder'))}
              onChange={(event) => update({ title: event.target.value })}
            />
          )}
        </Field>

        <div className="act-editor-times">
          <Field label={t(msg('grp.ed.starts'))}>
            {({ id }) => (
              <Input
                id={id}
                type="datetime-local"
                value={draft.starts}
                onChange={(event) =>
                  update({ starts: event.target.value, ends: shiftEnd(draft.starts, event.target.value, draft.ends) })
                }
              />
            )}
          </Field>
          <Field
            label={t(msg('grp.ed.ends'))}
            error={startsAt !== null && endsAt !== null && !timesOk ? t(msg('grp.err.badTimes')) : undefined}
          >
            {({ id, describedBy, invalid }) => (
              <Input
                id={id}
                type="datetime-local"
                aria-describedby={describedBy}
                aria-invalid={invalid}
                value={draft.ends}
                onChange={(event) => update({ ends: event.target.value })}
              />
            )}
          </Field>
        </div>

        <Field label={t(msg('grp.ed.place'))}>
          {({ id }) => (
            <Input
              id={id}
              value={draft.place}
              maxLength={120}
              placeholder={t(msg('grp.ed.placePlaceholder'))}
              onChange={(event) => update({ place: event.target.value })}
            />
          )}
        </Field>

        <Field label={t(msg('grp.ed.description'))}>
          {({ id }) => (
            <Textarea
              id={id}
              rows={4}
              maxLength={2000}
              value={draft.description}
              placeholder={t(msg('grp.ed.descriptionPlaceholder'))}
              onChange={(event) => update({ description: event.target.value })}
            />
          )}
        </Field>

        <Field
          label={t(msg('grp.ed.media'))}
          hint={t(msg('grp.ed.mediaHint'))}
          error={draft.mediaUrl.trim() && !preview ? t(msg('grp.err.badLink')) : undefined}
        >
          {({ id, describedBy, invalid }) => (
            <Input
              id={id}
              type="url"
              inputMode="url"
              aria-describedby={describedBy}
              aria-invalid={invalid}
              value={draft.mediaUrl}
              maxLength={1000}
              placeholder="https://…"
              onChange={(event) => update({ mediaUrl: event.target.value })}
            />
          )}
        </Field>
        {preview && (
          <div className="act-editor-preview">
            <IllustrationView key={draft.mediaUrl} illustration={preview} title={draft.title} />
          </div>
        )}

        <Switch
          checked={draft.limited}
          onCheckedChange={(limited) => update({ limited })}
          label={t(msg('grp.ed.limit'))}
          hint={t(msg('grp.ed.limitHint'))}
        />
        {draft.limited && (
          <Field label={t(msg('grp.ed.places'))}>
            {({ id }) => (
              <Input
                id={id}
                type="number"
                min={1}
                max={500}
                className="act-editor-places"
                value={draft.places}
                onChange={(event) => update({ places: event.target.value })}
              />
            )}
          </Field>
        )}

        {error && <p className="field-error">{error}</p>}
        {!draft.title.trim() && <p className="field-hint">{t(msg('grp.ed.needsTitle'))}</p>}

        <div className="act-editor-actions">
          <Button
            type="submit"
            variant="primary"
            busy={busy}
            disabled={!ready || (draft.mediaUrl.trim() !== '' && !preview)}
          >
            {t(msg(editing !== null ? 'grp.ed.save' : 'grp.ed.create'))}
          </Button>
        </div>
      </form>
    </>
  );
}

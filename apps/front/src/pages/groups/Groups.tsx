import { msg } from 'i18n';
import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router';

import { api, type Activity, type FriendLink, type Person } from '../../api/client';
import { useAsync } from '../../hooks/useAsync';
import { useLocale } from '../../i18n/locale-context';
import { Button, Dialog, EmptyState, Field, Input, Loading, Textarea } from '../../ui';
import { ActivityCard } from './parts';
import { refusalText, socialChanged, useNow } from './shared';
import { dayKey, longDay, relativeDay, startText } from './time';
import './groups.css';

/**
 * Where groups start: what is coming up in all of them, the groups, and the
 * friends they are made of. Anybody in a group lands here; only a member who
 * may start groups is offered the buttons that do.
 */
export default function Groups() {
  const { t } = useLocale();
  const navigate = useNavigate();
  const social = useAsync(() => api.social(), []);
  const agenda = useAsync(() => api.agenda(), []);
  const groups = useAsync(() => api.groups(), []);

  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const canStart = social.data?.canStart ?? false;

  async function create() {
    if (!name.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const created = await api.createGroup({ name: name.trim(), description });
      socialChanged();
      void navigate(`/groupes/${created.id}`);
    } catch (cause) {
      setError(refusalText(cause, t));
    } finally {
      setBusy(false);
    }
  }

  function replace(next: Activity) {
    agenda.set((agenda.data ?? []).map((activity) => (activity.id === next.id ? next : activity)));
  }

  return (
    <>
      <Link to="/" className="backlink">
        {t(msg('nav.backHome'))}
      </Link>

      <div className="page-head">
        <div>
          <h1 className="page-title">{t(msg('grp.title'))}</h1>
          <p className="page-sub">{t(msg('grp.lede'))}</p>
        </div>
        {canStart && (
          <div className="page-actions">
            <Button variant="primary" onClick={() => setCreating(true)}>
              {t(msg('grp.new'))}
            </Button>
          </div>
        )}
      </div>

      <section className="grp-section">
        <h2 className="section-title">{t(msg('grp.agenda'))}</h2>
        {agenda.loading && !agenda.data && <Loading />}
        {agenda.error && <p className="field-error">{agenda.error}</p>}
        {agenda.data && agenda.data.length === 0 && (
          <p className="grp-quiet">
            {t(msg('grp.agenda.none'))} {(groups.data ?? []).length > 0 && t(msg('grp.agenda.noneHint'))}
          </p>
        )}
        {agenda.data && agenda.data.length > 0 && <Agenda activities={agenda.data} onChange={replace} />}
      </section>

      <section className="grp-section">
        <h2 className="section-title">{t(msg('grp.mine'))}</h2>
        {groups.loading && !groups.data && <Loading />}
        {groups.data && groups.data.length === 0 && (
          <EmptyState
            title={t(msg('grp.none'))}
            action={
              canStart ? (
                <Button variant="primary" onClick={() => setCreating(true)}>
                  {t(msg('grp.new'))}
                </Button>
              ) : undefined
            }
          >
            <p>{t(msg(canStart ? 'grp.noneHint.start' : 'grp.noneHint.wait'))}</p>
          </EmptyState>
        )}
        {groups.data && groups.data.length > 0 && <GroupGrid groups={groups.data} />}
      </section>

      <Friends canStart={canStart} />

      {social.data?.superAdmin && <Access />}

      <Dialog
        open={creating}
        onOpenChange={setCreating}
        title={t(msg('grp.newDialog'))}
        actions={
          <>
            <Button variant="ghost" onClick={() => setCreating(false)}>
              {t(msg('grp.cancel'))}
            </Button>
            <Button variant="primary" busy={busy} disabled={!name.trim()} onClick={() => void create()}>
              {t(msg('grp.create'))}
            </Button>
          </>
        }
      >
        <Field label={t(msg('grp.name'))}>
          {({ id }) => (
            <Input
              id={id}
              value={name}
              maxLength={60}
              placeholder={t(msg('grp.namePlaceholder'))}
              onChange={(event) => setName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  void create();
                }
              }}
            />
          )}
        </Field>
        <Field label={t(msg('grp.description'))} error={error ?? undefined}>
          {({ id }) => (
            <Textarea
              id={id}
              rows={2}
              maxLength={500}
              value={description}
              placeholder={t(msg('grp.descriptionPlaceholder'))}
              onChange={(event) => setDescription(event.target.value)}
            />
          )}
        </Field>
      </Dialog>
    </>
  );
}

/** The agenda, one heading per day. */
function Agenda({ activities, onChange }: { activities: Activity[]; onChange: (next: Activity) => void }) {
  const { t, locale } = useLocale();
  const now = useNow();
  const days: { key: string; activities: Activity[] }[] = [];
  for (const activity of activities) {
    // Something already under way is filed under today, not under the day it began.
    const at = Date.parse(activity.startsAt) < now.getTime() ? now.toISOString() : activity.startsAt;
    const key = dayKey(at);
    const day = days.find((entry) => entry.key === key);
    if (day) day.activities.push(activity);
    else days.push({ key, activities: [activity] });
  }

  return (
    <div className="grp-agenda">
      {days.map((day) => {
        const first = day.activities[0];
        const at = Date.parse(first.startsAt) < now.getTime() ? now.toISOString() : first.startsAt;
        const relative = relativeDay(at, now);
        return (
          <div key={day.key} className="grp-day">
            <h3 className="grp-day-title">
              {relative === 'today'
                ? t(msg('grp.day.today'))
                : relative === 'tomorrow'
                  ? t(msg('grp.day.tomorrow'))
                  : longDay(at, locale)}
            </h3>
            <ul className="act-list">
              {day.activities.map((activity) => (
                <ActivityCard key={activity.id} activity={activity} withDay={false} onChange={onChange} />
              ))}
            </ul>
          </div>
        );
      })}
    </div>
  );
}

function GroupGrid({ groups }: { groups: Awaited<ReturnType<typeof api.groups>> }) {
  const { t, locale } = useLocale();
  return (
    <ul className="grp-grid">
      {groups.map((group) => (
        <li key={group.id} className="grp-card">
          <Link to={`/groupes/${group.id}`} className="grp-card-name">
            {group.name}
          </Link>
          {group.description && <p className="grp-card-desc">{group.description}</p>}
          <p className="act-meta">
            {t(msg('grp.members', { count: group.members }))}
            {group.upcoming > 0 && ` · ${t(msg('grp.upcomingCount', { count: group.upcoming }))}`}
            {!group.isOwner && ` · ${t(msg('grp.ownedBy', { login: group.owner.login }))}`}
          </p>
          {group.next && (
            <p className="act-meta">
              {t(
                msg('grp.next', {
                  title: group.next.title,
                  when: startText(group.next.startsAt, locale)
                })
              )}
            </p>
          )}
        </li>
      ))}
    </ul>
  );
}

/**
 * Friends: who asks, who is one, who has not answered yet, and a search to
 * ask somebody new for those who may.
 */
function Friends({ canStart }: { canStart: boolean }) {
  const { t } = useLocale();
  const lists = useAsync(() => api.friends(), []);
  const [busy, setBusy] = useState<number | null>(null);
  const [sure, setSure] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function act(id: number, run: () => Promise<void>) {
    setBusy(id);
    setError(null);
    try {
      await run();
      lists.reload();
      socialChanged();
    } catch (cause) {
      setError(refusalText(cause, t));
    } finally {
      setBusy(null);
      setSure(null);
    }
  }

  const data = lists.data;
  const nothing = data && data.friends.length + data.incoming.length + data.outgoing.length === 0;

  return (
    <section className="grp-section">
      <h2 className="section-title">{t(msg('grp.friends'))}</h2>
      {lists.loading && !data && <Loading />}
      {error && <p className="field-error">{error}</p>}

      {data && data.incoming.length > 0 && (
        <>
          <h3 className="grp-subtitle">{t(msg('grp.friends.incoming'))}</h3>
          <ul className="grp-people">
            {data.incoming.map((person) => (
              <li key={person.id} className="grp-person">
                <span className="grp-person-name">{person.login}</span>
                <Button
                  variant="primary"
                  size="sm"
                  busy={busy === person.id}
                  onClick={() => void act(person.id, () => api.acceptFriend(person.id))}
                >
                  {t(msg('grp.friends.accept'))}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={busy === person.id}
                  onClick={() => void act(person.id, () => api.dropFriend(person.id))}
                >
                  {t(msg('grp.friends.decline'))}
                </Button>
              </li>
            ))}
          </ul>
        </>
      )}

      {nothing && <p className="grp-quiet">{t(msg('grp.friends.none'))}</p>}

      {data && data.friends.length > 0 && (
        <>
          {data.incoming.length > 0 && <h3 className="grp-subtitle">{t(msg('grp.friends.list'))}</h3>}
          <ul className="grp-people">
            {data.friends.map((person) => (
              <li key={person.id} className="grp-person">
                <span className="grp-person-name">{person.login}</span>
                <Button
                  variant="ghost"
                  size="sm"
                  busy={busy === person.id}
                  onClick={() =>
                    sure === person.id ? void act(person.id, () => api.dropFriend(person.id)) : setSure(person.id)
                  }
                >
                  {t(msg(sure === person.id ? 'grp.sure' : 'grp.friends.remove'))}
                </Button>
              </li>
            ))}
          </ul>
        </>
      )}

      {data && data.outgoing.length > 0 && (
        <>
          <h3 className="grp-subtitle">{t(msg('grp.friends.outgoing'))}</h3>
          <ul className="grp-people">
            {data.outgoing.map((person) => (
              <li key={person.id} className="grp-person">
                <span className="grp-person-name">{person.login}</span>
                <Button
                  variant="ghost"
                  size="sm"
                  busy={busy === person.id}
                  onClick={() => void act(person.id, () => api.dropFriend(person.id))}
                >
                  {t(msg('grp.friends.takeBack'))}
                </Button>
              </li>
            ))}
          </ul>
        </>
      )}

      {canStart && <FriendSearch onAsked={() => lists.reload()} />}
    </section>
  );
}

const LINK_KEYS = {
  friend: 'grp.friends.isFriend',
  outgoing: 'grp.friends.isOutgoing',
  incoming: 'grp.friends.isIncoming'
} as const;

function FriendSearch({ onAsked }: { onAsked: () => void }) {
  const { t } = useLocale();
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<(Person & { link: FriendLink })[] | null>(null);
  const [busy, setBusy] = useState<number | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const text = query.trim();
    if (text.length < 2) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      api
        .searchPeople(text)
        .then((people) => {
          if (!cancelled) setFound(people);
        })
        .catch(() => {
          if (!cancelled) setFound([]);
        });
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query]);

  async function ask(person: Person) {
    setBusy(person.id);
    setError(null);
    setNotice(null);
    try {
      const result = await api.askFriend(person.login);
      setNotice(
        t(msg(result.link === 'friend' ? 'grp.friends.nowFriends' : 'grp.friends.asked', { login: person.login }))
      );
      setFound((current) =>
        (current ?? []).map((entry) => (entry.id === person.id ? { ...entry, link: result.link } : entry))
      );
      onAsked();
      socialChanged();
    } catch (cause) {
      setError(refusalText(cause, t));
    } finally {
      setBusy(null);
    }
  }

  const shown = query.trim().length >= 2 ? found : null;

  return (
    <div className="grp-search">
      <Field label={t(msg('grp.friends.add'))} hint={t(msg('grp.friends.searchHint'))}>
        {({ id, describedBy }) => (
          <Input
            id={id}
            aria-describedby={describedBy}
            value={query}
            maxLength={60}
            autoComplete="off"
            placeholder={t(msg('grp.friends.searchPlaceholder'))}
            onChange={(event) => {
              setQuery(event.target.value);
              setNotice(null);
            }}
          />
        )}
      </Field>
      {notice && <p className="field-hint">{notice}</p>}
      {error && <p className="field-error">{error}</p>}
      {shown && shown.length === 0 && <p className="grp-quiet">{t(msg('grp.friends.noMatch'))}</p>}
      {shown && shown.length > 0 && (
        <ul className="grp-people">
          {shown.map((person) => (
            <li key={person.id} className="grp-person">
              <span className="grp-person-name">{person.login}</span>
              {person.link === 'none' ? (
                <Button variant="secondary" size="sm" busy={busy === person.id} onClick={() => void ask(person)}>
                  {t(msg('grp.friends.ask'))}
                </Button>
              ) : person.link === 'incoming' ? (
                <Button variant="primary" size="sm" busy={busy === person.id} onClick={() => void ask(person)}>
                  {t(msg('grp.friends.accept'))}
                </Button>
              ) : (
                <span className="grp-quiet">{t(msg(LINK_KEYS[person.link]))}</span>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Who may start groups, for a super-admin to grant and take back. */
function Access() {
  const { t } = useLocale();
  const grantees = useAsync(() => api.groupsAccess(), []);
  const [login, setLogin] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function set(name: string, granted: boolean) {
    setBusy(true);
    setError(null);
    try {
      await api.setGroupsAccess(name, granted);
      if (granted) setLogin('');
      grantees.reload();
    } catch (cause) {
      setError(refusalText(cause, t));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="grp-section">
      <h2 className="section-title">{t(msg('grp.access'))}</h2>
      <p className="grp-quiet">{t(msg('grp.access.hint'))}</p>
      {grantees.data && grantees.data.length === 0 && <p className="grp-quiet">{t(msg('grp.access.none'))}</p>}
      {grantees.data && grantees.data.length > 0 && (
        <ul className="grp-people">
          {grantees.data.map((person) => (
            <li key={person.id} className="grp-person">
              <span className="grp-person-name">{person.login}</span>
              <Button variant="ghost" size="sm" disabled={busy} onClick={() => void set(person.login, false)}>
                {t(msg('grp.access.revoke'))}
              </Button>
            </li>
          ))}
        </ul>
      )}
      <form
        className="grp-inline-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (login.trim()) void set(login.trim(), true);
        }}
      >
        <Input
          value={login}
          maxLength={60}
          autoComplete="off"
          aria-label={t(msg('grp.access.placeholder'))}
          placeholder={t(msg('grp.access.placeholder'))}
          onChange={(event) => setLogin(event.target.value)}
        />
        <Button type="submit" variant="secondary" busy={busy} disabled={!login.trim()}>
          {t(msg('grp.access.grant'))}
        </Button>
      </form>
      {error && <p className="field-error">{error}</p>}
    </section>
  );
}

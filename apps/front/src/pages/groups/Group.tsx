import { msg } from 'i18n';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';

import { api, type Activity, type GroupDetail } from '../../api/client';
import { useAsync } from '../../hooks/useAsync';
import { useAuth } from '../../hooks/useAuth';
import { useLocale } from '../../i18n/locale-context';
import { Button, Dialog, Field, Input, Loading, Select, Textarea } from '../../ui';
import { ActivityCard } from './parts';
import { refusalText, socialChanged } from './shared';
import './groups.css';

/**
 * One group: its calendar, who is in it, and for its owner the ways to change
 * either. Any member may put something on the calendar.
 */
export default function Group() {
  const { id } = useParams();
  const groupId = Number(id);
  const { t } = useLocale();
  const { user } = useAuth();
  const navigate = useNavigate();
  const group = useAsync(() => api.group(groupId), [groupId]);

  const [editing, setEditing] = useState(false);
  const [confirm, setConfirm] = useState<'delete' | 'leave' | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function replace(next: Activity) {
    if (!group.data) return;
    const swap = (list: Activity[]) => list.map((activity) => (activity.id === next.id ? next : activity));
    group.set({ ...group.data, upcoming: swap(group.data.upcoming), past: swap(group.data.past) });
  }

  async function finish() {
    if (!user) return;
    setBusy(true);
    setError(null);
    try {
      if (confirm === 'delete') await api.deleteGroup(groupId);
      else await api.removeGroupMember(groupId, user.id);
      socialChanged();
      void navigate('/groupes');
    } catch (cause) {
      setError(refusalText(cause, t));
      setConfirm(null);
    } finally {
      setBusy(false);
    }
  }

  if (group.loading && !group.data) return <Loading />;
  if (group.error || !group.data) {
    return (
      <>
        <Link to="/groupes" className="backlink">
          {t(msg('grp.back'))}
        </Link>
        <p className="field-error">{t(msg('grp.err.notFound'))}</p>
      </>
    );
  }

  const data = group.data;

  return (
    <>
      <Link to="/groupes" className="backlink">
        {t(msg('grp.back'))}
      </Link>

      <div className="page-head">
        <div>
          <h1 className="page-title">{data.name}</h1>
          {data.description && <p className="page-sub grp-pre">{data.description}</p>}
        </div>
        <div className="page-actions">
          <Button variant="primary" onClick={() => void navigate(`/groupes/${groupId}/nouvelle-activite`)}>
            {t(msg('grp.newActivity'))}
          </Button>
        </div>
      </div>

      {error && <p className="field-error">{error}</p>}

      <div className="grp-layout">
        <div>
          {data.upcoming.length === 0 ? (
            <p className="grp-quiet">{t(msg('grp.upcoming.none'))}</p>
          ) : (
            <ul className="act-list">
              {data.upcoming.map((activity) => (
                <ActivityCard key={activity.id} activity={activity} showGroup={false} onChange={replace} />
              ))}
            </ul>
          )}

          {data.past.length > 0 && (
            <details className="grp-past">
              <summary>{t(msg('grp.past'))}</summary>
              <ul className="act-list">
                {data.past.map((activity) => (
                  <ActivityCard key={activity.id} activity={activity} showGroup={false} onChange={replace} />
                ))}
              </ul>
            </details>
          )}
        </div>

        <aside className="grp-side">
          <Members group={data} onChanged={() => group.reload()} />

          <div className="grp-side-actions">
            {data.isOwner ? (
              <>
                <Button variant="secondary" size="sm" onClick={() => setEditing(true)}>
                  {t(msg('grp.edit'))}
                </Button>
                <Button variant="ghost" size="sm" onClick={() => setConfirm('delete')}>
                  {t(msg('grp.delete'))}
                </Button>
              </>
            ) : (
              <Button variant="ghost" size="sm" onClick={() => setConfirm('leave')}>
                {t(msg('grp.leave'))}
              </Button>
            )}
          </div>
        </aside>
      </div>

      {editing && (
        <EditGroup
          group={data}
          onClose={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            group.reload();
          }}
        />
      )}

      <Dialog
        open={confirm !== null}
        onOpenChange={(open) => !open && setConfirm(null)}
        title={t(msg(confirm === 'delete' ? 'grp.deleteTitle' : 'grp.leaveTitle'))}
        description={t(msg(confirm === 'delete' ? 'grp.deleteDesc' : 'grp.leaveDesc', { name: data.name }))}
        actions={
          <>
            <Button variant="ghost" onClick={() => setConfirm(null)}>
              {t(msg('grp.cancel'))}
            </Button>
            <Button variant="danger" busy={busy} onClick={() => void finish()}>
              {t(msg(confirm === 'delete' ? 'grp.deleteConfirm' : 'grp.leaveConfirm'))}
            </Button>
          </>
        }
      />
    </>
  );
}

/** Who is in the group; its owner adds friends and takes people out. */
function Members({ group, onChanged }: { group: GroupDetail; onChanged: () => void }) {
  const { t } = useLocale();
  const friends = useAsync(() => (group.isOwner ? api.friends() : Promise.resolve(null)), [group.isOwner]);
  const [pick, setPick] = useState('');
  const [busy, setBusy] = useState(false);
  const [sure, setSure] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const inGroup = new Set(group.members.map((member) => member.id));
  const addable = (friends.data?.friends ?? []).filter((friend) => !inGroup.has(friend.id));

  async function run(task: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await task();
      setPick('');
      onChanged();
    } catch (cause) {
      setError(refusalText(cause, t));
    } finally {
      setBusy(false);
      setSure(null);
    }
  }

  return (
    <div>
      <h2 className="grp-subtitle">{t(msg('grp.membersTitle'))}</h2>
      <ul className="grp-people">
        {group.members.map((member) => (
          <li key={member.id} className="grp-person">
            <span className="grp-person-name">
              {member.login}
              {member.id === group.owner.id && <span className="grp-quiet"> · {t(msg('grp.owner'))}</span>}
            </span>
            {group.isOwner && member.id !== group.owner.id && (
              <Button
                variant="ghost"
                size="sm"
                disabled={busy}
                onClick={() =>
                  sure === member.id ? void run(() => api.removeGroupMember(group.id, member.id)) : setSure(member.id)
                }
              >
                {t(msg(sure === member.id ? 'grp.sure' : 'grp.removeMember'))}
              </Button>
            )}
          </li>
        ))}
      </ul>

      {group.isOwner && friends.data && (
        <div className="grp-add">
          {friends.data.friends.length === 0 ? (
            <p className="grp-quiet">{t(msg('grp.addMember.noFriends'))}</p>
          ) : addable.length === 0 ? (
            <p className="grp-quiet">{t(msg('grp.addMember.none'))}</p>
          ) : (
            <Field label={t(msg('grp.addMember'))}>
              {({ id }) => (
                <div className="grp-inline-form">
                  <Select
                    id={id}
                    value={pick}
                    onValueChange={setPick}
                    placeholder={t(msg('grp.addMember.pick'))}
                    options={addable.map((friend) => ({ value: String(friend.id), label: friend.login }))}
                  />
                  <Button
                    variant="secondary"
                    busy={busy}
                    disabled={!pick}
                    onClick={() => void run(() => api.addGroupMember(group.id, Number(pick)))}
                  >
                    {t(msg('grp.addMember.add'))}
                  </Button>
                </div>
              )}
            </Field>
          )}
        </div>
      )}
      {error && <p className="field-error">{error}</p>}
    </div>
  );
}

function EditGroup({ group, onClose, onSaved }: { group: GroupDetail; onClose: () => void; onSaved: () => void }) {
  const { t } = useLocale();
  const [name, setName] = useState(group.name);
  const [description, setDescription] = useState(group.description);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setBusy(true);
    setError(null);
    try {
      await api.updateGroup(group.id, { name: name.trim(), description });
      onSaved();
    } catch (cause) {
      setError(refusalText(cause, t));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t(msg('grp.editDialog'))}
      actions={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t(msg('grp.cancel'))}
          </Button>
          <Button variant="primary" busy={busy} disabled={!name.trim()} onClick={() => void save()}>
            {t(msg('grp.save'))}
          </Button>
        </>
      }
    >
      <Field label={t(msg('grp.name'))}>
        {({ id }) => <Input id={id} value={name} maxLength={60} onChange={(event) => setName(event.target.value)} />}
      </Field>
      <Field label={t(msg('grp.description'))} error={error ?? undefined}>
        {({ id }) => (
          <Textarea
            id={id}
            rows={3}
            maxLength={500}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
          />
        )}
      </Field>
    </Dialog>
  );
}

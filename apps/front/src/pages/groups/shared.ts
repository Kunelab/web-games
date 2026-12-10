import { msg, type MsgKey, type Translate } from 'i18n';
import { useEffect, useState } from 'react';

import { ApiError } from '../../api/client';

/** The API's refusal codes, in the reader's words. See `GroupsError` on the server. */
const REFUSALS: Record<string, MsgKey> = {
  'no-access': 'grp.err.noAccess',
  'not-found': 'grp.err.notFound',
  'not-owner': 'grp.err.notOwner',
  'not-friend': 'grp.err.notFriend',
  self: 'grp.err.self',
  'unknown-login': 'grp.err.unknownLogin',
  'owner-stays': 'grp.err.ownerStays',
  full: 'grp.err.full',
  over: 'grp.err.over',
  'bad-times': 'grp.err.badTimes',
  'bad-link': 'grp.err.badLink',
  'too-many': 'grp.err.tooMany'
};

export function refusalText(cause: unknown, t: Translate): string {
  const key = cause instanceof ApiError ? REFUSALS[cause.message] : undefined;
  return t(msg(key ?? 'grp.err.failed'));
}

/**
 * Tells the bar its count may have moved: an answer given, a friend accepted.
 * An event rather than a context, because the bar and these pages share
 * nothing else and the bar only needs to know when to ask again. In a file of
 * its own so the bar can listen without loading the pages.
 */
export const SOCIAL_CHANGED = 'kune:social-changed';

export function socialChanged(): void {
  window.dispatchEvent(new Event(SOCIAL_CHANGED));
}

/**
 * The time, for what a page shows about it: over, under way, today. Read once
 * and then every minute, so a render is the same render whenever it happens
 * and a page left open still moves on to "over".
 */
export function useNow(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}

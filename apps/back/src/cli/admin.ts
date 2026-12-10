/* eslint-disable no-console -- a CLI's output is its interface */
import { eq, sql } from 'drizzle-orm';

import { closeDb, db } from '../db/index.js';
import { sessions, users } from '../db/schema.js';
import { eraseAccount } from '../services/account-erasure.js';

/**
 * Role management from the shell.
 *
 * Roles are enforced everywhere (`ownership.ts` widens reads for admins) but there
 * was no way to grant one short of editing the database by hand. There is still no
 * HTTP surface for this on purpose: promoting an account is a decision the box
 * owner takes at the box, not something a stolen admin cookie should be able to do.
 *
 *   pnpm --filter back admin list
 *   pnpm --filter back admin role <login> <member|admin|super-admin>
 *   pnpm --filter back admin groups <login> <on|off>   # may start groups, see groups-service.ts
 *   pnpm --filter back admin delete <login>     # RGPD art. 17, see account-erasure.ts
 *
 * `groups` is the one grant a super-admin may also give from the site: it opens
 * nothing but a way to plan evenings with friends.
 */

const ROLES = ['member', 'admin', 'super-admin'] as const;

const [command, login, role] = process.argv.slice(2);
const GRANTS = ['on', 'off'] as const;

async function main(): Promise<number> {
  if (command === 'list') {
    const rows = await db
      .select({ id: users.id, login: users.login, role: users.role, last_login: users.last_login })
      .from(users);

    if (rows.length === 0) {
      console.log('No users.');
      return 0;
    }

    for (const row of rows) {
      console.log(
        `${String(row.id).padStart(4)}  ${(row.login ?? '').padEnd(24)} ${(row.role ?? 'member').padEnd(12)} last login: ${row.last_login ?? 'never'}`
      );
    }
    return 0;
  }

  if (command === 'role') {
    if (!login || !role || !(ROLES as readonly string[]).includes(role)) {
      console.error(`Usage: admin role <login> <${ROLES.join('|')}>`);
      return 1;
    }

    const [user] = await db.select().from(users).where(eq(users.login, login)).limit(1);
    if (!user) {
      console.error(`No user with login "${login}".`);
      return 1;
    }

    await db.update(users).set({ role }).where(eq(users.id, user.id));

    /*
     * And sign them out everywhere.
     *
     * The role is copied into the session at login and read back from there on
     * every request, so a promotion on its own changes nothing for a browser
     * that is already signed in: this prints "member -> admin", the account goes
     * on behaving as a member, and nothing at either end says the grant is
     * waiting on a logout nobody knew to perform. Dropping the rows means the
     * next sign-in picks the new role up, which is the only moment it can.
     */
    const signedOut = db
      .delete(sessions)
      .where(sql`json_extract(${sessions.data}, '$.user.id') = ${user.id}`)
      .run().changes;

    console.log(`${login}: ${user.role ?? 'member'} -> ${role}`);
    if (signedOut > 0) {
      console.log(`Signed out of ${signedOut} session(s): sign in again for it to take effect.`);
    }
    return 0;
  }

  if (command === 'groups') {
    if (!login || !role || !(GRANTS as readonly string[]).includes(role)) {
      console.error('Usage: admin groups <login> <on|off>');
      return 1;
    }

    const [user] = await db.select().from(users).where(eq(users.login, login)).limit(1);
    if (!user) {
      console.error(`No user with login "${login}".`);
      return 1;
    }

    // Read from the database on every request, so no sign-out is needed.
    await db
      .update(users)
      .set({ groups_access: role === 'on' ? 1 : 0 })
      .where(eq(users.id, user.id));
    console.log(`${login}: groups ${role}`);
    return 0;
  }

  if (command === 'delete') {
    if (!login) {
      console.error('Usage: admin delete <login>');
      return 1;
    }

    const [user] = await db.select().from(users).where(eq(users.login, login)).limit(1);
    if (!user) {
      console.error(`No user with login "${login}".`);
      return 1;
    }

    const erased = eraseAccount(user.id);

    console.log(`Deleted ${login} (id ${user.id}).`);
    for (const [what, count] of Object.entries(erased)) {
      if (count > 0) console.log(`  ${what}: ${count}`);
    }
    console.log('Games they hosted are kept, with the account no longer named on them.');
    return 0;
  }

  console.error(
    'Usage:\n  admin list\n  admin role <login> <member|admin|super-admin>\n  admin groups <login> <on|off>\n  admin delete <login>'
  );
  return 1;
}

main()
  .then((code) => {
    closeDb();
    process.exitCode = code;
  })
  .catch((error: unknown) => {
    closeDb();
    console.error(error);
    process.exitCode = 1;
  });

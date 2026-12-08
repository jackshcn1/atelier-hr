/**
 * app/api/auth/membership/route.js — may this email ask for a login code?
 *
 * The owner asked for this: **only Active employees with a registered email
 * get a code and are allowed to log in. Anybody else is told they are not a
 * member of the organisation.**
 *
 * **The answer is the employee's own record.** Not the accounts table — that
 * is a consequence of it. So a person who has never signed in is still a
 * member, and a person who used to work here is not, however old their
 * account is.
 *
 * **This route is the one door that is open before anybody signs in**, so it
 * is deliberately narrow: it reads the employee list and the accounts, and it
 * answers yes or no. It says nothing else about anybody.
 *
 * **It also makes the account**, if the employee is Active and has no account
 * yet. So the door is open before they knock — and their access can be set
 * before they arrive.
 */

import { NextResponse } from 'next/server';
import { membershipFor } from '../../../../lib/employeeAccounts.js';

export const dynamic = 'force-dynamic';

export async function POST(req) {
  let body;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, code: 'bad_email' }, { status: 400 });
  }

  try {
    const answer = await membershipFor(body?.email);
    return NextResponse.json(answer);
  } catch (err) {
    return NextResponse.json(
      { ok: false, code: 'error', message: err?.message || 'The check could not be made.' },
      { status: 500 },
    );
  }
}

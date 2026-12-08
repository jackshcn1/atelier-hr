/**
 * app/api/auth/login-code/route.js — send an employee their login code.
 *
 * The owner asked for this: **only Active employees with a registered email get
 * a code, and anybody else is told they are not a member of the organisation.**
 * The check is made against the employee's own record — the accounts table is
 * a consequence of it — so somebody who has never signed in is still a member,
 * and somebody who has left is not, however old their account is.
 *
 * **The code is sent by our own mailer, not by the sign-in service.** The free
 * tier's sign-in mail carries a link and no code, so the code is made here and
 * sent through the same SMTP the site's other mail goes out by. It costs
 * nothing extra — it is the same Gmail account the nightly pull already uses.
 *
 * The code is made with the service role's `generateLink`, which is the same
 * mechanism the sign-in service uses, and it is verified by the browser with
 * the ordinary `verifyOtp` — so nothing about it is a shortcut around the
 * gate: the code only exists for an address the gate has already said yes to.
 */

import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { membershipFor } from '../../../../lib/employeeAccounts.js';
import { sendMail } from '../../../../lib/notificationService.js';

export const dynamic = 'force-dynamic';

/**
 * One code at a time. The button is not held down by anybody, but a code that
 * arrives in a minute's time is worth having, and a second one does not help.
 */
const COOLDOWN_SECONDS = 45;
const lastSent = new Map();

function secondsToWait(email) {
  const last = lastSent.get(email);
  if (!last) return 0;
  const left = COOLDOWN_SECONDS * 1000 - (Date.now() - last);
  return left > 0 ? Math.ceil(left / 1000) : 0;
}

export async function POST(req) {
  let body;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, code: 'bad_email' }, { status: 400 });
  }

  const email = String(body?.email || '').trim().toLowerCase();

  try {
    // ---- 1. The gate. The employee's own record decides. ------------------
    const answer = await membershipFor(email);
    if (!answer.ok) {
      if (answer.code === 'revoked') {
        return NextResponse.json({
          ok: false,
          code: 'revoked',
          message: 'Your access has been revoked. Please contact management.',
        });
      }
      if (answer.code === 'error') {
        return NextResponse.json({
          ok: false,
          code: 'error',
          message: answer.message || 'Something went wrong. Please try again.',
        });
      }
      return NextResponse.json({
        ok: false,
        code: 'not_member',
        message: 'You are not a member of this organisation. Please check your email address, or contact management.',
      });
    }

    // ---- 2. Not more than one code a minute. ------------------------------
    const wait = secondsToWait(email);
    if (wait) {
      return NextResponse.json({
        ok: false,
        code: 'wait',
        seconds: wait,
        message: `Please wait ${wait} second${wait === 1 ? '' : 's'} before asking for another code.`,
      });
    }

    // ---- 3. Make the code. -----------------------------------------------
    const admin = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL,
      process.env.SUPABASE_SERVICE_ROLE_KEY,
      { auth: { persistSession: false } },
    );

    const { data, error } = await admin.auth.admin.generateLink({ type: 'magiclink', email });
    const code = data?.properties?.email_otp;
    if (error || !code) {
      return NextResponse.json({
        ok: false,
        code: 'error',
        message: 'The login code could not be made. Please try again in a moment.',
      });
    }
    const otp = String(code);

    // ---- 4. Send it to the address that asked for it. --------------------
    const went = await sendMail({
      to: email,
      subject: 'Your Atelier HR login code',
      text:
        `Your Atelier HR login code is ${otp}\n\n`
        + 'It expires shortly and can only be used once. '
        + 'If you did not ask for it, you can ignore this email — nobody can sign in without it.',
      html:
        '<h2>Your Atelier HR login code</h2>'
        + '<p>Hello,</p>'
        + '<p>Here is your login code:</p>'
        + `<h2 style="font-size:32px;letter-spacing:6px">${otp}</h2>`
        + '<p>It expires shortly and can only be used once. '
        + 'If you did not ask for it, you can ignore this email — nobody can sign in without it.</p>',
    });

    if (!went) {
      // **The mail could not go out.** The code is not the only way in — the
      // sign-in service can send a link of its own, which does not depend on
      // our mail working — so the browser is told to fall back to that rather
      // than leave the employee with nothing.
      return NextResponse.json({
        ok: false,
        code: 'mail_failed',
        fallback: 'link',
        message: 'We could not send a code just now, so a sign-in link has been emailed instead.',
      });
    }

    lastSent.set(email, Date.now());
    return NextResponse.json({ ok: true, digits: otp.length });
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        code: 'error',
        message: err?.message || 'The login code could not be sent. Please try again.',
      },
      { status: 500 },
    );
  }
}

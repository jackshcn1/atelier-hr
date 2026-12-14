import { getSupabase } from '../../../../lib/supabaseServer.js';

/**
 * The interview sheet, behind the link that carries it.
 *
 * The sheet goes to an interviewer who has no account here, so it is opened
 * with the link's token and with nothing else. **The reading used to happen
 * in the browser**: the page carried the public anon key and asked Supabase
 * for the candidate itself. The rule that let it do so —
 * `candidates_anon_read_token`, written `using (true)` — let anybody read
 * every candidate in the book: names, email addresses, phone numbers, the
 * path of each CV, salary expectations, the hard-reject reason and the notes
 * behind it, and the token of every candidate, which is the very secret the
 * link is made of.
 *
 * So the reading happens **here**, on the server, with the service key, for
 * the one candidate the token names, and only for the columns the sheet
 * itself shows. The browser is given the sheet, not a key.
 *
 * **The token is the whole of the authority.** It is a uuid that only the
 * recruiter's page holds, and a request without a valid one gets exactly
 * the answer a request with a wrong one gets.
 */

// The token in the link — a uuid, and nothing else. The path is all the
// visitor brings, so it is checked before the database is touched.
const TOKEN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// The criteria the sheet is rated on — the same five the sheet itself
// offers. A rating for a key the sheet does not know is dropped.
const CRITERIA = ['knowledge', 'communication', 'confidence', 'culture_fit', 'reliability'];

// What a recommendation may be — the four the sheet offers.
const RECOMMENDATIONS = ['strongly_hire', 'hire', 'talent_pool', 'reject'];

// How long the answers may be. A sheet is a sheet, not a letter.
const NAME_LIMIT = 120;
const NOTES_LIMIT = 2000;
const SALARY_LIMIT = 10000000;

/**
 * The candidate the token names, and only the columns the sheet shows.
 *
 * The sheet shows a name, a candidate number, where the application came
 * from and the interview date. Nothing else about the person is the
 * interviewer's business, so nothing else is handed over.
 */
async function candidateForToken(supabase, token) {
  const { data, error } = await supabase
    .from('candidates')
    .select('id, serial, first_name, last_name, source, interview_date')
    .eq('public_token', token)
    .maybeSingle();
  if (error) throw error;
  return data || null;
}

/** The same answer for a token that is wrong and a token that is unknown. */
const notFound = () =>
  Response.json(
    { success: false, error: 'Interview record not found or link has expired.' },
    { status: 404 }
  );

export async function GET(request, { params }) {
  const token = String(params?.token || '');
  if (!TOKEN.test(token)) return notFound();

  try {
    const supabase = getSupabase();
    const candidate = await candidateForToken(supabase, token);
    if (!candidate) return notFound();
    return Response.json({ success: true, data: candidate });
  } catch (error) {
    // The internals go to the log, not to the visitor.
    console.error('the interview sheet could not be loaded:', error.message);
    return Response.json(
      { success: false, error: 'The interview sheet could not be loaded.' },
      { status: 500 }
    );
  }
}

/**
 * The evaluation the interviewer sends back.
 *
 * **The candidate is never taken from the request.** It comes from the token,
 * the same way the read got it — so an evaluation can only ever be filed
 * against the candidate the link is for. The old way, where the browser
 * posted a `candidate_id` of its own choosing with the anon key, let
 * anybody file an evaluation against anybody.
 *
 * The answers are checked here, at the boundary, because this route is
 * open to the world.
 */
export async function POST(request, { params }) {
  const token = String(params?.token || '');
  if (!TOKEN.test(token)) return notFound();

  let body;
  try {
    body = await request.json();
  } catch {
    return Response.json(
      { success: false, error: 'The evaluation could not be read.' },
      { status: 400 }
    );
  }

  const interviewerName = String(body?.interviewer_name || '').trim();
  if (!interviewerName || interviewerName.length > NAME_LIMIT) {
    return Response.json(
      { success: false, error: 'Please enter your name as the interviewer.' },
      { status: 400 }
    );
  }

  const given = body?.ratings || {};
  const ratings = {};
  for (const key of CRITERIA) {
    const value = Number(given[key]);
    if (!Number.isFinite(value) || value < 1 || value > 5) {
      return Response.json(
        { success: false, error: 'Each rating must be between 1 and 5.' },
        { status: 400 }
      );
    }
    ratings[key] = Math.round(value);
  }

  const recommendation = String(body?.recommendation || '');
  if (!RECOMMENDATIONS.includes(recommendation)) {
    return Response.json(
      { success: false, error: 'Please choose a hiring recommendation.' },
      { status: 400 }
    );
  }

  const notes = String(body?.notes || '').trim().slice(0, NOTES_LIMIT);
  const salary = (value) => {
    if (value === null || value === undefined || value === '') return null;
    const amount = Number(value);
    if (!Number.isFinite(amount) || amount < 0 || amount > SALARY_LIMIT) return undefined;
    return amount;
  };
  const expectedSalary = salary(body?.expected_salary);
  const currentSalary = salary(body?.current_salary);
  if (expectedSalary === undefined || currentSalary === undefined) {
    return Response.json(
      { success: false, error: 'A salary figure must be a number.' },
      { status: 400 }
    );
  }

  // The score is worked out here, from the ratings, rather than taken from
  // the request — the sheet shows the same number.
  const total = CRITERIA.reduce((sum, key) => sum + ratings[key], 0);
  const overall = Number((total / CRITERIA.length).toFixed(1));

  try {
    const supabase = getSupabase();
    const candidate = await candidateForToken(supabase, token);
    if (!candidate) return notFound();

    const { error } = await supabase.from('interview_evaluations').insert([
      {
        candidate_id: candidate.id,
        interviewer_name: interviewerName,
        ratings,
        overall_score: overall,
        expected_salary: expectedSalary,
        current_salary: currentSalary,
        recommendation,
        notes: notes || null,
      },
    ]);
    if (error) throw error;

    // **The salary the interviewer disclosed goes onto the candidate's own
    // record.** It never did: the old page wrote it from the browser, where
    // there is no rule letting the anon key update a candidate, and the error
    // was never checked — so the figures were silently dropped and the
    // recruiter had to ask for them again.
    //
    // Only the fields that were filled in are written. A blank one is left
    // as it is, because a blank means "not said", not "nothing".
    const salaryUpdate = {};
    if (expectedSalary !== null) salaryUpdate.expected_fixed_salary = expectedSalary;
    if (currentSalary !== null) salaryUpdate.current_salary = currentSalary;
    if (Object.keys(salaryUpdate).length) {
      const { error: updateError } = await supabase
        .from('candidates')
        .update(salaryUpdate)
        .eq('id', candidate.id);
      // The evaluation is already written, so a failure here is not a failed
      // submission — it is logged, and the figures are on the evaluation row
      // either way.
      if (updateError) {
        console.error('the salary could not be written onto the candidate:', updateError.message);
      }
    }

    return Response.json({ success: true, data: { overall_score: overall } });
  } catch (error) {
    console.error('the interview evaluation could not be saved:', error.message);
    return Response.json(
      { success: false, error: 'The evaluation could not be submitted. Please try again.' },
      { status: 500 }
    );
  }
}

/**
 * lib/petpoojaSession.js — the live Petpooja session, kept in the database.
 *
 * ## Why the session is kept at all
 *
 * Petpooja keeps a login alive on its side long after the browser that made it
 * is gone, and it **turns away a login that comes from an address it does not
 * recognise as the one holding that session**. So a login is not a thing that
 * can simply be repeated: the second attempt may be refused because the first
 * one succeeded.
 *
 * That is why the session is stored. Whatever needs Petpooja — the nightly
 * pull, the item master refresh, the closing-stock write — can pick the live
 * session up instead of logging in, and the login that does happen is one
 * login, not one per job.
 *
 * ## One session, one row, one place
 *
 * The row is **the** Petpooja session. Two features keeping two sessions would
 * be two live sessions for one account, and Petpooja turns away the second
 * login — so the reading, the writing and the nightly pull all share this row.
 *
 * The cookies are a live credential: this table is read and written through
 * the service role, and it is never exposed to the browser.
 */

export const PETPOOJA_SESSION_TABLE = 'petpooja_sync_session';

/**
 * The live session, if there is one.
 *
 * @param {object} supabase a service-role client
 * @param {{log?: (line: string) => void}} [options]
 * @returns {Promise<Array<object>|null>} the cookies, or null
 */
export async function loadPetpoojaSession(supabase, { log = () => {} } = {}) {
  try {
    const { data, error } = await supabase
      .from(PETPOOJA_SESSION_TABLE)
      .select('cookies')
      .eq('id', 1)
      .maybeSingle();
    if (error) throw error;
    const cookies = data?.cookies;
    if (!Array.isArray(cookies) || cookies.length === 0) return null;
    return cookies;
  } catch (error) {
    log(`  ℹ️ Could not read the saved session (${error?.message || error}).`);
    return null;
  }
}

/**
 * Keep the session, so the next run can start without a login.
 *
 * @param {object} supabase a service-role client
 * @param {Array<object>} cookies the cookies
 * @param {{log?: (line: string) => void}} [options]
 */
export async function savePetpoojaSession(supabase, cookies, { log = () => {} } = {}) {
  if (!Array.isArray(cookies) || cookies.length === 0) return;
  try {
    const { error } = await supabase
      .from(PETPOOJA_SESSION_TABLE)
      .upsert({ id: 1, cookies, updated_at: new Date().toISOString() }, { onConflict: 'id' });
    if (error) throw error;
  } catch (error) {
    // The job itself is fine; the session just will not survive to the next
    // run, and that run will log in for itself.
    log(`  ⚠️ Could not save the session for the next run: ${error?.message || error}`);
  }
}

/**
 * Let the session go.
 *
 * This is how a session that is in the way is released: Petpooja turns a
 * login away while another session is alive, and the way to get a fresh login
 * is to end the old one.
 *
 * @param {object} supabase a service-role client
 * @param {{log?: (line: string) => void}} [options]
 */
export async function clearPetpoojaSession(supabase, { log = () => {} } = {}) {
  try {
    const { error } = await supabase.from(PETPOOJA_SESSION_TABLE).delete().eq('id', 1);
    if (error) throw error;
  } catch (error) {
    log(`  ⚠️ Could not clear the saved session: ${error?.message || error}`);
  }
}

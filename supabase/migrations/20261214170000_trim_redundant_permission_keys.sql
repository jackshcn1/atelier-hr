-- ---------------------------------------------------------------------------
-- The person's own layer is an override, not a copy of the blanket.
-- ---------------------------------------------------------------------------
--
-- Every row in `employee_access` was carrying **a full copy of every key in
-- the catalogue** — sixty-six to seventy of them a person, and almost all of
-- them saying exactly what the blanket already said.
--
-- They were never a decision. The migration that made the blanket copied each
-- profile's whole map into the person's own layer, so a row that repeated the
-- blanket was made at that moment and has meant nothing since.
--
-- It had two consequences, and the second is the reason this file exists:
--
--   1. **A copy says nothing.** A row of sixty-nine keys, sixty-seven of
--      which are the blanket again, is not a person being given something
--      different — it is a photograph of the blanket.
--   2. **The blanket could not reach anybody.** A key the own layer carries
--      is the answer, whatever the blanket says — so changing the blanket
--      changed nobody. The matrix's "Everyone" column was a column that did
--      nothing, and the check that says "the blanket itself can be changed and
--      put back" had been failing because of it.
--
-- This file takes the copies away, and **it keeps every person's access
-- exactly as it is**. Nothing here changes what anybody may open.
--
-- ---------------------------------------------------------------------------
-- How the file knows that.
-- ---------------------------------------------------------------------------
--
-- For each person it works out three things and refuses to go on unless they
-- agree:
--
--   1. **The answer in force** — the blanket and the person's own layer put
--      together, by the same rule the application uses (`mergeAccess()` in
--      `lib/permissions.js`).
--   2. **The answer the database already holds** — `profiles.permissions`,
--      which is what the routes read and what the row-level checks read
--      (`has_permission()`). If the two do not match, the rule has drifted
--      and **the migration stops**, rather than quietly changing somebody's
--      access on the strength of a rule it is not sure of.
--   3. **The answer after the trim** — worked out from the smaller own
--      layer. If that is not the same as the answer in force, the migration
--      stops.
--
-- So the migration cannot change anybody's access: it either leaves the
-- answer alone, or it refuses to run.
--
-- ---------------------------------------------------------------------------
-- What a key has to earn to stay.
-- ---------------------------------------------------------------------------
--
-- A key is only kept when it is **doing something**:
--
--   1. **The person was told otherwise** — their own answer differs from
--      the blanket's. They have something everybody does not, or they are shut
--      out of something everybody has.
--   2. **The key is holding a door shut.** A power carries what it needs to
--      be used — "may raise a quote" carries "may read the quote book" — and
--      a person who was told *not* to read the book keeps that refusal even
--      when the blanket says nothing about the book at all.
--
-- **A key that merely equals the blanket can still be doing work**, which is
-- why this is worked out against the real merge and never by comparing keys.
--
-- ---------------------------------------------------------------------------
-- The super admin can still set a person apart, one key at a time.
-- ---------------------------------------------------------------------------
--
-- The matrix writes to this table, and it writes **one key** — so a person's
-- own layer stays small, and the blanket governs everything the owner has not
-- touched. The answer in force is not written by this migration at all: it is
-- already in `profiles.permissions`, and this file proves it is still right.

-- ---------------------------------------------------------------------------
-- The rule, in the database's own words.
-- ---------------------------------------------------------------------------
--
-- `mergeAccess()` in `lib/permissions.js` is the one rule for putting the
-- blanket and a person's own layer together. This is the same rule, so the
-- migration can work the answer out without asking the application:
--
--     the two layers together, the person's own winning
--     and a granted power carrying what it needs to be used
--
-- **The carried powers are the four the catalogue declares** — the
-- `writeImplies` in `lib/permissions.js`. They are written down here rather
-- than read from the application, because a migration has to stand on its own;
-- and because the migration checks its own work against the answer the
-- database already holds, a list that no longer matched would stop the
-- migration rather than quietly change somebody's access.
-- ---------------------------------------------------------------------------
create or replace function public.access_merge(blanket jsonb, own jsonb) returns jsonb
language plpgsql immutable
set search_path = public
as $$
declare
  merged    jsonb;
  power_key text;
  power_val jsonb;
  carried   text;
  carries   jsonb := jsonb_build_object(
    'write_logbook',         jsonb_build_array('view_logbook'),
    'enter_bills',           jsonb_build_array('view_standing_costs'),
    'manage_quotes',         jsonb_build_array('view_quotes'),
    'manage_quote_settings', jsonb_build_array('view_quotes')
  );
begin
  merged := coalesce(blanket, '{}'::jsonb) || coalesce(own, '{}'::jsonb);

  -- The keys as they stood when the two layers were put together. A power
  -- granted here carries what it needs to be used — unless the person was told
  -- otherwise for that key, and their own answer wins.
  for power_key, power_val in select * from jsonb_each(merged) loop
    if power_val <> 'true'::jsonb then continue; end if;
    for carried in
      select jsonb_array_elements_text(coalesce(carries -> power_key, '[]'::jsonb))
    loop
      if coalesce(own, '{}'::jsonb) ? carried then continue; end if;
      merged := merged || jsonb_build_object(carried, 'true'::jsonb);
    end loop;
  end loop;

  return merged;
end;
$$;

comment on function public.access_merge(jsonb, jsonb) is
  'The blanket and a person''s own layer put together — the same rule as mergeAccess() in lib/permissions.js.';

-- ---------------------------------------------------------------------------
-- The smallest own layer that gives the same answer.
--
-- Each key is taken away in turn and the answer worked out again. A key that
-- can be taken away without moving the answer is a copy of the blanket, and it
-- goes. A key that cannot is doing something, and it stays.
--
-- The keys are taken in alphabetical order, so the answer does not depend on
-- the order they happened to be written in — and so this and the
-- application's own rule (`lib/accessTrim.js`) agree exactly.
-- ---------------------------------------------------------------------------
create or replace function public.access_trim(blanket jsonb, own jsonb) returns jsonb
language plpgsql immutable
set search_path = public
as $$
declare
  target jsonb := public.access_merge(blanket, own);
  keep   jsonb := coalesce(own, '{}'::jsonb);
  key    text;
  trial  jsonb;
begin
  for key in
    select k from jsonb_object_keys(keep) as k order by k collate "C"
  loop
    trial := keep - key;
    if public.access_merge(blanket, trial) = target then
      keep := trial;
    end if;
  end loop;
  return keep;
end;
$$;

comment on function public.access_trim(jsonb, jsonb) is
  'The smallest own layer that gives exactly the same answer in force as the layer it was made from.';

-- ---------------------------------------------------------------------------
-- The trim itself.
-- ---------------------------------------------------------------------------
do $$
declare
  blanket      jsonb;
  person       record;
  answer_now   jsonb;
  answer_after jsonb;
  trimmed      jsonb;
  in_force     jsonb;
  people       int := 0;
  keys_left    int := 0;
  keys_before  int := 0;
begin
  select coalesce(s.blanket, '{}'::jsonb) into blanket
  from public.access_settings s where s.id = 1;

  for person in
    select subject, kind, permissions from public.employee_access order by subject
  loop
    answer_now := public.access_merge(blanket, person.permissions);
    trimmed    := public.access_trim(blanket, person.permissions);

    -- **The answer the database already holds** for this person — the one the
    -- routes and the row-level checks read. If the rule here does not give
    -- the same answer, the rule has drifted and the migration stops.
    in_force := null;
    select p.permissions into in_force
    from public.profiles p
    where (person.kind = 'employee' and p.employee_id is not null
           and p.employee_id::text = person.subject)
       or (person.kind = 'account' and p.id::text = person.subject)
    limit 1;

    if in_force is not null and in_force <> answer_now then
      raise exception
        'The answer in force for % does not match the two layers put together. The migration stops rather than change anybody''s access.',
        person.subject;
    end if;

    answer_after := public.access_merge(blanket, trimmed);
    if answer_after <> answer_now then
      raise exception
        'Trimming % would change the answer in force. The migration stops.',
        person.subject;
    end if;

    if trimmed = '{}'::jsonb then
      -- Nothing of their own left: the blanket is the whole of their answer,
      -- and an empty row would only be clutter.
      delete from public.employee_access where subject = person.subject;
    else
      update public.employee_access
      set permissions = trimmed, updated_at = now()
      where subject = person.subject;
    end if;

    people      := people + 1;
    keys_before := keys_before + (select count(*) from jsonb_object_keys(person.permissions));
    keys_left   := keys_left + (select count(*) from jsonb_object_keys(trimmed));
  end loop;

  raise notice
    'Trimmed % people''s own layer: % keys down to % — and not one answer in force moved.',
    people, keys_before, keys_left;
end;
$$;

-- The two helpers are left in place: the rule they carry is the rule the
-- site uses, and a check reads them to prove the two agree.

-- Leave legacy device rows and their spending untouched. Only new sign-ins have login_name.
alter table mudex.codes
  add column participant_id uuid default gen_random_uuid() not null unique,
  add column login_name text,
  add column password_hash text,
  add column login_failures integer not null default 0,
  add column retry_after timestamptz,
  add constraint mudex_participant_unique unique (cohort_id, login_name);

-- Called only by the relay. The supplied digest has a fixed byte length for bcrypt.
create function mudex.enter_training(p_entry text, p_name text, p_digest text, p_budget numeric)
returns table(outcome text, token text, participant uuid, title text, deadline timestamptz)
language plpgsql security invoker set search_path = '' as $$
declare
  training mudex.cohorts%rowtype;
  person mudex.codes%rowtype;
  login text := lower(btrim(p_name));
  created boolean := false;
begin
  if login is null or length(login) not between 1 and 20 or p_digest is null or p_digest !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid identity';
  end if;
  select * into training from mudex.cohorts where entry_code = p_entry for share;
  if not found or training.closed or training.ends_at <= now() then
    outcome := 'closed'; return next; return;
  end if;
  select * into person from mudex.codes where cohort_id=training.id and login_name=login for update;
  if not found then
    insert into mudex.codes(code, label, budget_usd, expires_at, cohort_id, trainee_name, login_name, password_hash)
    values ('MDX-' || upper(encode(extensions.gen_random_bytes(24),'hex')), p_name, p_budget, training.ends_at,
            training.id, p_name, login, extensions.crypt(p_digest, extensions.gen_salt('bf',10)))
    on conflict (cohort_id, login_name) do nothing returning * into person;
    created := found;
    if not created then
      select * into strict person from mudex.codes where cohort_id=training.id and login_name=login for update;
    end if;
  end if;
  if person.disabled or person.expires_at <= now() then
    outcome := 'disabled'; return next; return;
  end if;
  if person.retry_after > now() then
    outcome := 'wait'; return next; return;
  end if;
  if not created and (person.password_hash is null or extensions.crypt(p_digest,person.password_hash) is distinct from person.password_hash) then
    update mudex.codes set login_failures=(login_failures+1)%5,
      retry_after=case when login_failures>=4 then now()+interval '1 minute' end
      where participant_id=person.participant_id;
    outcome := 'denied'; return next; return;
  end if;
  if person.login_failures<>0 or person.retry_after is not null then
    update mudex.codes set login_failures=0, retry_after=null where participant_id=person.participant_id;
  end if;
  outcome := case when created then 'new' else 'return' end;
  token := person.code; participant := person.participant_id;
  title := training.name; deadline := training.ends_at;
  return next;
end;
$$;
revoke all on function mudex.enter_training(text,text,text,numeric) from public,anon,authenticated;

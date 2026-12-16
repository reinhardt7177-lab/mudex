-- Exercise the real charge function without retaining any test training, accounts or usage.
begin;
do $$
declare
  entry text := gen_random_uuid()::text;
  a record; b record; again record;
  training uuid;
begin
  insert into mudex.cohorts(name,entry_code,ends_at) values ('participant test',entry,now()+interval '1 hour') returning id into training;
  select * into a from mudex.enter_training(entry,'A',repeat('a',64),5);
  select * into b from mudex.enter_training(entry,'B',repeat('b',64),5);
  if a.outcome<>'new' or b.outcome<>'new' or a.token=b.token or a.participant=b.participant then raise exception 'Shared identity'; end if;
  perform mudex.charge(a.token,'fixture',0,0,0,1.23);
  perform mudex.charge(b.token,'fixture',0,0,0,0.45);
  select * into again from mudex.enter_training(entry,'a',repeat('a',64),5);
  if again.outcome<>'return' or again.token is distinct from a.token
    or (select spent_usd from mudex.codes where code=again.token) is distinct from 1.23
    or (select spent_usd from mudex.codes where code=b.token) is distinct from 0.45
    or (select sum(spent_usd) from mudex.codes where cohort_id=training) is distinct from 1.68
    then raise exception 'Incorrect spend'; end if;
  for i in 1..5 loop
    select * into again from mudex.enter_training(entry,'A',repeat('b',64),5);
    if again.outcome<>'denied' or again.token is not null then raise exception 'Wrong password accepted'; end if;
  end loop;
  if (select outcome from mudex.enter_training(entry,'A',repeat('a',64),5))<>'wait' then raise exception 'Missing retry delay'; end if;
  update mudex.codes set disabled=true where participant_id=b.participant;
  if (select outcome from mudex.enter_training(entry,'B',repeat('b',64),5))<>'disabled' then raise exception 'Disabled account rejoined'; end if;
  update mudex.cohorts set closed=true where id=training;
  if (select outcome from mudex.enter_training(entry,'C',repeat('c',64),5))<>'closed' then raise exception 'Closed training accepted'; end if;
end $$;
select 'participant isolation and charging passed' as result;
rollback;

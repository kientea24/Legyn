-- Apply after migration 003. Fresh installations use schema.sql.
begin;
alter table public.hunter_bounties add column host_story text not null default '' check(length(host_story)<=5000);
update public.hunter_bounties set status='pending',review_note='Please add your personal story so the community can understand who they are helping, then resubmit.' where reward_type='volunteer' and status<>'completed';
alter table public.hunter_bounties add constraint hunter_volunteer_story_required
check(reward_type<>'volunteer' or status not in ('published','completed') or length(trim(host_story))>=80) not valid;
create or replace function public.hunter_save_bounty(p_id uuid,p_data jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_skills text[];
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text,0));
  if not exists(select 1 from auth.users where id=auth.uid() and email_confirmed_at is not null) then raise exception 'Verify your email first'; end if;
  if (select count(*) from public.hunter_bounties where owner_id=auth.uid() and created_at>now()-interval '1 day')>=10 and p_id is null then raise exception 'Daily bounty limit reached'; end if;
  if (p_data->>'deadline')::timestamptz<=now() then raise exception 'Choose a future deadline'; end if;
  if jsonb_typeof(coalesce(p_data->'details','{}'::jsonb))<>'object' then raise exception 'Invalid listing details'; end if;
  if exists(select 1 from jsonb_each(coalesce(p_data->'details','{}'::jsonb)) d
    where d.key not in ('eligibility','resources','terms','contact_url','announcement_date') or jsonb_typeof(d.value)<>'string')
    then raise exception 'Invalid detail field'; end if;
  if coalesce(p_data->'details'->>'contact_url','')<>'' and (p_data->'details'->>'contact_url') !~ '^https?://' then raise exception 'Use an HTTP or HTTPS contact URL'; end if;
  if coalesce(p_data->'details'->>'announcement_date','')<>'' and (p_data->'details'->>'announcement_date')::date < (p_data->>'deadline')::timestamptz::date then raise exception 'Announcement must be after the deadline'; end if;
  if p_data->>'reward_type'='volunteer' then
    if length(trim(coalesce(p_data->>'host_story',''))) not between 80 and 5000 then raise exception 'Pay It Forward hosts must tell their story in 80-5000 characters'; end if;
    if length(trim(coalesce(p_data->>'host_name','')))=0 then raise exception 'Pay It Forward hosts must provide their name'; end if;
    if not exists(select 1 from storage.objects o where o.bucket_id='hunter-host-photos'
      and o.name=p_data->>'host_photo_path' and split_part(o.name,'/',1)=auth.uid()::text
      and o.metadata->>'mimetype'='image/jpeg' and (o.metadata->>'size')::bigint between 1 and 2097152)
    then raise exception 'Upload your face photo before submitting a Pay It Forward bounty'; end if;
  end if;
  select array_agg(value) into v_skills from jsonb_array_elements_text(p_data->'skills');
  if exists(select 1 from unnest(v_skills) s where length(s)>80 or length(trim(s))=0) then raise exception 'Invalid skill'; end if;
  if p_id is null then
    insert into public.hunter_bounties(owner_id,startup,website,title,category,description,deliverables,criteria,skills,reward_type,amount,currency,reward_terms,deadline,host_name,host_story,host_photo_path,details)
    values(auth.uid(),p_data->>'startup',p_data->>'website',p_data->>'title',p_data->>'category',p_data->>'description',p_data->>'deliverables',p_data->>'criteria',v_skills,p_data->>'reward_type',(p_data->>'amount')::numeric,coalesce(p_data->>'currency',''),p_data->>'reward_terms',(p_data->>'deadline')::timestamptz,coalesce(p_data->>'host_name',''),coalesce(p_data->>'host_story',''),p_data->>'host_photo_path',coalesce(p_data->'details','{}'::jsonb)) returning id into v_id;
  else
    update public.hunter_bounties set host_story=coalesce(p_data->>'host_story',''),details=coalesce(p_data->'details','{}'::jsonb),host_name=coalesce(p_data->>'host_name',''),host_photo_path=p_data->>'host_photo_path',startup=p_data->>'startup',website=p_data->>'website',title=p_data->>'title',category=p_data->>'category',description=p_data->>'description',deliverables=p_data->>'deliverables',criteria=p_data->>'criteria',skills=v_skills,reward_type=p_data->>'reward_type',amount=(p_data->>'amount')::numeric,currency=coalesce(p_data->>'currency',''),reward_terms=p_data->>'reward_terms',deadline=(p_data->>'deadline')::timestamptz,status='pending',review_note=null,updated_at=now()
    where id=p_id and owner_id=auth.uid() and status<>'completed'
    -- Hosts may add their portrait after submissions, but cannot rewrite the work or reward.
    and (not exists(select 1 from public.hunter_submissions_data s where s.bounty_id=p_id)
      or (startup,website,title,category,description,deliverables,criteria,skills,reward_type,amount,currency,reward_terms,deadline,details)
      is not distinct from (p_data->>'startup',p_data->>'website',p_data->>'title',p_data->>'category',p_data->>'description',p_data->>'deliverables',p_data->>'criteria',v_skills,p_data->>'reward_type',(p_data->>'amount')::numeric,coalesce(p_data->>'currency',''),p_data->>'reward_terms',(p_data->>'deadline')::timestamptz,coalesce(p_data->'details','{}'::jsonb)))
    returning id into v_id;
    if v_id is null then raise exception 'Cannot edit this bounty: ownership, completion, or existing submissions prevent changes'; end if;
  end if;
  insert into public.hunter_host_contacts values(v_id,p_data->>'contact_email',coalesce(p_data->>'availability',''))
  on conflict(bounty_id) do update set contact_email=excluded.contact_email,availability=excluded.availability;
  return v_id;
end;
$$;

create or replace function public.hunter_review(p_id uuid,p_status text,p_note text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.hunter_admin_verified() then raise exception 'Admin access with MFA required'; end if;
  if p_status not in ('interview','published','rejected') or p_status is null then raise exception 'Invalid decision'; end if;
  if p_note is null or length(trim(p_note))=0 or length(p_note)>3000 then raise exception 'Review notes required'; end if;
  if p_status='published' and exists(select 1 from public.hunter_bounties where id=p_id and reward_type='volunteer' and length(trim(host_story))<80) then raise exception 'The host must add their story before publication'; end if;
  update public.hunter_bounties set status=p_status,review_note=case when p_status='published' then null else p_note end,updated_at=now()
  where id=p_id and status in ('pending','interview','rejected') and owner_id<>auth.uid() and (p_status<>'published' or deadline>now());
  if not found then raise exception 'Bounty cannot be reviewed (state, deadline, or self-review)'; end if;
  insert into public.hunter_review_log(bounty_id,reviewer_id,decision,note) values(p_id,auth.uid(),p_status,p_note);
end;
$$;


commit;

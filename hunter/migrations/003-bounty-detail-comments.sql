begin;
alter table public.hunter_bounties add column details jsonb not null default '{}' check(jsonb_typeof(details)='object' and length(details::text)<=30000);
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
    if length(trim(coalesce(p_data->>'host_name','')))=0 then raise exception 'Pay It Forward hosts must provide their name'; end if;
    if not exists(select 1 from storage.objects o where o.bucket_id='hunter-host-photos'
      and o.name=p_data->>'host_photo_path' and split_part(o.name,'/',1)=auth.uid()::text
      and o.metadata->>'mimetype'='image/jpeg' and (o.metadata->>'size')::bigint between 1 and 2097152)
    then raise exception 'Upload your face photo before submitting a Pay It Forward bounty'; end if;
  end if;
  select array_agg(value) into v_skills from jsonb_array_elements_text(p_data->'skills');
  if exists(select 1 from unnest(v_skills) s where length(s)>80 or length(trim(s))=0) then raise exception 'Invalid skill'; end if;
  if p_id is null then
    insert into public.hunter_bounties(owner_id,startup,website,title,category,description,deliverables,criteria,skills,reward_type,amount,currency,reward_terms,deadline,host_name,host_photo_path,details)
    values(auth.uid(),p_data->>'startup',p_data->>'website',p_data->>'title',p_data->>'category',p_data->>'description',p_data->>'deliverables',p_data->>'criteria',v_skills,p_data->>'reward_type',(p_data->>'amount')::numeric,coalesce(p_data->>'currency',''),p_data->>'reward_terms',(p_data->>'deadline')::timestamptz,coalesce(p_data->>'host_name',''),p_data->>'host_photo_path',coalesce(p_data->'details','{}'::jsonb)) returning id into v_id;
  else
    update public.hunter_bounties set details=coalesce(p_data->'details','{}'::jsonb),host_name=coalesce(p_data->>'host_name',''),host_photo_path=p_data->>'host_photo_path',startup=p_data->>'startup',website=p_data->>'website',title=p_data->>'title',category=p_data->>'category',description=p_data->>'description',deliverables=p_data->>'deliverables',criteria=p_data->>'criteria',skills=v_skills,reward_type=p_data->>'reward_type',amount=(p_data->>'amount')::numeric,currency=coalesce(p_data->>'currency',''),reward_terms=p_data->>'reward_terms',deadline=(p_data->>'deadline')::timestamptz,status='pending',review_note=null,updated_at=now()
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


create table public.hunter_comments_data (
  id uuid primary key default gen_random_uuid(),
  bounty_id uuid not null references public.hunter_bounties(id) on delete cascade,
  user_id uuid not null references auth.users(id),
  display_name text not null,
  body text not null check(length(trim(body)) between 1 and 3000),
  parent_id uuid,
  created_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique(id,bounty_id),
  foreign key(parent_id,bounty_id) references public.hunter_comments_data(id,bounty_id)
);
create index hunter_comments_bounty on public.hunter_comments_data(bounty_id,created_at);
create index hunter_comments_author on public.hunter_comments_data(user_id,created_at);
alter table public.hunter_comments_data enable row level security;
revoke all on public.hunter_comments_data from anon,authenticated;

create function public.hunter_comments(p_bounty uuid)
returns table(id uuid,parent_id uuid,display_name text,body text,created_at timestamptz,deleted_at timestamptz,author_role text,can_delete boolean)
language sql stable security definer set search_path = '' as $$
  select c.id,c.parent_id,case when c.deleted_at is null then c.display_name else '' end,
    case when c.deleted_at is null then c.body else '' end,c.created_at,c.deleted_at,
    case when c.deleted_at is not null then '' when c.user_id=b.owner_id then 'Host'
      when exists(select 1 from public.hunter_admins a where a.user_id=c.user_id) then 'Core team' else '' end,
    coalesce(c.user_id=auth.uid() or public.hunter_admin_verified(),false)
  from public.hunter_comments_data c join public.hunter_bounties b on b.id=c.bounty_id
  where b.id=p_bounty and (b.status in ('published','completed') or b.owner_id=auth.uid() or public.hunter_admin_verified())
  order by c.created_at,c.id;
$$;

create function public.hunter_post_comment(p_bounty uuid,p_body text,p_parent uuid default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_name text; v_id uuid;
begin
  if auth.uid() is null then raise exception 'Sign in to comment'; end if;
  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text,0));
  select left(coalesce(nullif(trim(raw_user_meta_data->>'display_name'),''),'Builder'),80) into v_name
    from auth.users where id=auth.uid() and email_confirmed_at is not null;
  if v_name is null then raise exception 'Verify your email before commenting'; end if;
  if not exists(select 1 from public.hunter_bounties where id=p_bounty and status in ('published','completed')) then raise exception 'Comments are available on approved bounties'; end if;
  if p_parent is not null and not exists(select 1 from public.hunter_comments_data where id=p_parent and bounty_id=p_bounty and parent_id is null) then raise exception 'Reply to a top-level comment on this bounty'; end if;
  if (select count(*) from public.hunter_comments_data where user_id=auth.uid() and created_at>now()-interval '1 day')>=30 then raise exception 'Daily comment limit reached'; end if;
  insert into public.hunter_comments_data(bounty_id,user_id,display_name,body,parent_id)
    values(p_bounty,auth.uid(),v_name,trim(p_body),p_parent) returning id into v_id;
  return v_id;
end;
$$;

create function public.hunter_remove_comment(p_comment uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  update public.hunter_comments_data set deleted_at=now(),body='[removed]'
    where id=p_comment and deleted_at is null and (user_id=auth.uid() or public.hunter_admin_verified());
  if not found then raise exception 'You cannot remove this comment'; end if;
end;
$$;
revoke execute on function public.hunter_comments(uuid),public.hunter_post_comment(uuid,text,uuid),public.hunter_remove_comment(uuid) from public,anon;
grant execute on function public.hunter_comments(uuid) to anon,authenticated;
grant execute on function public.hunter_post_comment(uuid,text,uuid),public.hunter_remove_comment(uuid) to authenticated;

commit;

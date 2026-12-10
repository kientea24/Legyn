-- Run once in the Supabase SQL editor. Public keys are safe only with these policies.
begin;
create table public.hunter_admins (user_id uuid primary key references auth.users(id) on delete cascade);
alter table public.hunter_admins enable row level security;
revoke all on public.hunter_admins from anon, authenticated;

create function public.hunter_is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.hunter_admins where user_id = auth.uid());
$$;
create function public.hunter_admin_verified() returns boolean
language sql stable security definer set search_path = '' as $$
  select public.hunter_is_admin() and (auth.jwt()->>'aal') = 'aal2';
$$;

create table public.hunter_bounties (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id),
  startup text not null check(length(startup) between 1 and 100),
  host_name text not null default '' check(length(host_name)<=100),
  host_story text not null default '' check(length(host_story)<=5000),
  host_photo_path text check(length(host_photo_path)<=200),
  website text not null check(website ~ '^https?://' and length(website)<=500),
  title text not null check(length(title) between 8 and 140),
  category text not null check(category in ('Development','Design','Content','Marketing','Other')),
  description text not null check(length(description) between 30 and 10000),
  deliverables text not null check(length(deliverables) between 20 and 10000),
  criteria text not null check(length(criteria) between 10 and 5000),
  skills text[] not null check(cardinality(skills) between 1 and 15),
  reward_type text not null check(reward_type in ('cash','crypto','equity','volunteer')),
  amount numeric not null check(amount>=0 and amount<1000000000),
  currency text not null default '' check(length(currency)<=80),
  reward_terms text not null check(length(reward_terms) between 20 and 5000),
  details jsonb not null default '{}' check(jsonb_typeof(details)='object' and length(details::text)<=30000),
  deadline timestamptz not null,
  status text not null default 'pending' check(status in ('pending','interview','published','rejected','completed')),
  review_note text check(length(review_note)<=3000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check((reward_type='volunteer' and amount=0) or (reward_type<>'volunteer' and amount>0)),
  check(reward_type<>'equity' or amount<=100),
  check(reward_type<>'volunteer' or status not in ('published','completed') or length(trim(host_story))>=80),
  check(reward_type<>'volunteer' or (length(trim(host_name))>0 and host_photo_path is not null)),
  check(reward_type not in ('cash','crypto') or length(trim(currency))>0)
);
create table public.hunter_host_contacts (
  bounty_id uuid primary key references public.hunter_bounties on delete cascade,
  contact_email text not null check(length(contact_email)<=254 and contact_email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'),
  availability text not null default '' check(length(availability)<=500)
);
create table public.hunter_submissions_data (
  id uuid primary key default gen_random_uuid(),
  bounty_id uuid not null references public.hunter_bounties on delete cascade,
  user_id uuid not null references auth.users(id),
  display_name text not null check(length(display_name) between 1 and 80),
  title text not null check(length(title) between 1 and 140),
  url text not null check(url ~ '^https?://' and length(url)<=2000),
  pitch text not null check(length(pitch) between 20 and 5000),
  is_public boolean not null default true,
  status text not null default 'submitted' check(status in ('submitted','selected')),
  created_at timestamptz not null default now(),
  unique(bounty_id,user_id)
);
create unique index hunter_one_winner on public.hunter_submissions_data(bounty_id) where status='selected';
create index hunter_owner on public.hunter_bounties(owner_id);
create index hunter_board on public.hunter_bounties(status,deadline);
create index hunter_submission_bounty on public.hunter_submissions_data(bounty_id);
create index hunter_submission_user on public.hunter_submissions_data(user_id);

create table public.hunter_review_log (
  id bigint generated always as identity primary key,
  bounty_id uuid not null references public.hunter_bounties,
  reviewer_id uuid not null references auth.users(id),
  decision text not null,
  note text not null,
  created_at timestamptz not null default now()
);
alter table public.hunter_bounties enable row level security;
alter table public.hunter_host_contacts enable row level security;
alter table public.hunter_submissions_data enable row level security;
alter table public.hunter_review_log enable row level security;
revoke all on public.hunter_bounties,public.hunter_host_contacts,public.hunter_submissions_data,public.hunter_review_log from anon,authenticated;
grant select on public.hunter_bounties to anon,authenticated;
grant select on public.hunter_host_contacts,public.hunter_submissions_data,public.hunter_review_log to authenticated;
create policy hunter_read_board on public.hunter_bounties for select using (
  status in ('published','completed') or owner_id=auth.uid() or public.hunter_admin_verified()
);
create policy hunter_read_contacts on public.hunter_host_contacts for select to authenticated using (
  public.hunter_admin_verified() or exists(select 1 from public.hunter_bounties b where b.id=bounty_id and b.owner_id=auth.uid())
);
create policy hunter_read_own_submissions on public.hunter_submissions_data for select to authenticated using(user_id=auth.uid());
create policy hunter_read_log on public.hunter_review_log for select to authenticated using(public.hunter_admin_verified());

-- A private, immutable portrait upload. Approved listing photos can be fetched with signed URLs.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('hunter-host-photos','hunter-host-photos',false,2097152,array['image/jpeg']);
create policy hunter_photo_read on storage.objects for select to anon,authenticated using (
  bucket_id='hunter-host-photos' and (
    split_part(name,'/',1)=auth.uid()::text or public.hunter_admin_verified()
    or exists(select 1 from public.hunter_bounties b where b.host_photo_path=name and b.status in ('published','completed'))
  )
);
create policy hunter_photo_upload on storage.objects for insert to authenticated with check (
  bucket_id='hunter-host-photos' and split_part(name,'/',1)=auth.uid()::text
  and name ~ '^[0-9a-f-]+/[0-9a-f-]+[.]jpg$'
);
create policy hunter_photo_cleanup on storage.objects for delete to authenticated using (
  bucket_id='hunter-host-photos' and split_part(name,'/',1)=auth.uid()::text
  and not exists(select 1 from public.hunter_bounties b where b.host_photo_path=name)
);

create function public.hunter_save_bounty(p_id uuid,p_data jsonb) returns uuid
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

create function public.hunter_review(p_id uuid,p_status text,p_note text) returns void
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

create function public.hunter_submit(p_bounty uuid,p_title text,p_url text,p_pitch text,p_public boolean) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_name text;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text,0));
  select left(coalesce(nullif(raw_user_meta_data->>'display_name',''),'Builder'),80) into v_name from auth.users where id=auth.uid() and email_confirmed_at is not null;
  if v_name is null then raise exception 'Verify your email first'; end if;
  perform 1 from public.hunter_bounties where id=p_bounty and status='published' and deadline>now() and owner_id<>auth.uid() for update;
  if not found then raise exception 'Bounty is closed, unavailable, or owned by you'; end if;
  if (select count(*) from public.hunter_submissions_data where user_id=auth.uid() and created_at>now()-interval '1 day')>=30 then raise exception 'Daily submission limit reached'; end if;
  insert into public.hunter_submissions_data(bounty_id,user_id,display_name,title,url,pitch,is_public)
  values(p_bounty,auth.uid(),v_name,p_title,p_url,p_pitch,coalesce(p_public,false)) returning id into v_id;
  return v_id;
end;
$$;

-- Public projection excludes user IDs; only participants and verified reviewers see contact email.
create function public.hunter_submissions(p_bounty uuid)
returns table(id uuid,title text,url text,pitch text,display_name text,status text,created_at timestamptz,contact_email text)
language sql stable security definer set search_path = '' as $$
  select s.id,s.title,s.url,s.pitch,s.display_name,s.status,s.created_at,
    case when b.owner_id=auth.uid() or s.user_id=auth.uid() or public.hunter_admin_verified() then u.email else null end
  from public.hunter_submissions_data s
  join public.hunter_bounties b on b.id=s.bounty_id
  join auth.users u on u.id=s.user_id
  where b.id=p_bounty and (
    (b.status in ('published','completed') and s.is_public)
    or b.owner_id=auth.uid() or s.user_id=auth.uid() or public.hunter_admin_verified()
  ) order by s.created_at desc;
$$;

create function public.hunter_select_submission(p_submission uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_bounty uuid;
begin
  select bounty_id into v_bounty from public.hunter_submissions_data where id=p_submission;
  perform 1 from public.hunter_bounties where id=v_bounty and owner_id=auth.uid() and status='published' for update;
  if not found then raise exception 'Only the host can select work for an open bounty'; end if;
  update public.hunter_submissions_data set status='selected' where id=p_submission;
  update public.hunter_bounties set status='completed',updated_at=now() where id=v_bounty;
end;
$$;

revoke execute on function public.hunter_save_bounty(uuid,jsonb),public.hunter_review(uuid,text,text),public.hunter_submit(uuid,text,text,text,boolean),public.hunter_select_submission(uuid) from public,anon;
grant execute on function public.hunter_save_bounty(uuid,jsonb),public.hunter_review(uuid,text,text),public.hunter_submit(uuid,text,text,text,boolean),public.hunter_select_submission(uuid) to authenticated;
revoke execute on function public.hunter_is_admin(),public.hunter_admin_verified(),public.hunter_submissions(uuid) from public;
grant execute on function public.hunter_is_admin(),public.hunter_admin_verified(),public.hunter_submissions(uuid) to anon,authenticated;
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

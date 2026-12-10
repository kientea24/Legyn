-- Upgrade an existing Hunter database. Fresh projects run schema.sql instead.
begin;
alter table public.hunter_bounties add column host_name text not null default '' check(length(host_name)<=100);
alter table public.hunter_bounties add column host_photo_path text check(length(host_photo_path)<=200);
-- Existing volunteer listings return to review until their hosts add a photo.
update public.hunter_bounties set status='pending',review_note='Please add your name and face photo, then resubmit for Core team approval.' where reward_type='volunteer' and status<>'completed';
alter table public.hunter_bounties add constraint hunter_volunteer_photo_required
check(reward_type<>'volunteer' or (length(trim(host_name))>0 and host_photo_path is not null)) not valid;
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

create or replace function public.hunter_save_bounty(p_id uuid,p_data jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_skills text[];
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text,0));
  if not exists(select 1 from auth.users where id=auth.uid() and email_confirmed_at is not null) then raise exception 'Verify your email first'; end if;
  if (select count(*) from public.hunter_bounties where owner_id=auth.uid() and created_at>now()-interval '1 day')>=10 and p_id is null then raise exception 'Daily bounty limit reached'; end if;
  if (p_data->>'deadline')::timestamptz<=now() then raise exception 'Choose a future deadline'; end if;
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
    insert into public.hunter_bounties(owner_id,startup,website,title,category,description,deliverables,criteria,skills,reward_type,amount,currency,reward_terms,deadline,host_name,host_photo_path)
    values(auth.uid(),p_data->>'startup',p_data->>'website',p_data->>'title',p_data->>'category',p_data->>'description',p_data->>'deliverables',p_data->>'criteria',v_skills,p_data->>'reward_type',(p_data->>'amount')::numeric,coalesce(p_data->>'currency',''),p_data->>'reward_terms',(p_data->>'deadline')::timestamptz,coalesce(p_data->>'host_name',''),p_data->>'host_photo_path') returning id into v_id;
  else
    update public.hunter_bounties set host_name=coalesce(p_data->>'host_name',''),host_photo_path=p_data->>'host_photo_path',startup=p_data->>'startup',website=p_data->>'website',title=p_data->>'title',category=p_data->>'category',description=p_data->>'description',deliverables=p_data->>'deliverables',criteria=p_data->>'criteria',skills=v_skills,reward_type=p_data->>'reward_type',amount=(p_data->>'amount')::numeric,currency=coalesce(p_data->>'currency',''),reward_terms=p_data->>'reward_terms',deadline=(p_data->>'deadline')::timestamptz,status='pending',review_note=null,updated_at=now()
    where id=p_id and owner_id=auth.uid() and status<>'completed'
    -- Hosts may add their portrait after submissions, but cannot rewrite the work or reward.
    and (not exists(select 1 from public.hunter_submissions_data s where s.bounty_id=p_id)
      or (startup,website,title,category,description,deliverables,criteria,skills,reward_type,amount,currency,reward_terms,deadline)
      is not distinct from (p_data->>'startup',p_data->>'website',p_data->>'title',p_data->>'category',p_data->>'description',p_data->>'deliverables',p_data->>'criteria',v_skills,p_data->>'reward_type',(p_data->>'amount')::numeric,coalesce(p_data->>'currency',''),p_data->>'reward_terms',(p_data->>'deadline')::timestamptz))
    returning id into v_id;
    if v_id is null then raise exception 'Cannot edit this bounty: ownership, completion, or existing submissions prevent changes'; end if;
  end if;
  insert into public.hunter_host_contacts values(v_id,p_data->>'contact_email',coalesce(p_data->>'availability',''))
  on conflict(bounty_id) do update set contact_email=excluded.contact_email,availability=excluded.availability;
  return v_id;
end;
$$;


commit;

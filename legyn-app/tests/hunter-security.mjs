import { PGlite } from "@electric-sql/pglite";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";

const db = new PGlite();
await db.exec(`
  create role anon; create role authenticated;
  create schema auth;
  create schema storage;
  create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
  create table storage.objects(id uuid default gen_random_uuid(),bucket_id text,name text,metadata jsonb);
  alter table storage.objects enable row level security;
  grant usage on schema storage to anon,authenticated;
  grant select,insert,delete on storage.objects to anon,authenticated;
  create table auth.users(id uuid primary key,email_confirmed_at timestamptz,raw_user_meta_data jsonb,email text default 'test@example.com');
  create function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('request.user',true),'')::uuid $$;
  create function auth.jwt() returns jsonb language sql stable as
    $$ select jsonb_build_object('aal',current_setting('request.aal',true)) $$;
  grant usage on schema auth to anon,authenticated;
  grant execute on all functions in schema auth to anon,authenticated;
`);
await db.exec(
  await readFile(new URL("../../hunter/schema.sql", import.meta.url), "utf8"),
);
const host = "11111111-1111-4111-8111-111111111111",
  builder = "22222222-2222-4222-8222-222222222222",
  admin = "33333333-3333-4333-8333-333333333333";
await db.query(
  `insert into auth.users(id,email_confirmed_at,raw_user_meta_data) values ($1,now(),'{"display_name":"Host"}'),($2,now(),'{"display_name":"Builder"}'),($3,now(),'{"display_name":"Admin"}')`,
  [host, builder, admin],
);
await db.query("insert into public.hunter_admins values ($1)", [admin]);
async function as(role, id = "", aal = "aal1") {
  await db.exec("reset role");
  await db.query(
    "select set_config('request.user',$1,false),set_config('request.aal',$2,false)",
    [id, aal],
  );
  await db.exec(`set role ${role}`);
}
async function denied(sql, args = []) {
  await assert.rejects(db.query(sql, args));
}
const fields = {
  startup: "Test startup",
  website: "https://example.com",
  title: "Build a useful community directory",
  category: "Development",
  description: "A real test brief with sufficient detail to verify access.",
  deliverables: "Source files and a working accessible application.",
  criteria: "Clarity, quality, and accessibility.",
  skills: ["HTML"],
  reward_type: "cash",
  amount: 200,
  currency: "USD",
  reward_terms: "One winner receives USD 200 after acceptance.",
  deadline: "2099-01-01T00:00:00Z",
  contact_email: "host@example.com",
  availability: "Weekdays UTC",
};
await as("authenticated", host);
const id = (
  await db.query("select public.hunter_save_bounty(null,$1::jsonb) id", [
    JSON.stringify(fields),
  ])
).rows[0].id;
await denied(
  "update public.hunter_bounties set status='published' where id=$1",
  [id],
);
await denied("insert into public.hunter_admins values ($1)", [host]);
await denied(
  "select public.hunter_review($1,'published','Host tries to approve')",
  [id],
);
await as("anon");
assert.equal(
  (await db.query("select * from public.hunter_bounties")).rows.length,
  0,
);
await denied("select * from public.hunter_host_contacts");
await as("authenticated", builder);
assert.equal(
  (await db.query("select * from public.hunter_host_contacts")).rows.length,
  0,
);
await denied("select public.hunter_save_bounty($1,$2::jsonb)", [
  id,
  JSON.stringify(fields),
]);
await denied(
  "select public.hunter_submit($1,'Work','https://example.com','A complete submission with useful detail',true)",
  [id],
);
await as("authenticated", admin);
assert.equal(
  (await db.query("select * from public.hunter_host_contacts")).rows.length,
  0,
);
await denied(
  "select public.hunter_review($1,'published','Admin without MFA')",
  [id],
);
await as("authenticated", admin, "aal2");
assert.equal(
  (await db.query("select * from public.hunter_host_contacts")).rows.length,
  1,
);
await db.query(
  "select public.hunter_review($1,'published','Private review note')",
  [id],
);
await as("anon");
const published = (await db.query("select * from public.hunter_bounties")).rows;
assert.equal(published.length, 1);
assert.equal(
  published[0].review_note,
  null,
  "Private review notes must not be published",
);
await as("authenticated", builder);
const submission = (
  await db.query(
    "select public.hunter_submit($1,'My work','https://example.com/work','This is my private submission with details',false) id",
    [id],
  )
).rows[0].id;
await denied(
  "select public.hunter_submit($1,'Duplicate','https://example.com','Duplicate submission with details',true)",
  [id],
);
await denied("select public.hunter_select_submission($1)", [submission]);
await as("anon");
assert.equal(
  (await db.query("select * from public.hunter_submissions($1)", [id])).rows
    .length,
  0,
);
await as("authenticated", admin);
assert.equal(
  (await db.query("select * from public.hunter_submissions($1)", [id])).rows
    .length,
  0,
  "Unverified admin cannot read private work",
);
await as("authenticated", host);
assert.equal(
  (await db.query("select * from public.hunter_submissions($1)", [id])).rows
    .length,
  1,
);
await denied("select public.hunter_save_bounty($1,$2::jsonb)", [
  id,
  JSON.stringify({ ...fields, amount: 1 }),
]);
await db.query("select public.hunter_select_submission($1)", [submission]);
assert.equal(
  (
    await db.query("select status from public.hunter_bounties where id=$1", [
      id,
    ])
  ).rows[0].status,
  "completed",
);
await as("authenticated", builder);
assert.equal(
  (await db.query("select status from public.hunter_submissions_data")).rows[0]
    .status,
  "selected",
);
await as("postgres");
const other = "44444444-4444-4444-8444-444444444444";
await db.query(
  "insert into auth.users values ($1,now(),'{}','private@example.com')",
  [other],
);
await db.query(
  "insert into public.hunter_submissions_data(bounty_id,user_id,display_name,title,url,pitch,is_public) values($1,$2,'Public Builder','Public work','https://example.com','Public work with enough useful detail',true)",
  [id, other],
);
await as("anon");
const publicWork = (
  await db.query("select * from public.hunter_submissions($1)", [id])
).rows;
assert.equal(publicWork.length, 1);
assert.equal(
  publicWork[0].contact_email,
  null,
  "Public work must not expose the contributor email",
);
await as("authenticated", host);
assert.equal(
  (
    await db.query("select * from public.hunter_submissions($1)", [id])
  ).rows.find((x) => x.title === "Public work").contact_email,
  "private@example.com",
);
// A real storage object owned by the host is required, not just a client-supplied URL.
const portrait = `${host}/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.jpg`;
const volunteer = {
  ...fields,
  reward_type: "volunteer",
  amount: 0,
  currency: "",
  host_name: "Test Host",
  host_story:
    "I am building a community project to help neighbors find each other and share useful resources. We need an accessible website so more people can take part.",
  host_photo_path: portrait,
};
await as("authenticated", host);
await denied("select public.hunter_save_bounty(null,$1::jsonb)", [
  JSON.stringify(volunteer),
]);
await denied(
  'insert into storage.objects(bucket_id,name,metadata) values(\'hunter-host-photos\',$1,\'{"mimetype":"image/jpeg","size":12000}\')',
  [`${builder}/stolen.jpg`],
);
await db.query(
  'insert into storage.objects(bucket_id,name,metadata) values(\'hunter-host-photos\',$1,\'{"mimetype":"image/jpeg","size":12000}\')',
  [portrait],
);
await denied("select public.hunter_save_bounty(null,$1::jsonb)", [
  JSON.stringify({ ...volunteer, host_name: "" }),
]);
const volunteerId =
  // A photo alone is not sufficient for a Pay It Forward listing.
  (
    await db.query("select public.hunter_save_bounty(null,$1::jsonb) id", [
      JSON.stringify(volunteer),
    ])
  ).rows[0].id;
for (const story of ["", "   ", "Short story", "x".repeat(5001)]) {
  await denied("select public.hunter_save_bounty(null,$1::jsonb)", [
    JSON.stringify({ ...volunteer, host_story: story }),
  ]);
}
// Simulate a legacy pending listing: the reviewer still cannot publish without a story.
await as("postgres");
await db.query("update public.hunter_bounties set host_story='' where id=$1", [
  volunteerId,
]);
await as("authenticated", admin, "aal2");
await denied("select public.hunter_review($1,'published','Photo reviewed')", [
  volunteerId,
]);
await as("authenticated", host);
await db.query("select public.hunter_save_bounty($1,$2::jsonb)", [
  volunteerId,
  JSON.stringify(volunteer),
]);
await as("anon");
assert.equal(
  (await db.query("select * from storage.objects")).rows.length,
  0,
  "Unpublished portraits must stay private",
);
await as("authenticated", builder);
assert.equal((await db.query("select * from storage.objects")).rows.length, 0);
await denied("select public.hunter_save_bounty(null,$1::jsonb)", [
  JSON.stringify(volunteer),
]);
await as("authenticated", admin);
assert.equal(
  (await db.query("select * from storage.objects")).rows.length,
  0,
  "Admin portrait access requires MFA",
);
await as("authenticated", admin, "aal2");
assert.equal((await db.query("select * from storage.objects")).rows.length, 1);
await db.query(
  "select public.hunter_review($1,'published','Core team checked host photo')",
  [volunteerId],
);
await as("anon");
assert.equal(
  (await db.query("select * from storage.objects")).rows.length,
  1,
  "Approved portrait can be served to visitors",
);
await as("authenticated", host);
await db.query("delete from storage.objects where name=$1", [portrait]);
assert.equal(
  (await db.query("select * from storage.objects")).rows.length,
  1,
  "A host cannot delete a photo attached to a bounty",
);
// Public discussion never permits raw table access or cross-bounty reply spoofing.
await as("authenticated", builder);
await denied("select * from public.hunter_comments_data");
const comment = (
  await db.query(
    "select public.hunter_post_comment($1,'Can I submit an accessible prototype?',null) id",
    [volunteerId],
  )
).rows[0].id;
await denied("select public.hunter_post_comment($1,'Wrong bounty reply',$2)", [
  id,
  comment,
]);
await denied("select public.hunter_post_comment($1,'   ',null)", [volunteerId]);
await as("authenticated", host);
const reply = (
  await db.query(
    "select public.hunter_post_comment($1,'Yes, please include your source files.',$2) id",
    [volunteerId, comment],
  )
).rows[0].id;
await denied(
  "select public.hunter_post_comment($1,'Nested reply beyond one level',$2)",
  [volunteerId, reply],
);
await denied("select public.hunter_remove_comment($1)", [comment]);
await as("anon");
const discussion = (
  await db.query("select * from public.hunter_comments($1)", [volunteerId])
).rows;
assert.equal(discussion.length, 2);
assert.equal(discussion.find((x) => x.id === reply).author_role, "Host");
assert.equal(discussion[0].can_delete, false);
assert.equal("user_id" in discussion[0], false);
await denied("select public.hunter_post_comment($1,'Anonymous post',null)", [
  volunteerId,
]);
await as("authenticated", admin);
await denied("select public.hunter_remove_comment($1)", [comment]);
await as("authenticated", admin, "aal2");
await db.query("select public.hunter_remove_comment($1)", [comment]);
await as("anon");
const removed = (
  await db.query("select * from public.hunter_comments($1)", [volunteerId])
).rows;
assert.equal(removed.find((x) => x.id === comment).body, "");
assert.ok(removed.find((x) => x.id === comment).deleted_at);
assert.equal(
  removed.find((x) => x.id === reply).body,
  "Yes, please include your source files.",
);
await as("authenticated", host);
const pendingId = (
  await db.query("select public.hunter_save_bounty(null,$1::jsonb) id", [
    JSON.stringify(fields),
  ])
).rows[0].id;
await denied(
  "select public.hunter_post_comment($1,'Post to an unapproved bounty',null)",
  [pendingId],
);
await as("postgres");
const unverified = "55555555-5555-4555-8555-555555555555";
await db.query(
  "insert into auth.users(id,raw_user_meta_data) values($1,'{}')",
  [unverified],
);
await as("authenticated", unverified);
await denied(
  "select public.hunter_post_comment($1,'Unverified account post',null)",
  [volunteerId],
);
console.log(
  "Hunter database security checks passed: ownership, MFA, approval, submissions, photo privacy, verified comments, scoped replies and comment moderation.",
);
await db.close();

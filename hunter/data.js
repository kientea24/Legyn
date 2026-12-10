import { config } from "./config.js";

export const live = Boolean(
  config.supabaseUrl && config.supabasePublishableKey,
);
export let client;
let demoUser = null;
const key = "legyn-hunter-preview-v1";
const future = (days) => new Date(Date.now() + days * 86400000).toISOString();
const exampleDescriptions = {
  "demo-api":
    "Build a documented API that connects a startup’s product data. Include working endpoints, basic tests, and a short handover guide.",
  "demo-design":
    "Create a visual identity for a climate startup, including a logo, color palette, typography, and reusable design files.",
  "demo-equity":
    "Help a small team build its first community product. Deliver a working frontend and a clear plan for the next iteration.",
  "demo-content":
    "Write a clear story about an open-knowledge project, with original research and a polished article ready to publish.",
  "demo-volunteer":
    "Design an accessible landing page for a neighborhood community project. Help people discover the initiative and get involved.",
  "demo-growth":
    "Develop a focused launch plan to help a startup reach its first 100 users, with practical channels and reusable campaign content.",
};
const examples = [
  [
    "demo-api",
    "Orbit Labs",
    "Build an API that connects the dots",
    "Development",
    "cash",
    1500,
    "USD",
    "TypeScript,API,PostgreSQL",
    8,
  ],
  [
    "demo-design",
    "Forma",
    "Give a climate startup its visual identity",
    "Design",
    "crypto",
    800,
    "USDC on Solana",
    "Figma,Branding,Visual design",
    12,
  ],
  [
    "demo-equity",
    "Kinship",
    "Build the first version of a better community",
    "Development",
    "equity",
    0.5,
    "percent equity",
    "React,Product,Frontend",
    21,
  ],
  [
    "demo-content",
    "Open Shelf",
    "Tell the story behind open knowledge",
    "Content",
    "cash",
    350,
    "USD",
    "Writing,Storytelling,Research",
    6,
  ],
  [
    "demo-volunteer",
    "Community Garden",
    "A landing page for a neighborhood with a vision",
    "Design",
    "volunteer",
    0,
    "",
    "Web design,Accessibility,Community",
    18,
  ],
  [
    "demo-growth",
    "Relay",
    "Help a small team find its first 100 users",
    "Marketing",
    "crypto",
    500,
    "USDC on Base",
    "Growth,Strategy,Content",
    10,
  ],
].map(
  ([
    id,
    startup,
    title,
    category,
    reward_type,
    amount,
    currency,
    skills,
    days,
  ]) => ({
    id,
    owner_id: "sample-host",
    startup,
    title,
    category,
    reward_type,
    amount,
    currency,
    skills: skills.split(","),
    deadline: future(days),
    created_at: new Date().toISOString(),
    status: "published",
    host_story:
      reward_type === "volunteer"
        ? "This is an example story from a community organizer. We want to give our neighborhood a welcoming place online, but need help turning the idea into an accessible website. A volunteer designer could help more neighbors discover the project and take part."
        : "",
    description: exampleDescriptions[id],
    deliverables:
      "A complete, working deliverable with source files and a short handover guide.\nExplain your approach and the decisions you made.",
    criteria:
      "Quality of execution, clarity of communication, and alignment with the brief.",
    reward_terms:
      reward_type === "equity"
        ? "0.5% proposed equity, subject to a separate written agreement covering vesting and ownership."
        : reward_type === "volunteer"
          ? "Voluntary contribution. No financial reward is offered."
          : "One selected submission. Host pays the stated reward after acceptance under the agreed terms.",
    website: "https://example.com",
    details: {
      eligibility:
        "- Open to individual contributors and small teams.\n- Submit original work that you have permission to share.",
      resources: "Example project website | https://example.com",
      terms:
        "This is an example listing for previewing Hunter. Real hosts should specify ownership, usage rights, and payment conditions before accepting work.",
      announcement_date: future(days + 7).slice(0, 10),
      contact_url: "",
    },
    sample: true,
  }),
);

function read() {
  try {
    return (
      JSON.parse(localStorage.getItem(key)) || { bounties: [], submissions: [] }
    );
  } catch {
    return { bounties: [], submissions: [] };
  }
}
function save(state) {
  localStorage.setItem(key, JSON.stringify(state));
}
const unwrap = ({ data, error }) => {
  if (error) throw error;
  return data;
};
export async function init() {
  if (live) {
    const { createClient } =
      await import("https://esm.sh/@supabase/supabase-js@2.49.4");
    client = createClient(config.supabaseUrl, config.supabasePublishableKey, {
      auth: {
        storage: sessionStorage,
        persistSession: true,
        autoRefreshToken: true,
      },
    });
  }
}
export async function user() {
  if (!live) return demoUser;
  const session = unwrap(await client.auth.getSession());
  if (!session.session) return null;
  return unwrap(await client.auth.getUser())?.user;
}
export function preview(reviewer = false) {
  demoUser = {
    id: reviewer ? "demo-reviewer" : "demo-builder",
    email: "preview@example.com",
    user_metadata: {
      display_name: reviewer ? "Preview reviewer" : "Preview builder",
    },
    reviewer,
  };
}
export async function signOut() {
  if (live) unwrap(await client.auth.signOut());
  else demoUser = null;
}
export async function isAdmin() {
  if (!live) return Boolean(demoUser?.reviewer);
  return unwrap(await client.rpc("hunter_is_admin"));
}
export async function bounties() {
  const rows = live
    ? unwrap(
        await client
          .from("hunter_bounties")
          .select("*")
          .order("created_at", { ascending: false }),
      )
    : [...read().bounties, ...examples];
  if (!live) return rows;
  return Promise.all(
    rows.map(async (row) => {
      if (!row.host_photo_path) return row;
      const { data, error } = await client.storage
        .from("hunter-host-photos")
        .createSignedUrl(row.host_photo_path, 900);
      return { ...row, host_photo_url: error ? null : data.signedUrl };
    }),
  );
}
export async function uploadHostPhoto(blob) {
  if (!live) {
    const url = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(Error("Unable to read the photo."));
      reader.readAsDataURL(blob);
    });
    return {
      host_photo_path: `demo/${crypto.randomUUID()}.jpg`,
      host_photo_url: url,
    };
  }
  const path = `${(await user()).id}/${crypto.randomUUID()}.jpg`;
  unwrap(
    await client.storage
      .from("hunter-host-photos")
      .upload(path, blob, { contentType: "image/jpeg", upsert: false }),
  );
  return { host_photo_path: path };
}
export async function submissions(bountyId) {
  return live
    ? unwrap(await client.rpc("hunter_submissions", { p_bounty: bountyId }))
    : read().submissions.filter((x) => x.bounty_id === bountyId);
}
export async function mine() {
  if (live)
    return unwrap(
      await client
        .from("hunter_submissions_data")
        .select("*")
        .eq("user_id", (await user()).id),
    );
  return read().submissions.filter((x) => x.user_id === demoUser?.id);
}
export async function post(fields, id = null) {
  if (
    fields.reward_type === "volunteer" &&
    (!fields.host_name?.trim() || !fields.host_photo_path)
  )
    throw Error(
      "Pay It Forward hosts must provide their name and a clear photo of their face.",
    );
  if (
    fields.reward_type === "volunteer" &&
    (String(fields.host_story || "").trim().length < 80 ||
      String(fields.host_story || "").trim().length > 5000)
  )
    throw Error(
      "Pay It Forward hosts must tell their story in 80–5,000 characters.",
    );
  if (live)
    return unwrap(
      await client.rpc("hunter_save_bounty", { p_id: id, p_data: fields }),
    );
  const state = read();
  const previous = state.bounties.find((x) => x.id === id);
  const row = {
    ...fields,
    id: id || crypto.randomUUID(),
    owner_id: demoUser.id,
    status: "pending",
    created_at: previous?.created_at || new Date().toISOString(),
    review_note: null,
  };
  state.bounties = state.bounties.filter((x) => x.id !== id);
  state.bounties.unshift(row);
  save(state);
  return row.id;
}
export async function apply(bountyId, fields) {
  if (live)
    return unwrap(
      await client.rpc("hunter_submit", {
        p_bounty: bountyId,
        p_title: fields.title,
        p_url: fields.url,
        p_pitch: fields.pitch,
        p_public: fields.is_public,
      }),
    );
  const state = read();
  if (
    state.submissions.some(
      (x) => x.bounty_id === bountyId && x.user_id === demoUser.id,
    )
  )
    throw Error("You already submitted to this bounty.");
  state.submissions.push({
    ...fields,
    id: crypto.randomUUID(),
    bounty_id: bountyId,
    user_id: demoUser.id,
    display_name: demoUser.user_metadata.display_name,
    status: "submitted",
    created_at: new Date().toISOString(),
  });
  save(state);
}
export async function review(id, status, note) {
  if (live)
    return unwrap(
      await client.rpc("hunter_review", {
        p_id: id,
        p_status: status,
        p_note: note,
      }),
    );
  const state = read();
  const row = state.bounties.find((x) => x.id === id);
  Object.assign(row, {
    status,
    review_note: status === "published" ? null : note,
  });
  save(state);
}
export async function contacts(id) {
  if (live)
    return unwrap(
      await client
        .from("hunter_host_contacts")
        .select("*")
        .eq("bounty_id", id)
        .single(),
    );
  return read().bounties.find((x) => x.id === id);
}
export async function selectSubmission(id) {
  if (live)
    return unwrap(
      await client.rpc("hunter_select_submission", { p_submission: id }),
    );
  const state = read();
  const submission = state.submissions.find((x) => x.id === id);
  submission.status = "selected";
  state.bounties.find((x) => x.id === submission.bounty_id).status =
    "completed";
  save(state);
}

export async function comments(bountyId) {
  if (live)
    return unwrap(await client.rpc("hunter_comments", { p_bounty: bountyId }));
  return (read().comments || [])
    .filter((x) => x.bounty_id === bountyId)
    .map((x) => ({
      ...x,
      can_delete: x.user_id === demoUser?.id || Boolean(demoUser?.reviewer),
      body: x.deleted_at ? "" : x.body,
    }));
}
export async function postComment(bountyId, body, parentId = null) {
  if (live)
    return unwrap(
      await client.rpc("hunter_post_comment", {
        p_bounty: bountyId,
        p_body: body,
        p_parent: parentId,
      }),
    );
  if (!demoUser) throw Error("Sign in to comment.");
  if (!body.trim() || body.length > 3000)
    throw Error("Comments must contain 1–3,000 characters.");
  const state = read();
  state.comments ||= [];
  const row = [...state.bounties, ...examples].find((x) => x.id === bountyId);
  if (!row || !["published", "completed"].includes(row.status))
    throw Error("Comments are available on approved bounties.");
  if (
    parentId &&
    !state.comments.some(
      (x) => x.id === parentId && x.bounty_id === bountyId && !x.parent_id,
    )
  )
    throw Error("Invalid reply.");
  const id = crypto.randomUUID();
  state.comments.push({
    id,
    bounty_id: bountyId,
    user_id: demoUser.id,
    display_name: demoUser.user_metadata.display_name,
    body: body.trim(),
    parent_id: parentId,
    created_at: new Date().toISOString(),
    author_role:
      row.owner_id === demoUser.id
        ? "Host"
        : demoUser.reviewer
          ? "Core team"
          : "",
  });
  save(state);
  return id;
}
export async function removeComment(id) {
  if (live)
    return unwrap(await client.rpc("hunter_remove_comment", { p_comment: id }));
  const state = read();
  const row = (state.comments || []).find((x) => x.id === id);
  if (!row || (row.user_id !== demoUser?.id && !demoUser?.reviewer))
    throw Error("You cannot remove this comment.");
  row.deleted_at = new Date().toISOString();
  row.body = "";
  save(state);
}

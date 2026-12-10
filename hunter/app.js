import * as db from "./data.js";
import { sortBounties } from "./board.js";
import { prepareHostPhoto } from "./photo.js";
import { detailMarkup } from "./detail-view.js";
const $ = (selector) => document.querySelector(selector);
const esc = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const safeUrl = (value) => {
  try {
    const u = new URL(value);
    return ["https:", "http:"].includes(u.protocol) ? esc(u.href) : "#";
  } catch {
    return "#";
  }
};
const labels = {
  cash: "Cash",
  crypto: "Crypto",
  equity: "Equity",
  volunteer: "Pay it forward",
};
let rows = [],
  currentUser = null,
  admin = false,
  category = "All";
let activeBountyId = null;
let detailTab = "details";
let detailRequest = 0;
const dialog = $("#dialog");
function toast(message) {
  $("#toast").textContent = message;
  $("#toast").hidden = false;
  setTimeout(() => ($("#toast").hidden = true), 5000);
}
function open(content) {
  $("#dialog-body").innerHTML = content;
  if (!dialog.open) dialog.showModal();
}
function error(message) {
  const node = $("#form-error");
  if (node) node.textContent = message;
  else toast(message);
}
function reward(row) {
  return row.reward_type === "volunteer"
    ? "Pay it forward"
    : `${new Intl.NumberFormat("en-US", { maximumFractionDigits: 4 }).format(row.amount)} ${row.reward_type === "equity" ? "% equity" : esc(row.currency)}`;
}
function deadline(row) {
  const days = Math.ceil((Date.parse(row.deadline) - Date.now()) / 86400000);
  return days > 0 ? `${days}d remaining` : "Submissions closed";
}
const date = (value) =>
  new Date(value).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
async function refresh() {
  currentUser = await db.user();
  admin = currentUser ? await db.isAdmin() : false;
  rows = await db.bounties();
  $("#account-button").textContent = currentUser ? "Account" : "Sign in";
  render();
}
function hostMarkup(row, variant = "compact") {
  if (row.reward_type !== "volunteer") return "";
  const name = row.host_name || (row.sample ? "Example host" : "Host");
  const photo = row.host_photo_url
    ? `<img src="${esc(row.host_photo_url)}" alt="${esc(name)}, the person asking for help" loading="lazy">`
    : '<div class="host-photo-empty">Host photo</div>';
  if (variant === "story")
    return `<section class="host-story-panel" aria-label="The person you are helping"><div class="host-story-portrait">${photo}</div><div class="host-story-copy"><p class="eyebrow">THE PERSON YOU ARE HELPING</p><h2>${esc(name)}</h2><p class="prose">${esc(row.host_story || "This example listing has no personal story yet.")}</p></div></section>`;
  const story =
    variant === "card" && row.host_story?.trim()
      ? `<p class="host-card-story">${esc(row.host_story)}</p>`
      : "";
  return `<div class="host-identity${variant === "card" ? " host-identity--card" : ""}">${photo}<span><strong>${esc(name)}</strong><small>Pay It Forward host</small></span>${story}</div>`;
}
function render() {
  let list = rows.filter(
    (x) => x.status === "published" && Date.parse(x.deadline) > Date.now(),
  );
  const query = $("#search").value.toLowerCase().trim(),
    type = $("#reward-filter").value;
  list = list.filter(
    (x) =>
      (category === "All" || x.category === category) &&
      (type === "all" || x.reward_type === type) &&
      [x.title, x.startup, ...x.skills].join(" ").toLowerCase().includes(query),
  );
  list = sortBounties(list, $("#sort").value);
  $("#pay-forward-filter").setAttribute(
    "aria-pressed",
    String(type === "volunteer"),
  );
  $("#result-count").textContent =
    `${list.length} ${db.live ? (list.length === 1 ? "open bounty" : "open bounties") : list.length === 1 ? "demo opportunity" : "demo opportunities"}`;
  $("#cards").innerHTML =
    list
      .map(
        (row, i) =>
          `<button class="contract" data-bounty="${esc(row.id)}" style="animation-delay:${i * 35}ms"><div class="contract-top"><span class="company"><span class="company-icon">${esc(row.startup[0])}</span>${esc(row.startup)}</span><span class="pill ${esc(row.reward_type)}">${labels[row.reward_type]}</span></div><h3>${esc(row.title)}</h3>${hostMarkup(row, "card")}<p>${esc(row.description.slice(0, 105))}${row.description.length > 105 ? "…" : ""}</p><div class="tags">${row.skills
            .slice(0, 3)
            .map((x) => `<span>${esc(x)}</span>`)
            .join(
              "",
            )}</div><div class="contract-bottom"><div class="reward">${reward(row)}<small>${row.sample ? "Example listing" : row.reward_type === "equity" ? "Proposed ownership terms" : "Host-offered reward"}</small></div><div class="contract-meta">${esc(row.category)}<br>${deadline(row)}</div></div></button>`,
      )
      .join("") ||
    '<div class="empty"><h3>No missions here yet.</h3><p>Try another filter, or be the first to submit a bounty.</p><button data-action="post" class="primary">Submit bounty</button></div>';
}
function requireUser(next) {
  if (currentUser) {
    next();
    return;
  }
  account("Sign in to continue");
}
function account(title = "Your Hunter account") {
  if (currentUser) {
    open(
      `<h2 id="dialog-title">Your account</h2><p>${esc(currentUser.email)}</p><div class="actions"><button class="primary" data-action="workspace">Open workspace</button><button class="outline" id="signout">Sign out</button>${db.live ? '<button class="outline" id="mfa">Secure account with MFA</button>' : ""}</div>`,
    );
    $("#signout").onclick = async () => {
      await db.signOut();
      dialog.close();
      await refresh();
      if (activeBountyId)
        await detail(activeBountyId, { navigate: false, preserveScroll: true });
    };
    if (db.live) $("#mfa").onclick = mfa;
    return;
  }
  if (!db.live) {
    open(
      `<h2 id="dialog-title">Explore your Hunter workspace</h2><p class="muted">Real accounts are available once Hunter connects its backend. This preview stores test entries in this browser only. Do not enter sensitive information.</p><div class="actions"><button class="primary" id="preview-builder">Try builder workspace</button><button class="outline" id="preview-admin">Preview approval queue</button></div>`,
    );
    $("#preview-builder").onclick = () => enterPreview(false);
    $("#preview-admin").onclick = () => enterPreview(true);
    return;
  }
  open(
    `<h2 id="dialog-title">${esc(title)}</h2><p class="muted">One account to host missions and submit work.</p><form id="auth-form" class="form-grid"><label class="full">Display name (for new accounts)<input name="name" maxlength="80" autocomplete="nickname"></label><label class="full">Email<input name="email" type="email" required autocomplete="email" maxlength="254"></label><label class="full">Password<input name="password" type="password" required minlength="12" maxlength="128" autocomplete="current-password"></label><p id="form-error" class="form-error full" role="alert"></p><div class="actions full"><button class="primary" name="mode" value="signin">Sign in</button><button class="outline" name="mode" value="signup">Create account</button><button class="text-button" name="mode" value="reset" formnovalidate>Reset password</button></div></form>`,
  );
  $("#auth-form").onsubmit = async (e) => {
    e.preventDefault();
    const form = e.currentTarget,
      data = new FormData(form),
      email = data.get("email").trim(),
      password = data.get("password"),
      mode = e.submitter.value;
    e.submitter.disabled = true;
    try {
      if (mode === "reset") {
        if (!email) throw Error("Enter your email first.");
        const { error: err } = await db.client.auth.resetPasswordForEmail(
          email,
          { redirectTo: location.origin + location.pathname },
        );
        if (err) throw err;
        toast("If this account exists, a reset link is on its way.");
        return;
      }
      const result =
        mode === "signup"
          ? await db.client.auth.signUp({
              email,
              password,
              options: {
                data: { display_name: data.get("name").trim() || "Builder" },
                emailRedirectTo: location.origin + location.pathname,
              },
            })
          : await db.client.auth.signInWithPassword({ email, password });
      if (result.error) throw result.error;
      if (mode === "signup" && !result.data.session) {
        toast("Check your email to verify your account before signing in.");
        dialog.close();
        return;
      }
      await refresh();
      if (admin) await verifyMfa();
      else {
        dialog.close();
        if (activeBountyId)
          await detail(activeBountyId, {
            navigate: false,
            preserveScroll: true,
          });
        toast("Signed in.");
      }
    } catch (err) {
      error(err.message);
    } finally {
      if (e.submitter.isConnected) e.submitter.disabled = false;
    }
  };
}
async function enterPreview(reviewer) {
  db.preview(reviewer);
  await refresh();
  if (activeBountyId) {
    await detail(activeBountyId, { navigate: false, preserveScroll: true });
  } else await workspace();
}
async function mfa() {
  try {
    const { data: existing, error: err } =
      await db.client.auth.mfa.listFactors();
    if (err) throw err;
    if (existing.totp.some((x) => x.status === "verified")) {
      open(
        '<h2 id="dialog-title">MFA is enabled</h2><p>Use your authenticator code when accessing the approval queue.</p>',
      );
      return;
    }
    const { data, error: enrollError } = await db.client.auth.mfa.enroll({
      factorType: "totp",
      friendlyName: "Hunter authenticator",
    });
    if (enrollError) throw enrollError;
    open(
      `<h2 id="dialog-title">Set up your authenticator</h2><p>Enter this setup key in your authenticator app, then enter its six-digit code.</p><code>${esc(data.totp.secret)}</code><form id="mfa-form"><label>Authenticator code<input name="code" inputmode="numeric" pattern="[0-9]{6}" required autocomplete="one-time-code"></label><p id="form-error" role="alert"></p><button class="primary">Enable MFA</button></form>`,
    );
    $("#mfa-form").onsubmit = async (e) => {
      e.preventDefault();
      const result = await db.client.auth.mfa.challengeAndVerify({
        factorId: data.id,
        code: new FormData(e.currentTarget).get("code"),
      });
      if (result.error) return error(result.error.message);
      dialog.close();
      toast("MFA enabled.");
    };
  } catch (err) {
    error(err.message);
  }
}
async function verifyMfa() {
  const { data, error: err } =
    await db.client.auth.mfa.getAuthenticatorAssuranceLevel();
  if (err) throw err;
  if (data.currentLevel === "aal2") return workspace();
  const factors = await db.client.auth.mfa.listFactors();
  if (factors.error) throw factors.error;
  const factor = factors.data.totp.find((x) => x.status === "verified");
  if (!factor) return mfa();
  open(
    '<h2 id="dialog-title">Verify admin access</h2><form id="verify-form"><label>Authenticator code<input name="code" inputmode="numeric" pattern="[0-9]{6}" required autocomplete="one-time-code"></label><p id="form-error" role="alert"></p><button class="primary">Verify</button></form>',
  );
  $("#verify-form").onsubmit = async (e) => {
    e.preventDefault();
    const result = await db.client.auth.mfa.challengeAndVerify({
      factorId: factor.id,
      code: new FormData(e.currentTarget).get("code"),
    });
    if (result.error) return error(result.error.message);
    await workspace();
  };
}
function bountyForm(row = {}) {
  requireUser(() => {
    open(
      `<h2 id="dialog-title">${row.id ? "Edit your bounty" : "Put your mission on the board"}</h2><p class="muted">Your bounty will be under review and will be published once the Core team approves.</p><form id="bounty-form" class="form-grid"><label>Startup name<input name="startup" required maxlength="100" value="${esc(row.startup)}"></label><label>Startup website<input name="website" type="url" required maxlength="500" placeholder="https://" value="${esc(row.website)}"></label><label class="full">Bounty title<input name="title" required minlength="8" maxlength="140" placeholder="What do you need built?" value="${esc(row.title)}"></label><label>Discipline<select name="category">${["Development", "Design", "Content", "Marketing", "Other"].map((v) => `<option ${row.category === v ? "selected" : ""}>${v}</option>`).join("")}</select></label><label>Submission deadline<input name="deadline" type="date" min="${new Date(Date.now() + 86400000).toISOString().slice(0, 10)}" required value="${esc(row.deadline?.slice(0, 10))}"></label><label class="full">Skills (comma separated)<input name="skills" required maxlength="250" value="${esc(row.skills?.join(", "))}" placeholder="React, design, writing"></label><label class="full">About the startup and work<textarea name="description" required minlength="30" maxlength="10000">${esc(row.description)}</textarea></label><label class="full">Deliverables<textarea name="deliverables" required minlength="20" maxlength="10000">${esc(row.deliverables)}</textarea></label><label class="full">Selection criteria<textarea name="criteria" required minlength="10" maxlength="5000">${esc(row.criteria)}</textarea></label><label>Reward type<select name="reward_type" id="reward-type">${Object.entries(
        labels,
      )
        .map(
          ([v, l]) =>
            `<option value="${v}" ${row.reward_type === v ? "selected" : ""}>${l}</option>`,
        )
        .join(
          "",
        )}</select></label><label>Amount / equity percentage<input name="amount" id="amount" type="number" min="0.000001" step="any" required value="${esc(row.amount)}"></label><label class="full">Currency and network (cash / crypto)<input name="currency" id="currency" maxlength="80" placeholder="USD, or USDC on Solana" value="${esc(row.currency)}"></label><label class="full">Reward and payment terms<textarea name="reward_terms" required minlength="20" maxlength="5000" placeholder="What is offered, how many recipients, when it is paid, and any conditions. For equity, include proposed ownership and vesting.">${esc(row.reward_terms)}</textarea></label><fieldset id="host-photo-fields" class="full host-photo-fields" hidden disabled><legend>The person behind this mission</legend><p class="muted">Pay It Forward hosts must provide a clear photo of their face. It stays private during review and appears with your name on the approved listing.</p><label>Your name<input name="host_name" maxlength="100" value="${esc(row.host_name)}"></label><label>A clear photo of your face<input id="host-photo" name="host_photo" type="file" accept="image/jpeg,image/png,image/webp"><small>JPG, PNG, or WebP. Maximum 2 MB. At least 160 × 160 pixels.</small></label><label>Your story<textarea id="host-story" name="host_story" minlength="80" maxlength="5000" placeholder="Tell us who you are, what you are building, why you need help, and what the community’s support would make possible.">${esc(row.host_story)}</textarea><small>80–5,000 characters. Your story will appear with your photo after approval.</small></label><img id="host-photo-preview" class="host-photo-preview" ${row.host_photo_url ? `src="${esc(row.host_photo_url)}"` : "hidden"} alt="Your host photo preview"><label class="check"><input id="host-photo-consent" type="checkbox" name="photo_consent"><span>This is my face, and I agree to display this photo, my name, and my story on my approved Pay It Forward bounty.</span></label></fieldset><details class="full extra-brief-fields"><summary>Additional listing details</summary><div class="form-grid"><label class="full">Eligibility<textarea name="detail_eligibility" maxlength="5000" placeholder="Who can participate?">${esc(row.details?.eligibility)}</textarea></label><label class="full">Resources<input name="detail_resources_hint" type="hidden"><textarea name="detail_resources" maxlength="5000" placeholder="One per line: Resource name | https://example.com">${esc(row.details?.resources)}</textarea></label><label class="full">Terms<textarea name="detail_terms" maxlength="10000" placeholder="Usage rights, payment conditions, or other host terms">${esc(row.details?.terms)}</textarea></label><label>Public contact URL<input name="detail_contact_url" type="url" maxlength="500" value="${esc(row.details?.contact_url)}"></label><label>Winner announcement date<input name="detail_announcement_date" type="date" value="${esc(row.details?.announcement_date)}"></label></div></details><label>Private contact email<input name="contact_email" type="email" required maxlength="254" value="${esc(currentUser.email)}"></label><label class="full check"><input name="ack" type="checkbox" required><span>I can offer this reward and understand that the Core team must approve my bounty before publication. Hunter records the offer; payment or equity transfer is arranged with the contributor.</span></label><p class="full form-error" id="form-error" role="alert"></p><div class="full actions"><button class="primary">Send for review</button></div></form>`,
    );
    const update = () => {
      const v = $("#reward-type").value;
      $("#amount").disabled = v === "volunteer";
      $("#currency").disabled = ["volunteer", "equity"].includes(v);
      $("#currency").required = ["cash", "crypto"].includes(v);
      $("#amount").max = v === "equity" ? "100" : "";
      const volunteer = v === "volunteer";
      $("#host-photo-fields").hidden = !volunteer;
      $("#host-photo-fields").disabled = !volunteer;
      $("[name=host_name]").required = volunteer;
      $("#host-photo").required = volunteer && !row.host_photo_path;
      $("#host-photo-consent").required = volunteer;
      $("#host-story").required = volunteer;
    };
    $("#host-photo").onchange = () => {
      const file = $("#host-photo").files[0];
      const image = $("#host-photo-preview");
      if (!file) {
        image.hidden = !row.host_photo_url;
        image.src = row.host_photo_url || "";
        return;
      }
      if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
        image.hidden = true;
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        image.src = reader.result;
        image.hidden = false;
      };
      reader.readAsDataURL(file);
    };
    $("#reward-type").onchange = update;
    update();
    $("#bounty-form").onsubmit = async (e) => {
      e.preventDefault();
      const button = e.submitter;
      button.disabled = true;
      try {
        const f = Object.fromEntries(new FormData(e.currentTarget));
        f.skills = f.skills
          .split(",")
          .map((x) => x.trim())
          .filter(Boolean);
        f.amount = f.reward_type === "volunteer" ? 0 : Number(f.amount);
        f.currency =
          f.reward_type === "equity" ? "percent equity" : f.currency || "";
        f.deadline = new Date(f.deadline + "T23:59:59Z").toISOString();
        if (f.reward_type === "volunteer") {
          f.host_name = f.host_name.trim();
          f.host_story = String(f.host_story || "").trim();
          if (f.host_story.length < 80 || f.host_story.length > 5000)
            throw Error(
              "Tell your story in 80–5,000 characters so people know who they are helping.",
            );
          const file = $("#host-photo").files[0];
          Object.assign(
            f,
            file
              ? await db.uploadHostPhoto(await prepareHostPhoto(file))
              : {
                  host_photo_path: row.host_photo_path,
                  host_photo_url: row.host_photo_url,
                },
          );
          if (!f.host_photo_path)
            throw Error(
              "Upload a clear photo of your face to host a Pay It Forward bounty.",
            );
        } else {
          f.host_name = "";
          f.host_story = "";
          f.host_photo_path = null;
        }
        f.details = {};
        for (const key of [
          "eligibility",
          "resources",
          "terms",
          "contact_url",
          "announcement_date",
        ]) {
          f.details[key] = String(f["detail_" + key] || "").trim();
          delete f["detail_" + key];
        }
        delete f.detail_resources_hint;
        if (
          f.details.announcement_date &&
          f.details.announcement_date < f.deadline.slice(0, 10)
        )
          throw Error(
            "Winner announcement must be on or after the submission deadline.",
          );
        if (f.details.contact_url && !/^https?:/.test(f.details.contact_url))
          throw Error("Use an HTTP or HTTPS contact URL.");
        delete f.host_photo;
        delete f.photo_consent;
        delete f.ack;
        await db.post(f, row.id || null);
        await refresh();
        open(
          '<h2 id="dialog-title">Your bounty is under review</h2><p class="muted">It will be published once the Core team approves. You can check its status in your workspace.</p><div class="actions"><button data-action="workspace" class="primary">View my bounties</button></div>',
        );
      } catch (err) {
        error(err.message);
      } finally {
        button.disabled = false;
      }
    };
  });
}
async function detail(
  id,
  { navigate = true, tab = detailTab, preserveScroll = false } = {},
) {
  const request = ++detailRequest;
  const row = rows.find((x) => x.id === id);
  if (!row) {
    toast("This bounty is unavailable or private.");
    return;
  }
  const [items, comments] = await Promise.all([
    db.submissions(id),
    db.comments(id),
  ]);
  if (request !== detailRequest) return;
  if (navigate && new URLSearchParams(location.search).get("bounty") !== id) {
    const url = new URL(location.href);
    url.searchParams.set("bounty", id);
    url.hash = "";
    history.pushState(null, "", url);
  }
  activeBountyId = id;
  detailTab = tab;
  if (dialog.open) dialog.close();
  document.body.classList.add("detail-mode");
  const page = $("#bounty-detail");
  page.hidden = false;
  document.title = row.title + " | Hunter";
  const related = rows
    .filter(
      (x) =>
        x.id !== id &&
        x.status === "published" &&
        Date.parse(x.deadline) > Date.now(),
    )
    .sort(
      (a, b) =>
        Number(b.category === row.category) -
        Number(a.category === row.category),
    )
    .slice(0, 3);
  page.innerHTML = detailMarkup({
    row,
    items,
    comments,
    related,
    currentUser,
    owner: currentUser?.id === row.owner_id,
    tab,
    saved: isBookmarked(id),
    reward,
    deadline,
    date,
    hostMarkup,
  });
  if (!preserveScroll) {
    window.scrollTo({ top: 0, behavior: "instant" });
    $("#bounty-page-title").focus({ preventScroll: true });
  }
  $("#submit-work").onclick = () => requireUser(() => submissionForm(row));
  $("#bookmark-bounty").onclick = (e) => {
    try {
      const key = "hunter-bookmarks-" + (currentUser?.id || "visitor");
      const bookmarks = JSON.parse(localStorage.getItem(key) || "[]");
      const saved = !bookmarks.includes(id);
      localStorage.setItem(
        key,
        JSON.stringify(
          saved ? [...bookmarks, id] : bookmarks.filter((x) => x !== id),
        ),
      );
      e.currentTarget.textContent = saved ? "Saved" : "Bookmark";
      e.currentTarget.setAttribute("aria-pressed", String(saved));
    } catch {
      toast("Your browser could not save this bookmark.");
    }
  };
  const tabs = Array.from(page.querySelectorAll("[data-detail-tab]"));
  tabs.forEach((button, index) => {
    button.tabIndex = button.dataset.detailTab === tab ? 0 : -1;
    button.onclick = async () => {
      await detail(id, {
        navigate: false,
        tab: button.dataset.detailTab,
        preserveScroll: true,
      });
      page
        .querySelector('[aria-selected="true"]')
        .focus({ preventScroll: true });
    };
    button.onkeydown = (event) => {
      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key))
        return;
      event.preventDefault();
      const target =
        event.key === "Home"
          ? 0
          : event.key === "End"
            ? tabs.length - 1
            : (index + (event.key === "ArrowRight" ? 1 : tabs.length - 1)) %
              tabs.length;
      tabs[target].click();
    };
  });
  page.querySelectorAll("[data-select]").forEach(
    (b) =>
      (b.onclick = async () => {
        b.disabled = true;
        try {
          await db.selectSubmission(b.dataset.select);
          await refresh();
          await detail(id, {
            navigate: false,
            tab: "submissions",
            preserveScroll: true,
          });
          toast(
            "Submission selected. Arrange the agreed reward with the contributor.",
          );
        } catch (err) {
          toast(err.message);
          b.disabled = false;
        }
      }),
  );
  const bindCommentForm = (form, parentId = null) => {
    form.onsubmit = async (e) => {
      e.preventDefault();
      const button = e.submitter;
      button.disabled = true;
      const message = form.querySelector("[role=alert]");
      try {
        await db.postComment(id, new FormData(form).get("body"), parentId);
        await detail(id, { navigate: false, preserveScroll: true });
        toast(parentId ? "Reply posted." : "Comment posted.");
      } catch (err) {
        message.textContent = err.message;
        button.disabled = false;
      }
    };
  };
  if ($("#comment-form")) bindCommentForm($("#comment-form"));
  page.querySelectorAll("[data-reply]").forEach(
    (b) =>
      (b.onclick = () =>
        requireUser(() => {
          const target = $("#reply-" + b.dataset.reply);
          target.innerHTML =
            '<form class="reply-form"><label>Your reply<textarea name="body" maxlength="3000" required></textarea></label><p class="form-error" role="alert"></p><div class="actions"><button class="primary">Post reply</button><button class="outline" type="button" data-cancel-reply>Cancel</button></div></form>';
          target.querySelector("[data-cancel-reply]").onclick = () => {
            target.innerHTML = "";
            b.focus();
          };
          bindCommentForm(target.querySelector("form"), b.dataset.reply);
          target.querySelector("textarea").focus();
        })),
  );
  page.querySelectorAll("[data-remove-comment]").forEach(
    (b) =>
      (b.onclick = async () => {
        b.disabled = true;
        try {
          await db.removeComment(b.dataset.removeComment);
          await detail(id, { navigate: false, preserveScroll: true });
          toast("Comment removed.");
        } catch (err) {
          toast(err.message);
          b.disabled = false;
        }
      }),
  );
}
function isBookmarked(id) {
  try {
    return JSON.parse(
      localStorage.getItem(
        "hunter-bookmarks-" + (currentUser?.id || "visitor"),
      ) || "[]",
    ).includes(id);
  } catch {
    return false;
  }
}
function showBoard(navigate = true) {
  ++detailRequest;
  activeBountyId = null;
  detailTab = "details";
  document.body.classList.remove("detail-mode");
  $("#bounty-detail").hidden = true;
  document.title = "Hunter | Find Your Next Mission";
  if (navigate) {
    const url = new URL(location.href);
    url.searchParams.delete("bounty");
    url.hash = "board";
    history.pushState(null, "", url);
  }
  $("#board").scrollIntoView();
}
window.addEventListener("popstate", () => {
  const id = new URLSearchParams(location.search).get("bounty");
  if (id) detail(id, { navigate: false, tab: "details" });
  else showBoard(false);
});
function submissionForm(row) {
  open(
    `<h2 id="dialog-title">Submit to ${esc(row.startup)}</h2><p>${esc(row.title)}</p><form id="submission-form" class="form-grid"><label class="full">Submission title<input name="title" required maxlength="140"></label><label class="full">Link to your work<input name="url" type="url" required maxlength="2000" placeholder="https://github.com/… or a portfolio / document link"></label><label class="full">Your approach<textarea name="pitch" required minlength="20" maxlength="5000"></textarea></label><label class="full check"><input type="checkbox" name="is_public" checked><span>Show this submission on the bounty page. Uncheck to share only with the host and Core team reviewers.</span></label><label class="full check"><input type="checkbox" required><span>I have read the brief and reward terms and have permission to share this work.</span></label><p id="form-error" class="full form-error" role="alert"></p><button class="primary">Submit work for free</button></form>`,
  );
  $("#submission-form").onsubmit = async (e) => {
    e.preventDefault();
    e.submitter.disabled = true;
    try {
      const f = Object.fromEntries(new FormData(e.currentTarget));
      f.is_public = f.is_public === "on";
      await db.apply(row.id, f);
      await detail(row.id);
      toast("Your work has been submitted.");
    } catch (err) {
      error(err.message);
    } finally {
      e.submitter.disabled = false;
    }
  };
}
async function workspace(tab = "host") {
  if (!currentUser) return account();
  if (admin && db.live) {
    const { data } = await db.client.auth.mfa.getAuthenticatorAssuranceLevel();
    if (data.currentLevel !== "aal2") return verifyMfa();
  }
  await refresh();
  const owned = rows.filter((x) => x.owner_id === currentUser.id);
  const applications = await db.mine();
  const queue = rows.filter((x) =>
    ["pending", "interview", "rejected"].includes(x.status),
  );
  open(
    `<h2 id="dialog-title">Your workspace</h2><p class="muted">${db.live ? "Manage your missions and contributions." : "Demo workspace. Changes stay in this browser."}</p><div class="workspace-tabs"><button data-tab="host" class="${tab === "host" ? "primary" : "outline"}">My bounties (${owned.length})</button><button data-tab="work" class="${tab === "work" ? "primary" : "outline"}">My submissions (${applications.length})</button>${admin ? `<button data-tab="review" class="${tab === "review" ? "primary" : "outline"}">Approval queue (${queue.length})</button>` : ""}</div><div id="workspace-items">${tab === "work" ? applications.map((x) => `<article class="workspace-row"><span class="status">${esc(x.status)}</span><h3>${esc(x.title)}</h3><p>${esc(rows.find((r) => r.id === x.bounty_id)?.title || "Private or archived bounty")}</p><button class="outline" data-open="${esc(x.bounty_id)}">View bounty</button></article>`).join("") : (tab === "review" ? queue : owned).map((x) => `<article class="workspace-row"><span class="status">${esc(x.status === "pending" || x.status === "interview" ? "Under review" : x.status)}</span><h3>${esc(x.title)}</h3><p>${esc(x.startup)} / ${reward(x)}</p>${hostMarkup(x)}${x.status === "pending" || x.status === "interview" ? '<p class="muted">Your bounty is under review. It will be published once the Core team approves.</p>' : ""}${x.review_note ? `<p class="prose">Review note: ${esc(x.review_note)}</p>` : ""}<div class="actions"><button class="outline" data-open="${esc(x.id)}">View details & submissions</button>${tab === "review" ? `<button class="primary" data-publish="${esc(x.id)}">Publish bounty</button><button class="outline" data-review="${esc(x.id)}">Review / request changes</button>` : x.status !== "completed" ? `<button class="outline" data-edit="${esc(x.id)}">Edit & resubmit</button>` : ""}</div></article>`).join("")}</div><div class="actions"><button data-action="post" class="primary">Submit bounty</button></div>`,
  );
  if (!$("#workspace-items").innerHTML)
    $("#workspace-items").innerHTML = '<p class="muted">Nothing here yet.</p>';
  document
    .querySelectorAll("[data-tab]")
    .forEach((b) => (b.onclick = () => workspace(b.dataset.tab)));
  document
    .querySelectorAll("[data-open]")
    .forEach((b) => (b.onclick = () => detail(b.dataset.open)));
  document
    .querySelectorAll("[data-edit]")
    .forEach(
      (b) =>
        (b.onclick = () =>
          bountyForm(rows.find((x) => x.id === b.dataset.edit))),
    );
  document
    .querySelectorAll("[data-publish]")
    .forEach((b) => (b.onclick = () => publishBounty(b.dataset.publish, b)));
  document
    .querySelectorAll("[data-review]")
    .forEach((b) => (b.onclick = () => reviewForm(b.dataset.review)));
}
async function publishBounty(id, button) {
  button.disabled = true;
  try {
    await db.review(id, "published", "Approved by the Core team.");
    await workspace("review");
    toast("Bounty published to the board.");
  } catch (err) {
    toast(err.message);
    button.disabled = false;
  }
}
async function reviewForm(id) {
  try {
    const c = await db.contacts(id),
      row = rows.find((x) => x.id === id);
    open(
      `<h2 id="dialog-title">Review ${esc(row.startup)}</h2><p>${esc(row.title)}</p><p>Private host contact: ${esc(c.contact_email)}</p>${hostMarkup(row)}${row.reward_type === "volunteer" ? `<h3>Host story</h3><p class="prose">${esc(row.host_story)}</p>` : ""}<form id="review-form"><label>Review notes<textarea name="note" required maxlength="3000" placeholder="Feedback or reason for requesting changes">${esc(row.review_note)}</textarea></label><label>Decision<select name="status"><option value="interview">Keep under review</option><option value="published">Approve and publish</option><option value="rejected">Return for changes / reject</option></select></label><p id="form-error" class="form-error" role="alert"></p><button class="primary">Save decision</button></form>`,
    );
    $("#review-form").onsubmit = async (e) => {
      e.preventDefault();
      e.submitter.disabled = true;
      try {
        const f = new FormData(e.currentTarget);
        await db.review(id, f.get("status"), f.get("note"));
        await workspace("review");
        toast("Review decision saved.");
      } catch (err) {
        error(err.message);
      } finally {
        e.submitter.disabled = false;
      }
    };
  } catch (err) {
    toast(err.message);
  }
}
$("#close-dialog").onclick = () => dialog.close();
dialog.addEventListener("close", () => {
  if (location.hash.startsWith("#bounty="))
    history.replaceState(null, "", location.pathname + location.search);
});
// Keep authenticated API errors visible even when a dialog action fails.
window.addEventListener("unhandledrejection", (event) => {
  event.preventDefault();
  toast(
    event.reason?.message ||
      "The request could not be completed. Please try again.",
  );
});
document.addEventListener("click", (e) => {
  if (
    e.target.closest('[data-back-board], a[href="#board"]') &&
    activeBountyId
  ) {
    e.preventDefault();
    showBoard();
    return;
  }
  const b = e.target.closest("[data-action],[data-bounty],[data-category]");
  if (!b) return;
  const action = b.dataset.action;
  if (action === "post") bountyForm();
  if (action === "workspace") workspace();
  if (action === "account") account();
  if (b.dataset.bounty)
    detail(b.dataset.bounty, { tab: "details" }).catch((err) =>
      toast(err.message),
    );
  if (b.dataset.category) {
    category = b.dataset.category;
    document.querySelectorAll("[data-category]").forEach((x) => {
      x.classList.toggle("selected", x === b);
      x.setAttribute("aria-pressed", String(x === b));
    });
    render();
  }
});
$("#pay-forward-filter").onclick = () => {
  $("#reward-filter").value =
    $("#reward-filter").value === "volunteer" ? "all" : "volunteer";
  render();
};
["#search", "#reward-filter", "#sort"].forEach((id) =>
  $(id).addEventListener("input", render),
);
try {
  await db.init();
  $("#environment").innerHTML = db.live
    ? "Every host is reviewed by the Core team before publication."
    : 'Preview board / Sample missions, no real rewards. <button data-action="account">Try the demo workspace</button>';
  if (db.live) {
    db.client.auth.onAuthStateChange((event) => {
      if (event === "PASSWORD_RECOVERY")
        setTimeout(() => {
          open(
            '<h2 id="dialog-title">Choose a new password</h2><form id="password-form"><input aria-label="New password" name="password" type="password" minlength="12" maxlength="128" autocomplete="new-password" required><p id="form-error" role="alert"></p><button class="primary">Update password</button></form>',
          );
          $("#password-form").onsubmit = async (e) => {
            e.preventDefault();
            const { error: err } = await db.client.auth.updateUser({
              password: new FormData(e.currentTarget).get("password"),
            });
            if (err) return error(err.message);
            await db.signOut();
            dialog.close();
            await refresh();
            toast("Password changed. Sign in again.");
          };
        }, 0);
    });
  }
  await refresh();
  const bountyId =
    new URLSearchParams(location.search).get("bounty") ||
    (location.hash.startsWith("#bounty=")
      ? decodeURIComponent(location.hash.slice(8))
      : null);
  if (bountyId) await detail(bountyId, { navigate: false, tab: "details" });
  if (location.hash === "#submit") bountyForm();
} catch (err) {
  $("#cards").innerHTML =
    '<div class="empty"><h3>The board could not load.</h3><p>Please refresh and try again.</p></div>';
  toast(err.message);
}

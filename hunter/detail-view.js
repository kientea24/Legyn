export const escapeText = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const esc = escapeText;
export function linkUrl(value) {
  try {
    const url = new URL(value);
    return ["https:", "http:"].includes(url.protocol) ? esc(url.href) : "#";
  } catch {
    return "#";
  }
}

// A small text-only brief format: headings and lists, with no raw HTML execution.
export function brief(text) {
  const lines = String(text || "").split("\n");
  let list = false;
  let html = "";
  for (const line of lines) {
    const bullet = /^\s*[-*]\s+(.+)$/.exec(line);
    if (bullet) {
      if (!list) html += "<ul>";
      list = true;
      html += `<li>${esc(bullet[1])}</li>`;
      continue;
    }
    if (list) {
      html += "</ul>";
      list = false;
    }
    const heading = /^#{1,4}\s+(.+)$/.exec(line);
    if (heading) html += `<h3>${esc(heading[1])}</h3>`;
    else if (line.trim()) html += `<p>${esc(line)}</p>`;
  }
  if (list) html += "</ul>";
  return html;
}

function commentMarkup(comment, replies, currentUser) {
  const removed = Boolean(comment.deleted_at);
  const long = comment.body?.length > 500;
  const body = removed
    ? '<p class="muted">Comment removed.</p>'
    : long
      ? `<details class="comment-expand"><summary>${esc(comment.body.slice(0, 300))}… <span>Read more</span></summary><p>${esc(comment.body)}</p></details>`
      : `<p>${esc(comment.body)}</p>`;
  return `<article class="discussion-comment" id="comment-${esc(comment.id)}">
    <div class="comment-avatar" aria-hidden="true">${removed ? "–" : esc(comment.display_name?.slice(0, 1).toUpperCase() || "B")}</div>
    <div class="comment-content"><div class="comment-author"><strong>${removed ? "Comment removed" : esc(comment.display_name)}</strong>${!removed && comment.author_role ? `<span class="pill">${esc(comment.author_role)}</span>` : ""}<time datetime="${esc(comment.created_at)}">${new Date(comment.created_at).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}</time></div>
      ${body}<div class="comment-actions">${!comment.parent_id ? `<button class="text-button" data-reply="${esc(comment.id)}">Reply${replies.length ? ` (${replies.length})` : ""}</button>` : ""}${!removed && comment.can_delete && currentUser ? `<button class="text-button" data-remove-comment="${esc(comment.id)}">Remove</button>` : ""}</div>
      <div id="reply-${esc(comment.id)}"></div>
      ${replies.length ? `<div class="comment-replies">${replies.map((reply) => commentMarkup(reply, [], currentUser)).join("")}</div>` : ""}
    </div></article>`;
}

export function detailMarkup({
  row,
  items,
  comments,
  related,
  currentUser,
  owner,
  tab,
  saved,
  reward,
  deadline,
  date,
  hostMarkup,
}) {
  const details = row.details || {};
  const discussionOpen = ["published", "completed"].includes(row.status);
  const commentCount = comments.filter((x) => !x.deleted_at).length;
  const commentLabel = commentCount === 1 ? "Comment" : "Comments";
  const open =
    row.status === "published" && Date.parse(row.deadline) > Date.now();
  const state = open
    ? "Submissions open"
    : row.status === "published"
      ? "Submissions closed"
      : ["pending", "interview"].includes(row.status)
        ? "Under review"
        : row.status;
  const section = (title, text) =>
    text
      ? `<section class="brief-section"><h2>${title}</h2><div class="brief-prose">${brief(text)}</div></section>`
      : "";
  const resources = (details.resources || "")
    .split("\n")
    .filter((x) => x.trim())
    .map((line) => {
      const divider = line.indexOf("|");
      const label = divider < 0 ? line : line.slice(0, divider).trim();
      const url = divider < 0 ? line : line.slice(divider + 1).trim();
      return linkUrl(url) === "#"
        ? `<li>${esc(line)}</li>`
        : `<li><a href="${linkUrl(url)}" target="_blank" rel="noopener noreferrer">${esc(label)}</a></li>`;
    })
    .join("");
  return `<a href="#board" class="detail-back" data-back-board>Back to bounties</a>
    <header class="bounty-page-header"><div class="bounty-page-identity"><span class="company-icon">${esc(row.startup.slice(0, 1))}</span><div><h1 id="bounty-page-title" tabindex="-1">${esc(row.title)}</h1><div class="listing-meta"><span>by ${esc(row.startup)}</span><span>${esc(row.category)}</span><span class="listing-state ${open ? "is-open" : ""}">${esc(state)}</span><a href="#discussion" data-discussion-link>${commentCount} ${commentLabel.toLowerCase()}</a></div></div></div><button id="bookmark-bounty" class="outline" aria-pressed="${saved}">${saved ? "Saved" : "Bookmark"}</button></header>
    ${row.sample ? '<p class="detail-demo-note">Example bounty. Rewards and submissions are for preview only.</p>' : ""}
    <div class="listing-layout"><aside class="listing-sidebar"><div class="listing-reward"><span class="pill ${esc(row.reward_type)}">${row.reward_type === "volunteer" ? "Pay It Forward" : row.reward_type === "equity" ? "Equity offer" : "Reward"}</span><div class="reward">${reward(row)}</div><p class="muted">${row.reward_type === "volunteer" ? "A contribution to the community" : "One selected submission"}</p></div>
      <div class="listing-stats"><div><strong>${items.length}</strong><span>Visible submissions</span></div><div><strong>${deadline(row)}</strong><span>${date(row.deadline)}</span></div></div>
      <button class="primary" id="submit-work" ${!open || owner ? "disabled" : ""}>${owner ? "Your bounty" : "Submit now"}</button>
      <div class="sidebar-section"><h3>Skills needed</h3><div class="tags">${row.skills.map((x) => `<span>${esc(x)}</span>`).join("")}</div></div>
      <div class="sidebar-section"><h3>Reward terms</h3><div class="brief-prose">${brief(row.reward_terms)}</div></div>
      ${details.announcement_date ? `<div class="sidebar-section"><h3>Winner announcement</h3><p>${date(details.announcement_date + "T12:00:00Z")}</p></div>` : ""}
      <div class="sidebar-section"><h3>Contact</h3><a href="${linkUrl(details.contact_url || row.website)}" target="_blank" rel="noopener noreferrer">${details.contact_url ? "Contact the host" : "Visit startup website"}</a></div>
      ${related.length ? `<div class="sidebar-section related-listings"><h3>More bounties</h3>${related.map((x) => `<button data-bounty="${esc(x.id)}"><span>${esc(x.title)}</span><small>${esc(x.startup)} / ${reward(x)}</small></button>`).join("")}</div>` : ""}</aside>
      <div class="listing-main">${hostMarkup(row, "story")}<div class="listing-tabs" role="tablist" aria-label="Bounty information"><button role="tab" id="details-tab" aria-controls="bounty-tab-panel" aria-selected="${tab === "details"}" data-detail-tab="details">Details</button><button role="tab" id="submissions-tab" aria-controls="bounty-tab-panel" aria-selected="${tab === "submissions"}" data-detail-tab="submissions">Submissions (${items.length})</button></div>
      <div id="bounty-tab-panel" role="tabpanel" aria-labelledby="${tab === "details" ? "details-tab" : "submissions-tab"}">
      ${
        tab === "details"
          ? `${section("About the bounty", row.description)}${section("Deliverables & requirements", row.deliverables)}${section("Eligibility", details.eligibility)}${section("Judging criteria", row.criteria)}${resources ? `<section class="brief-section"><h2>Resources</h2><ul class="resource-links">${resources}</ul></section>` : ""}${section("Terms", details.terms)}`
          : `<section class="brief-section"><h2>Submissions</h2><p class="muted">Contributors choose whether their work is public.</p>${items.map((x) => `<article class="submission"><span class="status">${esc(x.status)}</span><h3>${esc(x.title)}</h3><p>by ${esc(x.display_name || "Builder")}</p><p class="prose">${esc(x.pitch)}</p>${x.contact_email ? `<p class="muted">Private contributor contact: ${esc(x.contact_email)}</p>` : ""}<a href="${linkUrl(x.url)}" target="_blank" rel="noopener noreferrer">View submitted work</a>${owner && row.status === "published" ? `<div class="actions"><button class="outline" data-select="${esc(x.id)}">Select this submission</button></div>` : ""}</article>`).join("") || '<p class="muted">No visible submissions yet.</p>'}</section>`
      }
      </div>
      <section class="discussion" id="discussion" aria-labelledby="discussion-title"><h2 id="discussion-title">${commentCount} ${commentLabel}</h2>
        ${!discussionOpen ? '<p class="muted">Discussion opens after Core team approval.</p>' : currentUser ? `<form id="comment-form"><label for="comment-body">Write a comment</label><textarea id="comment-body" name="body" maxlength="3000" required placeholder="Ask a question or share an update"></textarea><p class="form-error" id="comment-error" role="alert"></p><button class="primary">Post comment</button></form>` : '<p class="muted"><button class="text-button" data-action="account">Sign in</button> to join the discussion.</p>'}
        <div class="comment-thread">${
          comments
            .filter((x) => !x.parent_id)
            .map((x) =>
              commentMarkup(
                x,
                comments.filter((r) => r.parent_id === x.id),
                currentUser,
              ),
            )
            .join("") || '<p class="muted">No comments yet.</p>'
        }</div>
      </section></div></div>`;
}

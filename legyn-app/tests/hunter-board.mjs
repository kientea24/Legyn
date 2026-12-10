import { test } from "node:test";
import assert from "node:assert/strict";
import { sortBounties } from "../../hunter/board.js";
import { brief, linkUrl } from "../../hunter/detail-view.js";

const rows = [
  {
    id: "cash",
    reward_type: "cash",
    created_at: "2026-12-09",
    deadline: "2026-12-12",
  },
  {
    id: "volunteer-old",
    reward_type: "volunteer",
    created_at: "2026-12-01",
    deadline: "2026-12-20",
  },
  {
    id: "crypto",
    reward_type: "crypto",
    created_at: "2026-12-08",
    deadline: "2026-12-15",
  },
  {
    id: "volunteer-new",
    reward_type: "volunteer",
    created_at: "2026-12-05",
    deadline: "2026-12-18",
  },
];
test("briefs render headings and lists while escaping host HTML", () => {
  const html = brief(
    "## Requirements\n- Bring source files\n<script>alert(1)</script>",
  );
  assert.match(html, /<h3>Requirements<\/h3>/);
  assert.match(html, /<li>Bring source files<\/li>/);
  assert.ok(!html.includes("<script>"));
  assert.match(html, /&lt;script&gt;/);
  assert.equal(linkUrl("javascript:alert(1)"), "#");
});
test("default board prioritizes Pay It Forward, then newest within each group", () => {
  assert.deepEqual(
    sortBounties(rows).map((x) => x.id),
    ["volunteer-new", "volunteer-old", "cash", "crypto"],
  );
  assert.equal(rows[0].id, "cash");
});
test("visitors can explicitly choose chronological or deadline order", () => {
  assert.deepEqual(
    sortBounties(rows, "newest").map((x) => x.id),
    ["cash", "crypto", "volunteer-new", "volunteer-old"],
  );
  assert.deepEqual(
    sortBounties(rows, "deadline").map((x) => x.id),
    ["cash", "crypto", "volunteer-new", "volunteer-old"],
  );
});

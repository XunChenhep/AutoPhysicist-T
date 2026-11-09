import assert from "node:assert/strict";
import test from "node:test";
import { workspaceSourceReference } from "../src/v4/workspaceSourceReference.js";

test("workspace source selection uses canonical new/legacy IDs and retains exact versions", () => {
  for (const id of ["gr-qc/9504004v2", "hep-th/0405231v2", "hep-th/9907001v3", "1001.0785v1", "0809.4266v1", "0909.4194v1", "2512.01836", "math.GT/0309136v1"]) {
    for (const input of [id, `arXiv:${id}`, `Start from arXiv : ${id}.`, `https://arxiv.org/abs/${id}`,
      `https://arxiv.org/pdf/${id}.pdf`, `https://export.arxiv.org/src/${id}`, `arxiv.org/abs/${id}`,
      `Please use [this source](https://arxiv.org/abs/${id}).`, `arXiv:${id} https://arxiv.org/abs/${id}`,
      `arXiv: https://arxiv.org/abs/${id}`, `从arXiv:${id} 开始`, `\`arXiv:${id}\``]) {
      assert.equal(workspaceSourceReference(input), id, input);
    }
  }
});

test("workspace source selection rejects malformed, ambiguous and misleading references without truncation", () => {
  for (const input of ["arXiv:", "arXiv:bad", "arXiv:2512.01836v0", "arXiv:2513.01836v1", "arXiv:gr-qc/9504004v2junk",
    "2512.01836v0", "hep-th/0405231v0", "arXiv:gr-qc/9504004v2 arXiv:hep-th/0405231v2",
    "arXiv:2512.01836v1 arXiv:2512.01836v2", "https://arxiv.org.evil.invalid/abs/2512.01836v1",
    "https://evil.invalid/arxiv.org/abs/2512.01836v1", "https://arxiv.org@evil.invalid/abs/2512.01836v1",
    "https://arxiv.org/abs/2512.01836v1?x=1", "https://arxiv.org/abs/2512.01836v1#x",
    "https://arxiv.org:999/abs/2512.01836v1", "https://arxiv.org/abs/2512.01836v1/extra"]) {
    assert.throws(() => workspaceSourceReference(input), /valid arXiv reference/, input);
  }
  for (const input of ["", "continue", "Start with the uploaded source.", "How does arXiv work?", "https://example.org/article"]) {
    assert.equal(workspaceSourceReference(input), null, input);
  }
});

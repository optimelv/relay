import assert from 'node:assert/strict';
import test from 'node:test';
import { errorSummary, sourceReviewError } from '../src/lib/error-message.js';

test('source failures distinguish an invalid address from retryable connection and access failures', () => {
  for (const error of ['Use an HTTPS GitHub repository URL.', 'Use a clean HTTPS GitHub URL.', 'Repository must be exactly https://github.com/owner/repo.', 'Use a GitHub repository, skill folder or SKILL.md link.', 'This GitHub tree URL has an ambiguous branch/path. Use a full commit SHA in the URL.']) {
    assert.equal(sourceReviewError(error).field, 'repository');
    assert.match(sourceReviewError(error).summary, /SKILL\.md link/);
  }
  for (const error of ['Request timed out.', 'fetch failed', 'fatal: Authentication failed for https://github.com/a/b']) {
    assert.equal(sourceReviewError(error).field, undefined, 'Network/access errors must not falsely mark a valid URL invalid');
    assert.match(sourceReviewError(error).summary, /try again/);
  }
  assert.match(sourceReviewError('QA fixture accepts only https://github.com/relay-qa/skills.').summary, /Check its address and try again/);
  assert.equal(sourceReviewError('Outcome uncertain; inspect Codex before retrying.').summary, 'Outcome uncertain; inspect Codex before retrying.');
  const plugin = sourceReviewError('Plugin manifest is not a standalone skill source: /private/tmp/staging/repository');
  assert.match(plugin.summary, /plugin marketplace/);
  assert.equal(plugin.field, undefined, 'A native plugin boundary is not an invalid URL');
});

test('error summaries preserve uncertainty and leave paths and long diagnostics to exact details', () => {
  assert.equal(errorSummary('Its outcome is uncertain; refresh in Codex before retrying. Extra diagnostics.'), 'Its outcome is uncertain; refresh in Codex before retrying.');
  assert.equal(errorSummary('Cannot read /Users/example/settings.json. Extra diagnostics.', 'Library needs attention.'), 'Library needs attention.');
  assert.equal(errorSummary('x'.repeat(400)), 'This action needs attention.');
  assert.equal(errorSummary('Files changed after review. Create a new plan.'), 'Files changed after review.');
});

test('review summary keeps warnings once and preserves unrelated source text', async () => {
  const { reviewSummary } = await import('../src/lib/error-message.js');
  assert.equal(reviewSummary('Review this package. Local edits are preserved.', ['Local edits are preserved.']), 'Review this package.');
  assert.equal(reviewSummary('Local edits are preserved.', ['Local edits are preserved.']), 'Review the destination and changes below.');
  assert.equal(reviewSummary('Native data: <b>literal</b>', ['Other warning.']), 'Native data: <b>literal</b>');
  assert.equal(reviewSummary('Keep this description.', ['']), 'Keep this description.');
});

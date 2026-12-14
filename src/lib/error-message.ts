export function errorSummary(error: string, fallback = 'This action needs attention.') {
  const first = error.trim().split(/\n|(?<=\.)\s+/)[0];
  return first && first.length <= 180 && !/[\\/]|https?:/i.test(first) ? first : fallback;
}

export function reviewSummary(summary: string, warnings: string[]) {
  return warnings.reduce((text, warning) => warning ? text.replace(warning, '') : text, summary).trim() || 'Review the destination and changes below.';
}

export function sourceReviewError(error: string) {
  if (/Plugin manifest is not a standalone skill source/.test(error)) {
    return { summary: 'Link a single skill folder or install the plugin through your agent’s plugin marketplace.', field: undefined };
  }
  if (/Use (?:an?|a clean) HTTPS GitHub|Repository must be exactly|Expected a clean public GitHub|Use a GitHub repository|ambiguous branch\/path/i.test(error)) {
    return { summary: 'Use a public GitHub repository, skill folder, or SKILL.md link. Check the address and branch.', field: 'repository' as const };
  }
  if (/timed? ?out|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|ECONN|fetch failed|network error/i.test(error)) {
    return { summary: 'Could not reach the source. Check your connection and try again.', field: undefined };
  }
  if (/repository not found|authentication failed|could not read Username/i.test(error)) {
    return { summary: 'Repository unavailable. Check its URL and access, then try again.', field: undefined };
  }
  return { summary: errorSummary(error, 'Could not inspect this source. Check its address and try again.'), field: undefined };
}

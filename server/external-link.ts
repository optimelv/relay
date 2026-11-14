export function externalLink(value: string): string | undefined {
  try {
    const url = new URL(value);
    if (value.length > 2048 || url.protocol !== 'https:' || url.username || url.password) return;
    return url.href;
  } catch { return; }
}

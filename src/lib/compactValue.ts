export function compactValue(value: string) {
  const characters = Array.from(value);
  return characters.length > 48 ? `${characters.slice(0, 16).join('')}…${characters.slice(-24).join('')}` : value;
}

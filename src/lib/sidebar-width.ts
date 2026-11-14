export const sidebarDefault = 260;
export const sidebarWidthKey = 'relay-sidebar-width';
export const sidebarMaximum = (viewport: number) => Math.min(360, Math.max(220, viewport - 480));
export function sidebarWidth(value: number, viewport = 1440): number {
  return Math.round(Math.max(220, Math.min(sidebarMaximum(viewport), Number.isFinite(value) ? value : sidebarDefault)));
}

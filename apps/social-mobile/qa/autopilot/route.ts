import { scenarios, type Scenario } from './fixture.ts';

export type Page = 'home' | 'settings' | 'history' | 'stop';
export const pages: readonly Page[] = ['home', 'settings', 'history', 'stop'];

export function qaRoute(url: string | null): { page: Page; scenario: Scenario; tail: boolean } | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    if (!['exp:', 'exps:'].includes(parsed.protocol) || !['localhost', '127.0.0.1'].includes(parsed.hostname)) return null;
    const path = parsed.pathname.match(/^\/--\/(home|settings|history|stop)\/?$/);
    if (!path) return null;
    const scenario = scenarios.find((value) => value === parsed.searchParams.get('scenario')) ?? 'normal';
    return { page: path[1] as Page, scenario, tail: parsed.searchParams.get('view') === 'end' };
  } catch {
    return null;
  }
}

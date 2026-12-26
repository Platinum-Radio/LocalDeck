import { describe, expect, it } from 'vitest';
import { updateChannelNotice } from '../src/updateChannelNotice';

describe('updatekanaal vergelijken met de geïnstalleerde versie', () => {
  const ahead = {status: 'current', currentVersion: '2.0.1', latestVersion: '1.2.0'} as const;
  it.each([false, true])('toont beide versies en sluit een downgrade uit (EN: %s)', english => {
    const notice = updateChannelNotice(ahead, english);
    expect(notice?.message).toContain('2.0.1');
    expect(notice?.message).toContain('1.2.0');
    expect(notice?.message).toContain(english ? 'will not downgrade' : 'geen oudere versie');
  });
  it('vergelijkt ook het bètakanaal op versievolgorde', () => {
    expect(updateChannelNotice({...ahead, latestVersion: '2.0.1-beta.5'}, false)).toBeDefined();
  });
  it.each(['v2.0.1+build.2', '2.0.10', 'onbekend', undefined])('meldt geen voorsprong voor %s', latestVersion => {
    expect(updateChannelNotice({...ahead, latestVersion}, false)).toBeUndefined();
  });
  it.each(['checking','error','available'] as const)('negeert oude gegevens tijdens %s', status => {
    expect(updateChannelNotice({...ahead, status}, true)).toBeUndefined();
  });
});

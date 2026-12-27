import {describe,expect,it} from 'vitest';
import {connectPreference,connectRequest} from './connect';

describe('LocalDeck Connect',()=>{
  it('only accepts an explicit, standalone association change',()=>{
    expect(connectPreference(['--localdeck-connect=enable'])).toBe(true);
    expect(connectPreference(['--localdeck-connect=disable'])).toBe(false);
    expect(connectPreference(['--localdeck-connect=enable','localdeck://new/php'])).toBeUndefined();
    expect(connectPreference(['--','--localdeck-connect=enable'])).toBeUndefined();
    expect(connectPreference(['localdeck://new/php'])).toBeUndefined();
  });
  it('accepts a Windows argument separator but no extra URI data',()=>{
    expect(connectRequest(['app','--','localdeck://new/wordpress'])).toBe('wordpress');
    expect(connectRequest(['app','--','localdeck://new/wordpress%2Ffolder'])).toBeNull();
  });
  it.each(['php','wordpress','laravel','symfony'])('requests a blank %s wizard',name=>{
    expect(connectRequest(['app','localdeck://new/'+name])).toBe(name);
  });
  it('rejects unknown actions, embedded paths and ambiguous requests',()=>{
    for(const args of [[],['localdeck://new/php?dir=x'],['localdeck://new/php#x'],['localdeck://new/../php'],
      ['localdeck://new/php','localdeck://new/symfony'],['localdeck://new/php\n'],['localdeck://run/php']]){
      expect(connectRequest(args)).toBeNull();
    }
  });
});

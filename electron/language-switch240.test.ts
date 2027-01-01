import {afterEach,expect,it,vi} from 'vitest';
import {effectiveLanguage,saveUiLanguage,translateText} from '../src/i18n';

afterEach(()=>{vi.unstubAllGlobals();vi.resetModules()});

it('stores and restores language across starts, switches back and leaves a rejected selection unchanged',async()=>{
 const values=new Map<string,string>();
 const updateSettings=vi.fn(async(settings:{language:string})=>({settings}));
 const dispatchEvent=vi.fn();
 vi.stubGlobal('localStorage',{getItem:(key:string)=>values.get(key),setItem:(key:string,value:string)=>values.set(key,value)});
 vi.stubGlobal('window',{localdeck:{updateSettings},dispatchEvent});
 await saveUiLanguage('en');
 expect(updateSettings).toHaveBeenLastCalledWith({language:'en'});
 expect(dispatchEvent.mock.calls[0][0].detail).toBe('en');
 vi.resetModules();
 const restart=await import('../src/i18n');
 expect(restart.effectiveLanguage('en')).toBe('en');
 updateSettings.mockRejectedValueOnce(new Error('not saved'));
 await expect(restart.saveUiLanguage('nl')).rejects.toThrow('not saved');
 expect(dispatchEvent).toHaveBeenCalledTimes(1);
 expect([...values.values()]).toEqual(['en']);
 await restart.saveUiLanguage('nl');
 expect(updateSettings).toHaveBeenLastCalledWith({language:'nl'});
 expect(dispatchEvent.mock.calls[1][0].detail).toBe('nl');
 expect([...values.values()]).toEqual(['nl']);
 expect(effectiveLanguage('nl')).toBe('nl');
});

it('preserves local addresses and file names regardless of language',()=>{
 for(const raw of ['D:\\Mijn projecten\\poorten\\bestanden','https://projecten.local/rapport','naam@projecten.local']){
  for(const lang of ['nl','en'] as const)expect(translateText(raw,lang)).toBe(raw);
 }
});

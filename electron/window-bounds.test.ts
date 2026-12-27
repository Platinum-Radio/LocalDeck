import {describe,expect,it} from 'vitest';
import {windowBounds} from './window-bounds';

describe('Windows work area',()=>{
  it.each([1,1.25,1.5])('fits both displays at scale %s including the taskbar',scale=>{
    for(const [w,h] of [[1366,768],[1920,1080]]){
      const area={width:Math.floor(w/scale),height:Math.floor(h/scale)-48};
      const bounds=windowBounds(area,NaN,NaN);
      expect(bounds.width).toBeLessThanOrEqual(area.width);
      expect(bounds.height).toBeLessThanOrEqual(area.height);
      expect(bounds.minWidth).toBeLessThanOrEqual(bounds.width);
      expect(bounds.minHeight).toBeLessThanOrEqual(bounds.height);
    }
  });
  it('keeps the normal size and minimum on a roomy desktop',()=>{
    expect(windowBounds({width:1920,height:1032},NaN,NaN)).toEqual({width:1420,height:900,minWidth:900,minHeight:620});
  });
  it('allows a small capture without forcing the usual desktop minimum',()=>{
    expect(windowBounds({width:1366,height:720},910,512,true).height).toBe(512);
  });
});

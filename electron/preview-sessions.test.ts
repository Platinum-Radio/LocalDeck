import {EventEmitter} from 'node:events';
import type {BrowserWindow,Session} from 'electron';
import {expect,it,vi} from 'vitest';
import {drainPreviews,trackPreview} from './preview-sessions.js';

function fakeWindow(){
 const events=new EventEmitter();
 let destroyed=false;
 return Object.assign(events,{
  isDestroyed:()=>destroyed,
  destroy(){destroyed=true;events.emit('closed')}
 }) as unknown as BrowserWindow;
}

it('releases preview sockets after a thumbnail or live window closes and waits during quit',async()=>{
 let finish!:()=>void;
 const open=new Promise<void>(resolve=>{finish=resolve});
 const local=vi.fn(async()=>{}),live=vi.fn(()=>open);
 const thumbnail=fakeWindow(),browser=fakeWindow();
 const done=trackPreview(thumbnail,{closeAllConnections:local} as unknown as Session);
 trackPreview(browser,{closeAllConnections:live} as unknown as Session);
 thumbnail.destroy();
 await done;
 expect(local).toHaveBeenCalledOnce();
 expect(live).not.toHaveBeenCalled();
 const closed=vi.fn();
 const quitting=drainPreviews().then(closed);
 await Promise.resolve();
 expect(browser.isDestroyed()).toBe(true);
 expect(live).toHaveBeenCalledOnce();
 expect(closed).not.toHaveBeenCalled();
 finish();
 await quitting;
 await drainPreviews();
 expect(closed).toHaveBeenCalledOnce();
 expect(live).toHaveBeenCalledOnce();
 expect(local).toHaveBeenCalledOnce();
});

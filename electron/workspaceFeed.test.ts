import {afterEach,expect,it,vi} from 'vitest';
import {pollWebsites,watchWorkspace} from '../src/workspaceFeed';

class Page extends EventTarget{
 hidden=false;
 visibility(hidden:boolean){
  this.hidden=hidden;
  this.dispatchEvent(new Event('visibilitychange'));
 }
}
afterEach(()=>{vi.useRealTimers()});

it('ignores a stale startup response and delivers just the latest tray snapshot',async()=>{
 const page=new Page();
 const bootstrap=Promise.withResolvers<number>();
 let push!:(n:number)=>void;
 const accept=vi.fn(),close=vi.fn(),failed=vi.fn();
 const stop=watchWorkspace<number>(page,{
  read:()=>bootstrap.promise, subscribe:cb=>{push=cb;return close},accept,failed
 });
 await Promise.resolve();
 push(2);
 bootstrap.resolve(1);
 await Promise.resolve();
 expect(accept.mock.calls).toEqual([[2]]);
 page.visibility(true);
 for(let i=3;i<=60;i++)push(i);
 expect(accept).toHaveBeenCalledOnce();
 page.visibility(false);
 expect(accept.mock.calls).toEqual([[2],[60]]);
 expect(failed).not.toHaveBeenCalled();
 stop();
 push(61);
 expect(accept).toHaveBeenCalledTimes(2);
 expect(close).toHaveBeenCalledOnce();
});

it('does not request state for a discarded mount and reports genuine startup failures',async()=>{
 const page=new Page(),failed=vi.fn(),read=vi.fn(async()=>{throw Error('offline')});
 const feed={read,subscribe:()=>()=>{},accept:vi.fn(),failed};
 watchWorkspace(page,feed)();
 const stop=watchWorkspace(page,feed);
 await Promise.resolve();
 await Promise.resolve();
 expect(read).toHaveBeenCalledOnce();
 expect(failed).toHaveBeenCalledOnce();
 stop();
});

it('suspends scans when hidden, checks immediately when shown, and does not overlap or leak timers',async()=>{
 vi.useFakeTimers();
 const page=new Page();
 page.visibility(true);
 const first=Promise.withResolvers<void>();
 const scan=vi.fn(async()=>{}).mockImplementationOnce(()=>first.promise);
 const stop=pollWebsites(page,scan);
 await vi.advanceTimersByTimeAsync(20000);
 expect(scan).not.toHaveBeenCalled();
 page.visibility(false);
 expect(scan).toHaveBeenCalledOnce();
 page.visibility(true);
 page.visibility(false);
 await vi.advanceTimersByTimeAsync(10000);
 expect(scan).toHaveBeenCalledOnce();
 first.resolve();
 await vi.advanceTimersByTimeAsync(1800);
 expect(scan).toHaveBeenCalledTimes(2);
 page.visibility(true);
 await vi.advanceTimersByTimeAsync(60000);
 expect(scan).toHaveBeenCalledTimes(2);
 page.visibility(false);
 expect(scan).toHaveBeenCalledTimes(3);
 stop();
 await vi.advanceTimersByTimeAsync(10000);
 expect(scan).toHaveBeenCalledTimes(3);
 expect(vi.getTimerCount()).toBe(0);
});

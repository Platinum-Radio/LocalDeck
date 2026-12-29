import {describe,expect,it,vi} from 'vitest';
import {ServiceRequests} from './service-requests.js';
import type {AppState} from './types.js';

function setup(){
 const notify=vi.fn();
 const queue=new ServiceRequests(()=>({services:[]} as unknown as AppState),notify);
 return {queue,notify};
}

describe('service commands',()=>{
 it('joins rapid clicks and clears the pending indicator after success',async()=>{
  const {queue,notify}=setup(),start=vi.fn(async()=>{});
  const first=queue.run('php',true,start);
  expect(queue.run('php',true,start)).toBe(first);
  expect(queue.pending('php')).toBe('start');
  expect(queue.pending('mysql')).toBeUndefined();
  await first;
  expect(start).toHaveBeenCalledOnce();
  expect(queue.pending('php')).toBeUndefined();
  expect(notify).toHaveBeenCalledTimes(2);
 });
 it('orders dependencies, bulk commands and a later opposite intent',async()=>{
  const {queue}=setup(),order:string[]=[];
  const one=queue.run('apache',true,async()=>{order.push('php');await Promise.resolve();order.push('apache')});
  const two=queue.run('all',false,async()=>{order.push('stop')});
  const three=queue.run('apache',true,async()=>{order.push('restart')});
  expect(queue.pending('mysql')).toBe('stop');
  await Promise.all([one,two,three]);
  expect(order).toEqual(['php','apache','stop','restart']);
  expect(queue.pending('mysql')).toBeUndefined();
 });
 it('does not suppress a failed command or block retries',async()=>{
  const {queue}=setup();
  await expect(queue.run('phpmyadmin',true,async()=>{throw Error('port busy')})).rejects.toThrow('port busy');
  expect(queue.pending('phpmyadmin')).toBeUndefined();
  await expect(queue.run('phpmyadmin',true,async()=>{})).resolves.toBeDefined();
 });
});

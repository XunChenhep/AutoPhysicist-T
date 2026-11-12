import { test } from 'node:test';
import assert from 'node:assert/strict';
import { proofReadWindow } from '../../lightweight/blind/proofReadWindow.mjs';
test('original ordering is retained with no more than eight concurrent complete reads', async () => {
  let active = 0, maximum = 0, completed = 0;
  const result = await proofReadWindow(Array.from({length:25},(_,i)=>i), async value => {
    active++; maximum = Math.max(maximum,active);
    await new Promise(resolve=>setTimeout(resolve, value%3+1)); active--; completed++; return value*2;
  });
  assert.equal(maximum,8); assert.equal(active,0); assert.equal(completed,25);
  assert.deepEqual(result,Array.from({length:25},(_,i)=>i*2));
});
test('all original end reads settle even when an early or late drift is detected', async () => {
  let done=0,active=0; const errors=[new Error('early exact byte drift'),new Error('late exact byte drift')];
  await assert.rejects(proofReadWindow(Array.from({length:19},(_,i)=>i),async value=> {
    active++; await new Promise(resolve=>setTimeout(resolve,1)); active--; done++;
    if(value===1)throw errors[0]; if(value===18)throw errors[1]; return value;
  }),e=>e===errors[0]); assert.equal(done,19); assert.equal(active,0);
});
test('empty window does not perform any read or grant authority',async()=> {
  assert.deepEqual(await proofReadWindow([],()=>assert.fail()),[]);
});
test('a later proof window freshly reads the same identity and detects its changed bytes',async()=> {
  let bytes='old',calls=0;
  const read=async()=>{calls++;assert.equal(bytes,'old');return bytes;};
  await proofReadWindow(['same pinned file'],read); bytes='changed';
  await assert.rejects(proofReadWindow(['same pinned file'],read)); assert.equal(calls,2);
});

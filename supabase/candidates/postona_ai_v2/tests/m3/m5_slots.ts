import assert from 'node:assert/strict';
import {slotTimesPreview} from './apps/social-mobile/src/features/autopilot/wire.ts';
const cases=JSON.parse(Deno.args[0]);
for(const c of cases)assert.deepEqual(slotTimesPreview(c.frequency.perDay,c.posting_window.start,c.posting_window.end),c.expected,c.case);
console.log('App slot cases:',cases.length,'PASS');

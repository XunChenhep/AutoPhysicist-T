import assert from "node:assert/strict";
import test from "node:test";
import { decodeLosslessContext, encodeLosslessContext } from "../src/v4/losslessContextEncoding.js";
import { restoreNumericJsonString } from "../src/v4/losslessNumericJsonText.js";
import { shareNumericPrefixes } from "../src/v4/losslessNumericPrefixes.js";
import { compactStructuralWireValue } from "../src/v4/losslessStructuralWire.js";
import { LOSSLESS_CONTEXT_FORMAT } from "../src/v4/losslessContextEncoding.js";
const nearestFinite = Number("0.12345678901234567"); // Explicit binary fixture; original JSON lexemes below stay exact.

test("Python numerical JSON stays byte-exact while its repeated structure is packed", () => {
  const row = (i: number) => `{"model":"synthetic","refinement":${i}.0,"zero":-0.0,"error":1.234e-07,"large":1e+020,"value":0.12345678901234567,"passed":true,"literal":"1e-07 is text; \\"escaped\\""}`;
  const text = `{"rows":[${Array.from({ length: 180 }, (_, i) => row(i)).join(",")}],"unicode":"\\u03bc"}`;
  JSON.parse(text); // It is a numerical JSON string, not an object supplied as authority.
  const input = { receipt: { text, unknownFutureField: "unchanged" } };
  const encoded = encodeLosslessContext(input);
  assert.deepStrictEqual(decodeLosslessContext(JSON.parse(JSON.stringify(encoded))), input);
  assert.ok(Buffer.byteLength(JSON.stringify(encoded)) < Buffer.byteLength(JSON.stringify(input)) * .6,
    "Number spellings must not disable complete structural packing.");
  assert.ok(JSON.stringify(encoded).includes('"~:np"'), "Exact numeric spelling patches need a declared reversible representation.");
});

test("numeric JSON patches preserve signs, exponent spelling, integer lexemes and Unicode exactly", () => {
  for (const text of [
    '[1.0,-0.0,1e-07,1E+020,9007199254740993,{"text":"123\\"-0.0","mu":"\\u03bc"}]',
    '[1.0,"μ",-0.0]\n',
    '[1.0,"\\u03bc",-0.0]\n',
    '[1.0,"\\uD800",{"__proto__":-0.0}]',
    '{"2":1.0,"1":2.0}', // Integer-key reordering must fall back, not alter the source.
    '{"a":1.0,"a":2.0}', // Duplicate keys must not disappear.
    '{ "value" : 1.0, "s" : "\\/" }',
    '[-0.0,1e400]', // Nonfinite parsed JSON stays literal; no null conversion.
    '1.0', '-0.0', '1e-07',
  ]) {
    const value = { text, again: text };
    const before = JSON.stringify(value), encoded = encodeLosslessContext(value);
    assert.deepStrictEqual(decodeLosslessContext(JSON.parse(JSON.stringify(encoded))), value);
    assert.equal(JSON.stringify(value), before);
  }
});

test("numeric JSON decoder rejects malformed or value-changing spelling patches", () => {
  const valid = { format:'autophysicist.lossless-context.v7', mode:'packed', shared:[], data:['~:np',[1,2], 'compact', [[0,'1.0']]] };
  assert.equal(decodeLosslessContext(valid),'[1.0,2]');
  assert.throws(()=>decodeLosslessContext({...valid,format:'autophysicist.lossless-context.v6'}),TypeError);
  assert.equal(restoreNumericJsonString([1,2],'python',[]),'[1.0,2.0]');
  assert.equal(restoreNumericJsonString([.00001,1e20,1e-7,0],'python',[]),'[1e-05,1e+20,1e-07,0.0]');
  for(const patches of [[[-1,'1.0']], [[-0,'1.0']], [[2,'1.0']], [[.5,'1.0']], [[0,'2.0']],
    [[0,'01.0']], [[0,'1.0,3']], [[0,'NaN']], [[0,'1e400']], [[0,'1']], [[0,'1.0'],[0,'1.00']],
    [[1,'2.0'],[0,'1.0']], [[0,1]], [[0,'1.0','extra']]]) {
    assert.throws(()=>restoreNumericJsonString([1,2],'compact',patches),TypeError);
  }
  assert.throws(()=>restoreNumericJsonString([1,2],'unknown',[[0,'1.0']]),TypeError);
});

test("historical v6 complete numeric records remain decodable under unchanged rules", () => {
  const old = {format:'autophysicist.lossless-context.v6',mode:'packed',shared:[['value','status']],
    data:['~:r','~0',[1.2345678901234567,'unchanged']]};
  assert.deepStrictEqual(decodeLosslessContext(old),{value:1.2345678901234567,status:'unchanged'});
  assert.deepStrictEqual(decodeLosslessContext({format:'autophysicist.lossless-context.v6',mode:'plain',data:['~:np',1]}),['~:np',1]);
});

test("complete pretty historical responses share structure without changing whitespace or authority", () => {
  const accepted = {stage:'test',summary:'Exact historical science, not rewritten.', checks:Array.from({length:40},(_,i)=>({id:`C${i}`,value:i/13,reason:'Repeated complete reason'}))};
  const response=JSON.stringify({artifacts:[{content:accepted}],decision:{status:'failed'}},null,2);
  const input={accepted,downgrade:{authoredResponse:response}};
  const encoded=encodeLosslessContext(input);
  assert.deepStrictEqual(decodeLosslessContext(JSON.parse(JSON.stringify(encoded))),input);
  assert.ok(Buffer.byteLength(JSON.stringify(encoded))<Buffer.byteLength(JSON.stringify(input))*.6);
  const noNumbers=JSON.stringify({a:'μ',b:['x','y']},null,2)+'\n';
  assert.equal(restoreNumericJsonString({a:'μ',b:['x','y']},'pretty2-line',[]),noNumbers);
});

test("repeated long finite numbers share exact values without rounding", () => {
  const value=Array.from({length:100},(_,i)=>({index:i,reference:nearestFinite,alternate:9.876543210123456e-19}));
  const encoded=encodeLosslessContext(value);
  assert.deepStrictEqual(decodeLosslessContext(JSON.parse(JSON.stringify(encoded))),value);
  assert.ok(Buffer.byteLength(JSON.stringify(encoded))<Buffer.byteLength(JSON.stringify(value))*.6);
});

test("close refinement values share exact decimal prefixes, never rounded numerical differences", () => {
  const input={format:LOSSLESS_CONTEXT_FORMAT,mode:'packed' as const,data:[0.12345678901234568,0.12345678901234569,{$lossless:'negative-zero'},'~!0.111'],shared:[nearestFinite]};
  const prior=structuredClone(input),packed=shareNumericPrefixes(input);
  const wire=JSON.parse(JSON.stringify({...packed,data:compactStructuralWireValue(packed.data),shared:packed.shared!.map(compactStructuralWireValue)}));
  assert.deepStrictEqual(decodeLosslessContext(wire),[0.12345678901234568,0.12345678901234569,-0,'~!0.111']);
  assert.deepStrictEqual(input,prior);
  assert.ok(JSON.stringify(wire).includes('~!'));
});

test("numeric-prefix decoding rejects cycles, unknown references and noncanonical results", () => {
  const packet=(data:unknown,shared:unknown[]=[])=>({format:LOSSLESS_CONTEXT_FORMAT,mode:'packed',data,shared});
  assert.equal(decodeLosslessContext(packet('~!0.g8',[nearestFinite])),.123456789012348);
  for(const [data,shared] of [
    ['~!0.g8',[]], ['~!0.g8',['not a number']], ['~!0.g8',['~!0.g8']],
    ['~!00.g8',[nearestFinite]], ['~!0.08',[nearestFinite]],
    ['~!0.z8',[nearestFinite]], ['~!0.gNaN',[nearestFinite]],
    ['~!0.g8',[true]], ['~!0.g',[nearestFinite]],
  ] as [unknown,unknown[]][]) assert.throws(()=>decodeLosslessContext(packet(data,shared)),TypeError);
  assert.throws(()=>decodeLosslessContext({...packet('~!0.g8',[nearestFinite]),format:'autophysicist.lossless-context.v6'}),TypeError);
});

test("compact referenced records preserve every field and reject ambiguous historical interpretation", () => {
  const packet=(data:unknown,shared:unknown[]=[])=>({format:LOSSLESS_CONTEXT_FORMAT,mode:'packed',data,shared});
  assert.deepStrictEqual(decodeLosslessContext(packet(['~#0','~1','~1'],[['__proto__','b'],{value:[1,2]}])),
    JSON.parse('{"__proto__":{"value":[1,2]},"b":{"value":[1,2]}}'));
  for(const data of [['~#00',1],['~#-1',1],['~#A',1],['~#900719925474099200',1],['~#0'],['~#1',1]])
    assert.throws(()=>decodeLosslessContext(packet(data,[['x']])),TypeError);
  assert.throws(()=>decodeLosslessContext(packet(['~#0',1,2],[['x','x']])),TypeError);
  assert.throws(()=>decodeLosslessContext(packet(['~#0',1],[['~#0',1]])),TypeError);
  assert.throws(()=>decodeLosslessContext({...packet(['~#0',1],[['x']]),format:'autophysicist.lossless-context.v6'}),TypeError);
  const literal=['~#0','~!0.g8','~:np'];
  assert.deepStrictEqual(decodeLosslessContext(encodeLosslessContext({literal,again:literal})),{literal,again:literal});
});

test("profitable new numeric bases round-trip deterministic refinement-like values without mutation", () => {
  let state=87319;
  const random=()=>((state=Math.imul(state,1664525)+1013904223>>>0)/4294967296);
  const rows=Array.from({length:250},(_,i)=>{
    const base=(random()-.5)*Math.pow(10,(i%16)-8);
    return [base,base*(1+1e-13),base*(1-2e-14),base,1e-308,Number.MIN_VALUE,-Number.MAX_VALUE];
  });
  const original=structuredClone(rows),wire=encodeLosslessContext({rows,negativeZero:-0,literal:'~#17'});
  assert.deepStrictEqual(decodeLosslessContext(JSON.parse(JSON.stringify(wire))),{rows,negativeZero:-0,literal:'~#17'});
  assert.deepStrictEqual(rows,original);
  assert.equal(JSON.stringify(encodeLosslessContext({rows,negativeZero:-0,literal:'~#17'})),JSON.stringify(wire));
});

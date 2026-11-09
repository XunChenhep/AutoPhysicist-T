import assert from "node:assert/strict";
import test from "node:test";
import { scanTexDisplays, decodeTexCatalog, encodeTexCatalog } from "../src/utils/texDisplay.js";
import { buildSourceBundleFromSingleText, buildSourceBundlePromptChunks } from "../src/utils/sourceBundle.js";
import { extractSourceFormulaLedgerDisplayEnvironments as displays, extractSourceFormulaLedgerInlineMathCandidates as inline } from "../src/services/sourceFormulaLedgerFidelity.js";
const definitions = String.raw`\newcommand{\be}{\begin{equation}}
\newcommand{\ee}{\end{equation}}
\def\bea{\begin{eqnarray}}
\def\eea{\end{eqnarray}}`;

test("locally declared be/bea aliases yield real bodies, never their definition fragments", () => {
  const text=definitions+String.raw`
\be E=mc^2 \ee
\bea x&=&y \\ a&=&b \eea
\begin{equation}z=3\end{equation}
$$w=4$$`;
  assert.deepEqual(displays(text),[{kind:"equation",body:"E=mc^2"},{kind:"eqnarray",body:String.raw`x&=&y \\ a&=&b`},{kind:"equation",body:"z=3"},{kind:"double-dollar",body:"w=4"}]);
});
test("definition order, local scope, provide/renew/let, comments and literal text do not invent formulas",()=>{
  const text=String.raw`\be not-declared \ee
% 😀 \begin{equation}comment\end{equation}
\newcommand{\textonly}{$not_inline$}
\newcommand{\be}{\begin{equation}}
\newcommand{\ee}{\end{equation}}
\providecommand{\be}{ignored}
\let\start=\be
{\renewcommand{\be}{text}\be not-a-display}
\start a+\text{$inner$}=b \ee
\verb|\be fake \ee|
\begin{verbatim}\be fake \ee $fake$\end{verbatim}
Real $u=v$.`;
  assert.deepEqual(displays(text),[{kind:"equation",body:String.raw`a+\text{$inner$}=b`}]);
  assert.deepEqual(inline(text,"one").map(x=>x.sourceExactTex),["u=v"]);
});
test("cross-chunk aliases remain atomic and exact, including CRLF, Unicode and inline exclusions",()=>{
  const body=String.raw`\label{boundary} A=\begin{pmatrix}1 & 0\\[2pt]0&1\end{pmatrix}`+"\r\n% 😀 retained comment\r\n"+String.raw`+\text{$inside$}`;
  const text=definitions.replace(/\n/g,"\r\n")+"\r\n"+"Prose context.\r\n".repeat(350)+"\\bea\r\n"+body+"\r\n\\eea\r\n"+"Further context.\r\n".repeat(350)+"$real$\r\n\\be q=2 \\ee\r\n";
  const bundle=buildSourceBundleFromSingleText(text,"source.tex",{promptPolicyVersion:"v2"});
  const chunks=buildSourceBundlePromptChunks(bundle,"regression",8192);
  assert(chunks.length>2);assert.equal(chunks.flatMap(c=>c.parts.map(p=>p.content)).join(""),text);
  assert.deepEqual(chunks.flatMap(c=>displays(c.text)),[{kind:"eqnarray",body:body.replace(/\r\n/g,"\n")},{kind:"equation",body:"q=2"}]);
  assert.deepEqual(chunks.flatMap(c=>inline(c.text,c.id)).map(x=>x.sourceExactTex),["real"]);
  assert(chunks.some(c=>c.parts.some(p=>p.texDisplayCatalog)));
});
test("unsupported invoked display expansions and incomplete displays report coverage, not false completeness",()=>{
  assert.throws(()=>displays(String.raw`\newcommand{\be}[1]{\begin{equation}#1}\be{x}`),/Unsupported local display/);
  assert.throws(()=>displays(definitions+String.raw`\be x`),/not closed/);
  assert.throws(()=>displays(definitions+String.raw`\be x \eea`),/Unmatched/);
  assert.throws(()=>displays(String.raw`\newenvironment{mydisplay}{\begin{equation}}{\end{equation}}\begin{mydisplay}x\end{mydisplay}`),/Unsupported local display environment/);
});
test("providecommand respects existing ordinary definitions and environment-local redefinitions do not leak",()=>{
  assert.deepEqual(displays(String.raw`\def\be{text}\providecommand{\be}{\begin{equation}}\be`),[]);
  assert.deepEqual(displays(definitions+String.raw`\begin{minipage}{2cm}\renewcommand{\be}{text}\be\end{minipage}\be x \ee`),[{kind:"equation",body:"x"}]);
});
test("projected catalog is bound to exact source bytes and bounded offsets",()=>{
  const text=definitions+String.raw`\be x \ee`,catalog=scanTexDisplays(text),wire=encodeTexCatalog(text,catalog);
  assert.deepEqual(decodeTexCatalog(text,wire),catalog);
  assert.throws(()=>decodeTexCatalog(text+" ",wire),/Invalid source-bound/);
  assert.throws(()=>decodeTexCatalog(text,encodeTexCatalog(text,{...catalog,displays:[{...catalog.displays[0]!,end:text.length+1}]})),/Invalid source-bound/);
});

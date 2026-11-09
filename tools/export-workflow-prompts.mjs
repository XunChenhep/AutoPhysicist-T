import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { syncV4ManualProtocolCatalog } from "./export-v4-manual-protocol.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outputPath = path.join(root, "docs", "autophysicist_workflow_prompts.txt");
const checkOnly = process.argv.includes("--check");
syncV4ManualProtocolCatalog(checkOnly);
const sourcePaths = [
  path.join(root, "server", "src", "services", "orchestrator.ts"),
  path.join(root, "server", "src", "adapters", "openaiCompatible.ts"),
];

const completionCallNames = new Set([
  "completeWithTimeout",
  "completeWorkflowStageWithChairFailover",
  // One bounded mechanical repair around completeWorkflowStageWithChairFailover (Code
  // Generation manifest and integration review); its call sites carry stage prompts.
  "completeWithOneMechanicalJsonRepair",
  "completeOpenAICompatible",
]);

const sharedDirectivePattern =
  /(?:RULE|RULES|REQUIREMENTS|SCHEMA|POLICY|FRAMING)$/i;

const blocks = {
  shared: [],
  support: [],
  builders: [],
  inline: [],
  repairs: [],
  operator: [],
  transport: [],
  dispatch: [],
};
const modelCalls = [];
const seen = new Set();
const hashes = [];

function lineOf(sourceFile, position) {
  return sourceFile.getLineAndCharacterOfPosition(position).line + 1;
}

function nodeName(node) {
  if (ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node)) {
    return node.name?.getText() || "anonymous";
  }
  if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) {
    const parent = node.parent;
    if (ts.isVariableDeclaration(parent)) return parent.name.getText();
    if (ts.isPropertyAssignment(parent)) return parent.name.getText();
    return "anonymous callback";
  }
  return "module scope";
}

function enclosingCallable(node) {
  let current = node.parent;
  while (current) {
    if (
      ts.isFunctionDeclaration(current) ||
      ts.isMethodDeclaration(current) ||
      ts.isArrowFunction(current) ||
      ts.isFunctionExpression(current)
    ) {
      return nodeName(current);
    }
    current = current.parent;
  }
  return "module scope";
}

function addBlock(category, sourceFile, filePath, label, node) {
  const start = node.getStart(sourceFile);
  const end = node.getEnd();
  const key = `${filePath}:${start}:${end}`;
  if (seen.has(key)) return;
  seen.add(key);
  blocks[category].push({
    label,
    file: path.relative(root, filePath).replaceAll("\\", "/"),
    startLine: lineOf(sourceFile, start),
    endLine: lineOf(sourceFile, end),
    text: sourceFile.text.slice(start, end).trim(),
  });
}

function calleeName(call) {
  const expression = call.expression;
  if (ts.isIdentifier(expression)) return expression.text;
  if (ts.isPropertyAccessExpression(expression)) return expression.name.text;
  return expression.getText();
}

function isInsideNamedPromptBuilder(node) {
  let current = node.parent;
  while (current) {
    if (ts.isFunctionDeclaration(current)) {
      return /Prompt/i.test(current.name?.getText() || "");
    }
    current = current.parent;
  }
  return false;
}

function findCompletionAncestor(node) {
  let current = node.parent;
  while (current) {
    if (ts.isCallExpression(current) && completionCallNames.has(calleeName(current))) {
      return current;
    }
    if (ts.isFunctionDeclaration(current) || ts.isMethodDeclaration(current)) break;
    current = current.parent;
  }
  return undefined;
}

for (const filePath of sourcePaths) {
  const source = fs.readFileSync(filePath, "utf8");
  const relativeFile = path.relative(root, filePath).replaceAll("\\", "/");
  hashes.push(
    `${relativeFile}  ${crypto.createHash("sha256").update(source).digest("hex")}`,
  );
  const sourceFile = ts.createSourceFile(
    filePath,
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  );

  for (const statement of sourceFile.statements) {
    if (ts.isVariableStatement(statement)) {
      const names = statement.declarationList.declarations.map((declaration) =>
        declaration.name.getText(),
      );
      if (names.some((name) => sharedDirectivePattern.test(name))) {
        addBlock("shared", sourceFile, filePath, names.join(", "), statement);
      }
    }
    if (ts.isFunctionDeclaration(statement) && statement.name) {
      const name = statement.name.text;
      if (
        /Prompt/i.test(name) ||
        name === "formatDataAcquisitionScopeRules" ||
        name === "formatDataAcquisitionScopeRulesForMode" ||
        name === "buildCodeGenerationFormulaAuthorityRules" ||
        // Not a *Prompt builder by name, but it is the single most consequential
        // system-message directive in the workflow; without this it is invisible in the
        // audit catalog.
        name === "buildDegradedArtifactDirective"
      ) {
        addBlock("builders", sourceFile, filePath, name, statement);
      }
    }
  }

  function visit(node) {
    if (ts.isVariableStatement(node)) {
      const names = node.declarationList.declarations.map((declaration) =>
        declaration.name.getText(),
      );

      if (names.some((name) => /(?:^schema$|Schema$)/i.test(name))) {
        addBlock(
          "support",
          sourceFile,
          filePath,
          `${enclosingCallable(node)} :: ${names.join(", ")}`,
          node,
        );
      }

      if (
        !isInsideNamedPromptBuilder(node) &&
        names.some((name) => /(?:^prompt$|Prompt$|Prompts$|SystemPrompt$)/i.test(name))
      ) {
        addBlock(
          filePath.endsWith("openaiCompatible.ts") ? "transport" : "inline",
          sourceFile,
          filePath,
          `${enclosingCallable(node)} :: ${names.join(", ")}`,
          node,
        );
      }
    }

    if (
      ts.isPropertyAssignment(node) &&
      node.name.getText() === "content" &&
      !ts.isIdentifier(node.initializer) &&
      !isInsideNamedPromptBuilder(node)
    ) {
      const completionAncestor = findCompletionAncestor(node);
      if (completionAncestor) {
        const text = node.initializer.getText(sourceFile);
        const isNamedBuilderCall = /^build[A-Za-z0-9_]*Prompt\s*\(/.test(text);
        if (!isNamedBuilderCall) {
          addBlock(
            "repairs",
            sourceFile,
            filePath,
            `${enclosingCallable(node)} :: inline ${calleeName(completionAncestor)} content`,
            node,
          );
        }
      }
    }

    if (ts.isCallExpression(node)) {
      const name = calleeName(node);
      if (name === "highlightWorkflowPrompt") {
        const argument = node.arguments[0];
        if (argument) {
          addBlock(
            "operator",
            sourceFile,
            filePath,
            `${enclosingCallable(node)} :: next-step prompt`,
            argument,
          );
        }
      }
      if (completionCallNames.has(name)) {
        addBlock(
          "dispatch",
          sourceFile,
          filePath,
          `${enclosingCallable(node)} :: ${name}`,
          node,
        );
        modelCalls.push({
          file: relativeFile,
          line: lineOf(sourceFile, node.getStart(sourceFile)),
          owner: enclosingCallable(node),
          callee: name,
        });
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(sourceFile);
}

for (const category of Object.values(blocks)) {
  category.sort((a, b) => a.file.localeCompare(b.file) || a.startLine - b.startLine);
}
modelCalls.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);

const out = [];
const rule = "=".repeat(100);
const subrule = "-".repeat(100);

out.push("AUTOPHYSICIST WORKFLOW PROMPT CATALOG");
out.push(rule);
out.push("");
out.push("PURPOSE");
out.push("This file is generated directly from the active AutoPhysicist source code.");
out.push("It is an audit catalog, not a second manually maintained copy of the prompts.");
out.push("");
out.push("HOW TO READ IT");
out.push("1. Shared directives are inserted into many stage prompts.");
out.push("2. Local static prompt schemas show source-defined JSON shapes referenced by stage prompts.");
out.push("3. Named builders contain reusable prompt templates.");
out.push("4. Inline stage prompts are prompt arrays declared inside workflow methods.");
out.push("5. Inline repair prompts are direct model instructions used after malformed or incomplete responses.");
out.push("6. Operator prompts are the user-facing next-step instructions shown in chat; they are not scientific authoring prompts.");
out.push("7. ${...}, function calls, and identifiers are runtime substitutions. The exact runtime prompt also includes the current source, artifacts, model feedback, and workflow state.");
out.push("8. Source blocks below are reproduced exactly. No scientific wording is rewritten by this exporter.");
out.push("");
out.push("SOURCE SHA-256");
out.push(...hashes);
out.push("");
out.push("CATALOG COUNTS");
out.push(`Shared directives: ${blocks.shared.length}`);
out.push(`Local static prompt schemas: ${blocks.support.length}`);
out.push(`Named prompt builders: ${blocks.builders.length}`);
out.push(`Inline stage prompts: ${blocks.inline.length}`);
out.push(`Inline repair prompts: ${blocks.repairs.length}`);
out.push(`Operator next-step prompts: ${blocks.operator.length}`);
out.push(`Provider transport prompts: ${blocks.transport.length}`);
out.push(`Model dispatch source blocks: ${blocks.dispatch.length}`);
out.push(`Model call sites: ${modelCalls.length}`);
out.push("");

function emitSection(title, entries) {
  out.push(rule);
  out.push(title);
  out.push(rule);
  out.push("");
  entries.forEach((entry, index) => {
    out.push(`[${index + 1}] ${entry.label}`);
    out.push(`Source: ${entry.file}:${entry.startLine}-${entry.endLine}`);
    out.push(subrule);
    out.push(entry.text);
    out.push("");
  });
}

emitSection("A. SHARED API POLICIES, RULES, REQUIREMENTS, AND SCHEMAS", blocks.shared);
emitSection("B. LOCAL STATIC PROMPT SCHEMAS", blocks.support);
emitSection("C. NAMED API PROMPT BUILDERS", blocks.builders);
emitSection("D. INLINE WORKFLOW-STAGE API PROMPTS", blocks.inline);
emitSection("E. INLINE API REPAIR AND REFORMAT PROMPTS", blocks.repairs);
emitSection("F. OPERATOR-FACING NEXT-STEP PROMPTS", blocks.operator);
emitSection("G. PROVIDER TRANSPORT PROMPTS", blocks.transport);
emitSection("H. EXACT MODEL-DISPATCH SOURCE BLOCKS", blocks.dispatch);

out.push(rule);
out.push("I. MODEL CALL-SITE INDEX");
out.push(rule);
out.push("");
for (const [index, call] of modelCalls.entries()) {
  out.push(`${String(index + 1).padStart(3, "0")}. ${call.file}:${call.line} | ${call.owner} | ${call.callee}`);
}
out.push("");
out.push("END OF CATALOG");

const catalog = `${out.join("\n")}\n`;
if (checkOnly) {
  const current = fs.existsSync(outputPath)
    ? fs.readFileSync(outputPath, "utf8")
    : undefined;
  if (current !== catalog) {
    throw new Error(
      "Workflow prompt catalog is stale. Run npm run export:prompts and commit the result.",
    );
  }
  console.log(
    `Verified ${path.relative(root, outputPath)} (${out.length} catalog lines).`,
  );
} else {
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, catalog, "utf8");
  console.log(`Wrote ${path.relative(root, outputPath)} (${out.length} catalog lines).`);
}

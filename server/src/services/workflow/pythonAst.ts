// The Python AST fact analyzer for Code Generation coverage validation.
//
// P0 refactor batch 3: mechanical move out of codeGenerationArtifact.ts. The
// embedded analyzer script, its launcher, the fact cache, and the two
// guaranteed-write predicates have zero engine-state dependence; bodies are
// byte-identical to the originals so behavior (and every test anchored on it)
// is unchanged.
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";

import { asRecord, normalizedSet, stringArray } from "./text.js";

export interface PythonAstFacts {
  ok: boolean;
  issue?: string;
  definitions: string[];
  topLevelFunctions: string[];
  liveStringLiterals: string[];
  placeholderFunctions: string[];
  mainGuardCalls: string[];
  persistedStringLiterals: string[];
  controlDecisionStringLiterals: string[];
  rootExecutions: Array<{
    root: string;
    guaranteedWrites: Array<{
      paths: string[];
      payload: string[];
    }>;
    successPathCount: number;
    complete: boolean;
  }>;
  analysisComplete: boolean;
  projectSinkClaims: Array<{
    moduleImport: string;
    symbol: string;
  }>;
  persistenceSinkSymbols: string[];
  verifiedPersistenceSymbols: string[];
}

function readPythonRootExecutions(value: unknown): PythonAstFacts["rootExecutions"] {
  if (!Array.isArray(value)) return [];
  const executions: PythonAstFacts["rootExecutions"] = [];
  for (const rawExecution of value) {
    const execution = asRecord(rawExecution);
    if (!execution || typeof execution.root !== "string" || !Array.isArray(execution.guaranteedWrites)) continue;
    const guaranteedWrites: PythonAstFacts["rootExecutions"][number]["guaranteedWrites"] = [];
    for (const rawRecord of execution.guaranteedWrites) {
      const record = asRecord(rawRecord);
      if (!record) continue;
      guaranteedWrites.push({ paths: stringArray(record.paths), payload: stringArray(record.payload) });
    }
    executions.push({
      root: execution.root,
      guaranteedWrites,
      successPathCount: typeof execution.successPathCount === "number" ? execution.successPathCount : 0,
      complete: execution.complete === true,
    });
  }
  return executions;
}

const PYTHON_AST_FACT_SCRIPT = String.raw`
import ast
import json
import sys

source = sys.stdin.read()
options = json.loads(sys.argv[1]) if len(sys.argv) > 1 else {}
root_symbols = {
    value for value in options.get("rootSymbols", [])
    if isinstance(value, str) and value
}
use_main_guard_roots = options.get("useMainGuardRoots") is True
try:
    tree = ast.parse(source, mode="exec")
except SyntaxError as exc:
    print(json.dumps({"ok": False, "issue": f"SyntaxError line {exc.lineno}: {exc.msg}"}))
    raise SystemExit(0)

def without_docstring(body):
    if body and isinstance(body[0], ast.Expr) and isinstance(body[0].value, ast.Constant) and isinstance(body[0].value.value, str):
        return body[1:]
    return body

def target_names(node):
    if isinstance(node, ast.Name):
        return {node.id}
    if isinstance(node, (ast.Tuple, ast.List)):
        result = set()
        for item in node.elts:
            result.update(target_names(item))
        return result
    return set()

def string_literals(node):
    return {item.value for item in ast.walk(node) if isinstance(item, ast.Constant) and isinstance(item.value, str)}

class RuntimeFacts:
    def __init__(self):
        self.literals = set()
        self.loaded_names = set()
        self.calls = set()
        self.zero_arg_calls = set()

    def merge(self, other):
        self.literals.update(other.literals)
        self.loaded_names.update(other.loaded_names)
        self.calls.update(other.calls)
        self.zero_arg_calls.update(other.zero_arg_calls)

class RuntimeFactVisitor(ast.NodeVisitor):
    def __init__(self, facts):
        self.facts = facts

    def visit_Constant(self, node):
        if isinstance(node.value, str):
            self.facts.literals.add(node.value)

    def visit_Name(self, node):
        if isinstance(node.ctx, ast.Load):
            self.facts.loaded_names.add(node.id)

    def visit_Call(self, node):
        if isinstance(node.func, ast.Name):
            self.facts.calls.add(node.func.id)
            if not node.args and not node.keywords:
                self.facts.zero_arg_calls.add(node.func.id)
        self.generic_visit(node)

    def visit_FunctionDef(self, node):
        return

    def visit_AsyncFunctionDef(self, node):
        return

    def visit_ClassDef(self, node):
        return

    def visit_Lambda(self, node):
        return

def collect_runtime_facts(node, facts):
    if node is not None:
        RuntimeFactVisitor(facts).visit(node)

STATIC_UNKNOWN = object()

def safe_static_value(node):
    if node is None:
        return STATIC_UNKNOWN
    try:
        return ast.literal_eval(node)
    except (ValueError, TypeError, SyntaxError, MemoryError, RecursionError):
        pass
    if isinstance(node, ast.UnaryOp):
        operand = safe_static_value(node.operand)
        if operand is STATIC_UNKNOWN:
            return STATIC_UNKNOWN
        if isinstance(node.op, ast.Not):
            return not bool(operand)
        if isinstance(node.op, ast.USub) and isinstance(operand, (int, float, complex)):
            return -operand
        if isinstance(node.op, ast.UAdd) and isinstance(operand, (int, float, complex)):
            return +operand
    if isinstance(node, ast.BoolOp):
        values = [safe_static_value(value) for value in node.values]
        if any(value is STATIC_UNKNOWN for value in values):
            return STATIC_UNKNOWN
        if isinstance(node.op, ast.And):
            result = values[0] if values else True
            for value in values[1:]:
                result = value if result else result
            return result
        if isinstance(node.op, ast.Or):
            result = values[0] if values else False
            for value in values[1:]:
                result = result if result else value
            return result
    if isinstance(node, ast.BinOp):
        left = safe_static_value(node.left)
        right = safe_static_value(node.right)
        if left is STATIC_UNKNOWN or right is STATIC_UNKNOWN:
            return STATIC_UNKNOWN
        try:
            if isinstance(node.op, ast.Add):
                return left + right
            if isinstance(node.op, ast.Sub):
                return left - right
            if isinstance(node.op, ast.Mult):
                return left * right
            if isinstance(node.op, ast.Div):
                return left / right
            if isinstance(node.op, ast.FloorDiv):
                return left // right
            if isinstance(node.op, ast.Mod):
                return left % right
        except (ArithmeticError, TypeError, ValueError):
            return STATIC_UNKNOWN
    if isinstance(node, ast.Compare):
        left = safe_static_value(node.left)
        comparators = [safe_static_value(value) for value in node.comparators]
        if left is STATIC_UNKNOWN or any(value is STATIC_UNKNOWN for value in comparators):
            return STATIC_UNKNOWN
        current = left
        try:
            for operator, right in zip(node.ops, comparators):
                if isinstance(operator, ast.Eq):
                    matched = current == right
                elif isinstance(operator, ast.NotEq):
                    matched = current != right
                elif isinstance(operator, ast.Lt):
                    matched = current < right
                elif isinstance(operator, ast.LtE):
                    matched = current <= right
                elif isinstance(operator, ast.Gt):
                    matched = current > right
                elif isinstance(operator, ast.GtE):
                    matched = current >= right
                elif isinstance(operator, ast.Is):
                    matched = current is right
                elif isinstance(operator, ast.IsNot):
                    matched = current is not right
                elif isinstance(operator, ast.In):
                    matched = current in right
                elif isinstance(operator, ast.NotIn):
                    matched = current not in right
                else:
                    return STATIC_UNKNOWN
                if not matched:
                    return False
                current = right
            return True
        except (TypeError, ValueError):
            return STATIC_UNKNOWN
    return STATIC_UNKNOWN

def static_truth(node):
    value = safe_static_value(node)
    if value is STATIC_UNKNOWN:
        return None
    if isinstance(value, (bool, type(None), int, float, complex, str, bytes, tuple, list, set, dict)):
        return bool(value)
    return None

def suite_may_raise(body):
    for statement in without_docstring(body):
        if isinstance(statement, ast.Raise):
            return True
        if isinstance(statement, ast.Return):
            return expression_has_effect(statement.value)
        if isinstance(statement, ast.Expr) and expression_has_effect(statement.value):
            return True
        if isinstance(statement, (ast.Assign, ast.AnnAssign)) and expression_has_effect(statement.value):
            return True
        if isinstance(statement, ast.If):
            truth = static_truth(statement.test)
            if expression_has_effect(statement.test):
                return True
            if truth is False:
                if suite_may_raise(statement.orelse):
                    return True
            elif truth is True:
                if suite_may_raise(statement.body):
                    return True
            elif suite_may_raise(statement.body) or suite_may_raise(statement.orelse):
                return True
        if isinstance(statement, (ast.For, ast.AsyncFor, ast.While, ast.With, ast.AsyncWith, ast.Try, getattr(ast, "TryStar", ast.Try))):
            return True
        if isinstance(statement, (ast.Return, ast.Break, ast.Continue)):
            return False
    return False

def static_pattern_matches(pattern, subject):
    if isinstance(pattern, ast.MatchValue):
        value = safe_static_value(pattern.value)
        return None if value is STATIC_UNKNOWN else subject == value
    if isinstance(pattern, ast.MatchSingleton):
        return subject is pattern.value
    if isinstance(pattern, ast.MatchAs):
        if pattern.pattern is None:
            return True
        return static_pattern_matches(pattern.pattern, subject)
    if isinstance(pattern, ast.MatchOr):
        results = [static_pattern_matches(item, subject) for item in pattern.patterns]
        if any(result is True for result in results):
            return True
        if all(result is False for result in results):
            return False
    return None

def potentially_matching_cases(statement):
    subject = safe_static_value(statement.subject)
    if subject is STATIC_UNKNOWN:
        return list(statement.cases)
    selected = []
    for case in statement.cases:
        matched = static_pattern_matches(case.pattern, subject)
        if matched is False:
            continue
        guard_truth = static_truth(case.guard) if case.guard is not None else True
        if guard_truth is False:
            continue
        selected.append(case)
        if matched is True and guard_truth is True:
            break
    return selected

def analyze_suite(body, facts):
    falls_through = True
    for statement in without_docstring(body):
        if not falls_through:
            break
        falls_through = analyze_statement(statement, facts)
    return falls_through

def analyze_statement(statement, facts):
    if isinstance(statement, ast.If):
        collect_runtime_facts(statement.test, facts)
        truth = static_truth(statement.test)
        if truth is False:
            return analyze_suite(statement.orelse, facts)
        if truth is True:
            return analyze_suite(statement.body, facts)
        body_falls = analyze_suite(statement.body, facts)
        else_falls = analyze_suite(statement.orelse, facts) if statement.orelse else True
        return body_falls or else_falls
    if isinstance(statement, (ast.While, ast.For, ast.AsyncFor)):
        if isinstance(statement, ast.While):
            collect_runtime_facts(statement.test, facts)
            if static_truth(statement.test) is False:
                return analyze_suite(statement.orelse, facts)
        else:
            collect_runtime_facts(statement.iter, facts)
            static_iterable = safe_static_value(statement.iter)
            if static_iterable is not STATIC_UNKNOWN:
                try:
                    if len(static_iterable) == 0:
                        return analyze_suite(statement.orelse, facts)
                except TypeError:
                    pass
        analyze_suite(statement.body, facts)
        analyze_suite(statement.orelse, facts)
        return True
    if isinstance(statement, (ast.With, ast.AsyncWith)):
        for item in statement.items:
            collect_runtime_facts(item.context_expr, facts)
        return analyze_suite(statement.body, facts)
    if isinstance(statement, (ast.Try, getattr(ast, "TryStar", ast.Try))):
        body_falls = analyze_suite(statement.body, facts)
        handler_falls = [
            analyze_suite(handler.body, facts)
            for handler in statement.handlers
        ] if suite_may_raise(statement.body) else []
        else_falls = analyze_suite(statement.orelse, facts) if statement.orelse else body_falls
        final_falls = analyze_suite(statement.finalbody, facts) if statement.finalbody else True
        return final_falls and (else_falls or any(handler_falls))
    if isinstance(statement, ast.Match):
        collect_runtime_facts(statement.subject, facts)
        case_falls = []
        for case in potentially_matching_cases(statement):
            collect_runtime_facts(case.guard, facts)
            case_falls.append(analyze_suite(case.body, facts))
        return not case_falls or any(case_falls)
    if isinstance(statement, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
        return True
    collect_runtime_facts(statement, facts)
    return not isinstance(statement, (ast.Return, ast.Raise, ast.Break, ast.Continue))

class EffectVisitor(ast.NodeVisitor):
    def __init__(self):
        self.has_effect = False

    def visit_Call(self, node):
        self.has_effect = True

    def visit_Await(self, node):
        self.has_effect = True

    def visit_Yield(self, node):
        self.has_effect = True

    def visit_YieldFrom(self, node):
        self.has_effect = True

    def visit_NamedExpr(self, node):
        self.has_effect = True

    def visit_Lambda(self, node):
        return

def expression_has_effect(node):
    if node is None:
        return False
    visitor = EffectVisitor()
    visitor.visit(node)
    return visitor.has_effect

def literal_expression(node):
    try:
        ast.literal_eval(node)
        return True
    except (ValueError, TypeError, SyntaxError, MemoryError, RecursionError):
        return False

def not_implemented_raise(statement):
    if not isinstance(statement, ast.Raise):
        return False
    exception = statement.exc
    return (
        isinstance(exception, ast.Name) and exception.id == "NotImplementedError"
    ) or (
        isinstance(exception, ast.Call) and isinstance(exception.func, ast.Name)
        and exception.func.id == "NotImplementedError"
    )

def meaningful_suite(body):
    meaningful = False
    falls_through = True
    for statement in without_docstring(body):
        if not falls_through:
            break
        statement_meaningful, falls_through = meaningful_statement(statement)
        meaningful = meaningful or statement_meaningful
    return meaningful, falls_through

def meaningful_statement(statement):
    if isinstance(statement, ast.If):
        test_effect = expression_has_effect(statement.test)
        truth = static_truth(statement.test)
        if truth is False:
            branch_meaningful, branch_falls = meaningful_suite(statement.orelse)
            return test_effect or branch_meaningful, branch_falls
        if truth is True:
            branch_meaningful, branch_falls = meaningful_suite(statement.body)
            return test_effect or branch_meaningful, branch_falls
        body_meaningful, body_falls = meaningful_suite(statement.body)
        else_meaningful, else_falls = meaningful_suite(statement.orelse) if statement.orelse else (False, True)
        return test_effect or body_meaningful or else_meaningful, body_falls or else_falls
    if isinstance(statement, ast.While):
        test_effect = expression_has_effect(statement.test)
        if static_truth(statement.test) is False:
            else_meaningful, else_falls = meaningful_suite(statement.orelse)
            return test_effect or else_meaningful, else_falls
        body_meaningful, _ = meaningful_suite(statement.body)
        else_meaningful, _ = meaningful_suite(statement.orelse)
        return test_effect or body_meaningful or else_meaningful, True
    if isinstance(statement, (ast.For, ast.AsyncFor)):
        body_meaningful, _ = meaningful_suite(statement.body)
        else_meaningful, _ = meaningful_suite(statement.orelse)
        return expression_has_effect(statement.iter) or body_meaningful or else_meaningful, True
    if isinstance(statement, (ast.With, ast.AsyncWith)):
        body_meaningful, body_falls = meaningful_suite(statement.body)
        context_effect = any(expression_has_effect(item.context_expr) for item in statement.items)
        return context_effect or body_meaningful, body_falls
    if isinstance(statement, (ast.Try, getattr(ast, "TryStar", ast.Try))):
        body_meaningful, body_falls = meaningful_suite(statement.body)
        handler_results = [meaningful_suite(handler.body) for handler in statement.handlers]
        else_meaningful, else_falls = meaningful_suite(statement.orelse) if statement.orelse else (False, body_falls)
        final_meaningful, final_falls = meaningful_suite(statement.finalbody) if statement.finalbody else (False, True)
        return (
            body_meaningful or any(item[0] for item in handler_results) or else_meaningful or final_meaningful,
            final_falls and (else_falls or any(item[1] for item in handler_results)),
        )
    if isinstance(statement, ast.Match):
        results = [meaningful_suite(case.body) for case in statement.cases]
        return expression_has_effect(statement.subject) or any(item[0] for item in results), not results or any(item[1] for item in results)
    if isinstance(statement, ast.Return):
        # A constant/metadata-only return is not an implementation.  Side-effecting
        # calls or genuinely computed values may still make the enclosing function
        # meaningful, while persistence is proved separately below.
        return (
            expression_has_effect(statement.value)
            or (statement.value is not None and not literal_expression(statement.value)),
            False,
        )
    if isinstance(statement, ast.Raise):
        return not not_implemented_raise(statement), False
    if isinstance(statement, (ast.Pass, ast.Break, ast.Continue, ast.Global, ast.Nonlocal)):
        return False, not isinstance(statement, (ast.Break, ast.Continue))
    if isinstance(statement, ast.Expr):
        return expression_has_effect(statement.value), True
    if isinstance(statement, (ast.Assign, ast.AnnAssign)):
        value = statement.value
        # Binding a local name to a literal proves nothing, but binding an
        # attribute or a container element mutates state the caller still
        # holds after the call returns.  An initializer whose whole job is to
        # establish that state is an implementation, not a stub.
        targets = statement.targets if isinstance(statement, ast.Assign) else [statement.target]
        mutates_reachable_state = any(isinstance(target, (ast.Attribute, ast.Subscript)) for target in targets)
        return (
            mutates_reachable_state
            or expression_has_effect(value)
            or (value is not None and not literal_expression(value)),
            True,
        )
    if isinstance(statement, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef, ast.Import, ast.ImportFrom)):
        return False, True
    return True, True

def expression_strings(node, values):
    if node is None:
        return set()
    if isinstance(node, ast.Constant) and isinstance(node.value, str):
        return {node.value}
    if isinstance(node, ast.Name):
        return set(values.get(node.id, set()))
    if isinstance(node, (ast.Tuple, ast.List, ast.Set)):
        result = set()
        for item in node.elts:
            result.update(expression_strings(item, values))
        return result
    if isinstance(node, ast.Dict):
        result = set()
        for key, value in zip(node.keys, node.values):
            result.update(expression_strings(key, values))
            result.update(expression_strings(value, values))
        return result
    if isinstance(node, ast.BinOp) and isinstance(node.op, ast.Add):
        left = expression_strings(node.left, values)
        right = expression_strings(node.right, values)
        combined = {
            left_value + right_value
            for left_value in left
            for right_value in right
        }
        # Payload taint retains exact constituents through serialization or
        # formatting. Destination-path evaluation uses path_expression_strings
        # below and deliberately keeps only the composed path.
        return left | right | combined
    if isinstance(node, ast.JoinedStr):
        result = set()
        for value in node.values:
            if isinstance(value, ast.Constant) and isinstance(value.value, str):
                result.add(value.value)
            elif isinstance(value, ast.FormattedValue):
                result.update(expression_strings(value.value, values))
        return result
    if isinstance(node, ast.IfExp):
        truth = static_truth(node.test)
        if truth is True:
            return expression_strings(node.body, values)
        if truth is False:
            return expression_strings(node.orelse, values)
        # An unknown conditional expression produces only one branch at
        # runtime.  Only literals present in both alternatives are guaranteed
        # to reach the persisted payload.
        return expression_strings(node.body, values) & expression_strings(node.orelse, values)
    if isinstance(node, ast.Call):
        dotted = call_dotted_name(node.func)
        trusted_payload_calls = set(globals().get("trusted_json_dumps_names", set()))
        if dotted in trusted_payload_calls:
            serialized = node.args[0] if node.args else next(
                (keyword.value for keyword in node.keywords if keyword.arg == "obj"),
                None,
            )
            # json.dumps serializes only obj.  Formatting/default/encoder
            # parameters cannot establish scientific provenance in the JSON
            # payload even if they contain the required literal.
            return expression_strings(serialized, values)
        if dotted in {"str", "repr", "list", "tuple", "set", "sorted"}:
            if root_name(dotted) in globals().get("module_non_import_bindings", set()):
                return set()
            return expression_strings(node.args[0], values) if node.args else set()
        if dotted == "dict":
            if root_name(dotted) in globals().get("module_non_import_bindings", set()):
                return set()
            result = expression_strings(node.args[0], values) if node.args else set()
            for keyword in node.keywords:
                if keyword.arg:
                    result.add(keyword.arg)
                    result.update(expression_strings(keyword.value, values))
            return result
        else:
            # Arbitrary calls may discard, transform, or merely observe their
            # arguments.  Treating their input literals as returned payload
            # would let metadata-only helpers forge persisted provenance.
            return set()
    if isinstance(node, ast.Attribute):
        return expression_strings(node.value, values)
    if isinstance(node, ast.Subscript):
        # A flattened container summary cannot prove which element a
        # subscript returns.  Inline literal containers can be selected exactly;
        # named/dynamic containers fail closed instead of inheriting every
        # unselected element's provenance.
        key = safe_static_value(node.slice)
        if key is STATIC_UNKNOWN:
            return set()
        if isinstance(node.value, (ast.Tuple, ast.List)) and isinstance(key, int):
            try:
                return expression_strings(node.value.elts[key], values)
            except IndexError:
                return set()
        if isinstance(node.value, ast.Dict):
            for candidate_key, candidate_value in zip(node.value.keys, node.value.values):
                if safe_static_value(candidate_key) == key:
                    return expression_strings(candidate_value, values)
        return set()
    if isinstance(node, ast.Compare):
        result = expression_strings(node.left, values)
        for comparator in node.comparators:
            result.update(expression_strings(comparator, values))
        return result
    return set()

def combine_path_parts(left, right, separator=""):
    if not left: return set(right)
    if not right: return set(left)
    combined = set()
    for left_value in left:
        for right_value in right:
            if separator:
                if left_value == ".":
                    combined.add(right_value.lstrip("/"))
                else:
                    combined.add(f"{left_value.rstrip('/')}" + separator + f"{right_value.lstrip('/')}")
            else:
                combined.add(left_value + right_value)
    return combined

def path_expression_strings(node, path_values, payload_values):
    if node is None:
        return set()
    if isinstance(node, ast.Constant) and isinstance(node.value, str):
        return {node.value}
    if isinstance(node, ast.Name):
        return set(path_values.get(node.id, payload_values.get(node.id, set())))
    if isinstance(node, ast.BinOp) and isinstance(node.op, ast.Add):
        return combine_path_parts(
            path_expression_strings(node.left, path_values, payload_values),
            path_expression_strings(node.right, path_values, payload_values),
        )
    if isinstance(node, ast.BinOp) and isinstance(node.op, ast.Div):
        return combine_path_parts(
            path_expression_strings(node.left, path_values, payload_values),
            path_expression_strings(node.right, path_values, payload_values),
            "/",
        )
    if isinstance(node, ast.JoinedStr):
        parts = {""}
        for value in node.values:
            if isinstance(value, ast.Constant) and isinstance(value.value, str):
                choices = {value.value}
            elif isinstance(value, ast.FormattedValue):
                choices = path_expression_strings(value.value, path_values, payload_values)
            else:
                choices = set()
            parts = combine_path_parts(parts, choices)
        return parts
    if isinstance(node, ast.IfExp):
        truth = static_truth(node.test)
        if truth is True: return path_expression_strings(node.body, path_values, payload_values)
        if truth is False: return path_expression_strings(node.orelse, path_values, payload_values)
        # One runtime branch cannot prove that both candidate destinations are
        # written.  Retain only a byte-identical path common to both branches.
        return (
            path_expression_strings(node.body, path_values, payload_values)
            & path_expression_strings(node.orelse, path_values, payload_values)
        )
    if isinstance(node, ast.Call):
        dotted = call_dotted_name(node.func)
        trusted_constructors = set(globals().get("trusted_path_constructor_names", set()))
        trusted_joins = set(globals().get("trusted_os_path_join_names", set()))
        if dotted in trusted_constructors or dotted in trusted_joins:
            parts = set()
            for argument in node.args:
                choices = path_expression_strings(argument, path_values, payload_values)
                parts = combine_path_parts(parts, choices, "/") if parts else choices
            return parts
        if isinstance(node.func, ast.Attribute) and node.func.attr in {"resolve", "absolute"}:
            return path_expression_strings(node.func.value, path_values, payload_values)
        if isinstance(node.func, ast.Attribute) and node.func.attr == "cwd":
            constructor = call_dotted_name(node.func.value)
            if constructor in trusted_constructors:
                return {"."}
        if dotted == "str" and "str" not in globals().get("module_non_import_bindings", set()) and node.args:
            return path_expression_strings(node.args[0], path_values, payload_values)
        # A generic helper call does not prove that its path argument is
        # returned unchanged.  Local/project persistence helpers are followed
        # separately through execute_function/declared_project_sinks.
        return set()
    if isinstance(node, ast.Attribute):
        return path_expression_strings(node.value, path_values, payload_values)
    if isinstance(node, ast.Subscript):
        key = safe_static_value(node.slice)
        if key is STATIC_UNKNOWN:
            return set()
        if isinstance(node.value, (ast.Tuple, ast.List)) and isinstance(key, int):
            try:
                return path_expression_strings(node.value.elts[key], path_values, payload_values)
            except IndexError:
                return set()
        if isinstance(node.value, ast.Dict):
            for candidate_key, candidate_value in zip(node.value.keys, node.value.values):
                if safe_static_value(candidate_key) == key:
                    return path_expression_strings(candidate_value, path_values, payload_values)
        return set()
    return set()

def target_identifiers(node):
    if isinstance(node, ast.Name):
        return {node.id}
    if isinstance(node, (ast.Tuple, ast.List)):
        result = set()
        for item in node.elts:
            result.update(target_identifiers(item))
        return result
    return set()

CONTAINER_MUTATION_METHODS = {"append", "extend", "insert", "add", "update", "setdefault"}

def container_base_identifier(node):
    # A subscript or attribute assignment target mutates a container object that
    # stays reachable through its base name.  Literals stored that way are
    # carried by the container itself, exactly like the entries of an inline
    # container literal, so the base name accumulates them.  Reading one element
    # back out remains fail-closed in expression_strings, so an accumulated
    # container summary can never forge the provenance of a selected element.
    while isinstance(node, (ast.Subscript, ast.Attribute)):
        node = node.value
    return node.id if isinstance(node, ast.Name) else ""

def call_dotted_name(node):
    if isinstance(node, ast.Name):
        return node.id
    if isinstance(node, ast.Attribute):
        prefix = call_dotted_name(node.value)
        return f"{prefix}.{node.attr}" if prefix else node.attr
    return ""

def imported_project_sinks():
    imports = {}
    for name, binding in module_final_bindings.items():
        if binding and binding[0] == "project_sink":
            imports[name] = (binding[1], binding[2])
    return imports

def safe_static_with_values(node, static_values):
    if isinstance(node, ast.Name):
        return static_values.get(node.id, STATIC_UNKNOWN)
    if isinstance(node, ast.UnaryOp):
        operand = safe_static_with_values(node.operand, static_values)
        if operand is STATIC_UNKNOWN:
            return STATIC_UNKNOWN
        if isinstance(node.op, ast.Not):
            return not bool(operand)
        if isinstance(node.op, ast.USub) and isinstance(operand, (int, float, complex)):
            return -operand
        if isinstance(node.op, ast.UAdd) and isinstance(operand, (int, float, complex)):
            return +operand
    if isinstance(node, ast.BoolOp):
        values = [safe_static_with_values(value, static_values) for value in node.values]
        if any(value is STATIC_UNKNOWN for value in values):
            return STATIC_UNKNOWN
        if isinstance(node.op, ast.And):
            result = values[0] if values else True
            for value in values[1:]:
                result = value if result else result
            return result
        if isinstance(node.op, ast.Or):
            result = values[0] if values else False
            for value in values[1:]:
                result = result if result else value
            return result
    if isinstance(node, ast.BinOp):
        left = safe_static_with_values(node.left, static_values)
        right = safe_static_with_values(node.right, static_values)
        if left is STATIC_UNKNOWN or right is STATIC_UNKNOWN:
            return STATIC_UNKNOWN
        try:
            if isinstance(node.op, ast.Add): return left + right
            if isinstance(node.op, ast.Sub): return left - right
            if isinstance(node.op, ast.Mult): return left * right
            if isinstance(node.op, ast.Div): return left / right
            if isinstance(node.op, ast.FloorDiv): return left // right
            if isinstance(node.op, ast.Mod): return left % right
        except (ArithmeticError, TypeError, ValueError):
            return STATIC_UNKNOWN
    if isinstance(node, ast.Compare):
        left = safe_static_with_values(node.left, static_values)
        rights = [safe_static_with_values(value, static_values) for value in node.comparators]
        if left is STATIC_UNKNOWN or any(value is STATIC_UNKNOWN for value in rights):
            return STATIC_UNKNOWN
        current = left
        try:
            for operator, right in zip(node.ops, rights):
                if isinstance(operator, ast.Eq): matched = current == right
                elif isinstance(operator, ast.NotEq): matched = current != right
                elif isinstance(operator, ast.Lt): matched = current < right
                elif isinstance(operator, ast.LtE): matched = current <= right
                elif isinstance(operator, ast.Gt): matched = current > right
                elif isinstance(operator, ast.GtE): matched = current >= right
                elif isinstance(operator, ast.Is): matched = current is right
                elif isinstance(operator, ast.IsNot): matched = current is not right
                elif isinstance(operator, ast.In): matched = current in right
                elif isinstance(operator, ast.NotIn): matched = current not in right
                else: return STATIC_UNKNOWN
                if not matched: return False
                current = right
            return True
        except (TypeError, ValueError):
            return STATIC_UNKNOWN
    literal = safe_static_value(node)
    return literal

def static_truth_with_values(node, static_values):
    value = safe_static_with_values(node, static_values)
    if value is STATIC_UNKNOWN:
        return None
    if isinstance(value, (bool, type(None), int, float, complex, str, bytes, tuple, list, set, dict)):
        return bool(value)
    return None

class FlowState:
    def __init__(self):
        self.values = {}
        self.path_values = {}
        self.static_values = {}
        self.path_objects = set()
        self.handles = {}
        self.csv_writers = {}
        self.figure_objects = set()
        self.path_payload = {}
        self.records = []
        self.project_claims = set()
        self.blocked_names = set()
        self.complete = True
        # A path that has executed break or continue stops progressing through
        # the enclosing suite and rejoins the analysis as a loop-exit candidate.
        self.loop_exit = False

    def clone(self):
        other = FlowState()
        other.values = {key: set(value) for key, value in self.values.items()}
        other.path_values = {key: set(value) for key, value in self.path_values.items()}
        other.static_values = dict(self.static_values)
        other.path_objects = set(self.path_objects)
        other.handles = {key: set(value) for key, value in self.handles.items()}
        other.csv_writers = {key: set(value) for key, value in self.csv_writers.items()}
        other.figure_objects = set(self.figure_objects)
        other.path_payload = {key: set(value) for key, value in self.path_payload.items()}
        other.records = [
            {"paths": set(record["paths"]), "payload": set(record["payload"])}
            for record in self.records
        ]
        other.project_claims = set(self.project_claims)
        other.blocked_names = set(self.blocked_names)
        other.complete = self.complete
        other.loop_exit = self.loop_exit
        return other

    def persist(self, paths, payload, append=False):
        path_values = {value for value in paths if isinstance(value, str) and value}
        payload_values = {value for value in payload if isinstance(value, str) and value}
        if not path_values:
            return
        self.records.append({"paths": path_values, "payload": payload_values})
        for path in path_values:
            if append:
                self.path_payload.setdefault(path, set()).update(payload_values)
            else:
                self.path_payload[path] = set(payload_values)

def root_name(dotted):
    return dotted.split(".", 1)[0] if dotted else ""

def trusted_dotted(dotted, allowed, state):
    return dotted in allowed and root_name(dotted) not in state.blocked_names

def trusted_path_expression(node, state):
    if isinstance(node, ast.Name):
        return node.id in state.path_objects
    if not isinstance(node, ast.Call):
        return False
    dotted = call_dotted_name(node.func)
    return trusted_dotted(dotted, trusted_path_constructor_names, state)

def open_sink_info(node, state):
    if not isinstance(node, ast.Call):
        return set(), False
    dotted = call_dotted_name(node.func)
    if isinstance(node.func, ast.Name) and node.func.id == "open" and trusted_builtin_open and "open" not in state.blocked_names:
        paths = path_expression_strings(node.args[0], state.path_values, state.values) if node.args else set()
        mode_node = node.args[1] if len(node.args) > 1 else next(
            (keyword.value for keyword in node.keywords if keyword.arg == "mode"), None,
        )
    elif isinstance(node.func, ast.Attribute) and node.func.attr == "open" and trusted_path_expression(node.func.value, state):
        paths = path_expression_strings(node.func.value, state.path_values, state.values)
        mode_node = node.args[0] if node.args else next(
            (keyword.value for keyword in node.keywords if keyword.arg == "mode"), None,
        )
    else:
        return set(), False
    modes = expression_strings(mode_node, state.values)
    writable = any(any(flag in mode for flag in ("w", "a", "x", "+")) for mode in modes)
    return paths, writable

def function_local_bindings(node):
    bindings = {
        argument.arg
        for argument in [*node.args.posonlyargs, *node.args.args, *node.args.kwonlyargs]
    }
    if node.args.vararg: bindings.add(node.args.vararg.arg)
    if node.args.kwarg: bindings.add(node.args.kwarg.arg)
    class BindingVisitor(ast.NodeVisitor):
        def visit_Name(self, child):
            if isinstance(child.ctx, ast.Store): bindings.add(child.id)
        def visit_Import(self, child):
            for alias in child.names: bindings.add(alias.asname or alias.name.split(".")[0])
        def visit_ImportFrom(self, child):
            for alias in child.names: bindings.add(alias.asname or alias.name)
        def visit_FunctionDef(self, child):
            if child is not node: bindings.add(child.name)
        def visit_AsyncFunctionDef(self, child):
            if child is not node: bindings.add(child.name)
        def visit_ClassDef(self, child):
            bindings.add(child.name)
        def visit_Lambda(self, child):
            return
    visitor = BindingVisitor()
    for statement in node.body: visitor.visit(statement)
    return bindings

def copy_persistence(caller, callee):
    merged = caller.clone()
    merged.path_payload = {key: set(value) for key, value in callee.path_payload.items()}
    merged.records = [
        {"paths": set(record["paths"]), "payload": set(record["payload"])}
        for record in callee.records
    ]
    merged.project_claims = set(callee.project_claims)
    merged.complete = caller.complete and callee.complete
    return merged

def execute_function(name, call, caller, depth):
    if depth > 24 or name not in function_nodes:
        failed = caller.clone()
        if depth > 24: failed.complete = False
        return [failed]
    node = function_nodes[name]
    entered = caller.clone()
    entered.values = {key: set(value) for key, value in module_values.items()}
    entered.path_values = {key: set(value) for key, value in module_path_values.items()}
    entered.static_values = dict(module_static_values)
    entered.path_objects = set()
    entered.handles = {}
    entered.csv_writers = {}
    entered.figure_objects = set()
    entered.blocked_names = function_local_bindings(node)
    parameters = [*node.args.posonlyargs, *node.args.args, *node.args.kwonlyargs]
    positional = list(call.args) if call is not None else []
    keywords = {keyword.arg: keyword.value for keyword in call.keywords if keyword.arg} if call is not None else {}
    positional_parameters = [*node.args.posonlyargs, *node.args.args]
    default_by_name = {}
    if node.args.defaults:
        for parameter, default in zip(positional_parameters[-len(node.args.defaults):], node.args.defaults):
            default_by_name[parameter.arg] = default
    for parameter, default in zip(node.args.kwonlyargs, node.args.kw_defaults):
        if default is not None: default_by_name[parameter.arg] = default
    for index, parameter in enumerate(parameters):
        argument = positional[index] if index < len(positional) else keywords.get(parameter.arg, default_by_name.get(parameter.arg))
        if argument is not None:
            entered.values[parameter.arg] = expression_strings(argument, caller.values)
            entered.path_values[parameter.arg] = path_expression_strings(argument, caller.path_values, caller.values)
            entered.static_values[parameter.arg] = safe_static_with_values(argument, caller.static_values)
            if trusted_path_expression(argument, caller): entered.path_objects.add(parameter.arg)
            if (
                isinstance(argument, ast.Name) and argument.id in caller.figure_objects
            ) or (
                isinstance(argument, ast.Call)
                and trusted_dotted(call_dotted_name(argument.func), trusted_figure_constructor_names, caller)
            ):
                entered.figure_objects.add(parameter.arg)
        else:
            entered.values[parameter.arg] = set()
            entered.path_values[parameter.arg] = set()
            entered.static_values[parameter.arg] = STATIC_UNKNOWN
    falls, returns = execute_suite(node.body, [entered], name, depth + 1)
    completed = [*falls, *returns]
    return [copy_persistence(caller, state) for state in completed]

def execute_call(node, states, current_function, depth):
    result = []
    for state in states:
        if not isinstance(node, ast.Call):
            result.append(state)
            continue
        dotted = call_dotted_name(node.func)
        if isinstance(node.func, ast.Name) and node.func.id in declared_project_sinks and node.func.id not in state.blocked_names:
            module_import, symbol = declared_project_sinks[node.func.id]
            paths = path_expression_strings(node.args[0], state.path_values, state.values) if node.args else set()
            # Verified project sinks have the exact (path, payload, ...)
            # contract; later arguments are options and cannot forge content.
            payload = expression_strings(node.args[1], state.values) if len(node.args) >= 2 else set()
            next_state = state.clone()
            next_state.persist(paths, payload)
            next_state.project_claims.add((module_import, symbol))
            result.append(next_state)
            continue
        if (
            isinstance(node.func, ast.Name)
            and node.func.id in function_nodes
            and module_binding_is_local_function(node.func.id)
            and node.func.id not in state.blocked_names
        ):
            result.extend(execute_function(node.func.id, node, state, depth + 1))
            continue
        next_state = state.clone()
        handled = False
        if isinstance(node.func, ast.Attribute):
            method = node.func.attr
            receiver = node.func.value
            if method in CONTAINER_MUTATION_METHODS and isinstance(receiver, ast.Name):
                # An in-place container mutation stores its arguments in the
                # object bound to the receiver, for the same reason an inline
                # container literal carries the literals it encloses.
                mutated = set()
                for argument in node.args: mutated.update(expression_strings(argument, next_state.values))
                for keyword in node.keywords: mutated.update(expression_strings(keyword.value, next_state.values))
                if mutated:
                    next_state.values[receiver.id] = set(next_state.values.get(receiver.id, set())) | mutated
                    next_state.path_values.setdefault(receiver.id, set())
            if method in {"write_text", "write_bytes"} and trusted_path_expression(receiver, next_state):
                next_state.persist(
                    path_expression_strings(receiver, next_state.path_values, next_state.values),
                    expression_strings(node.args[0], next_state.values) if node.args else set(),
                )
                handled = True
            elif method == "write" and isinstance(receiver, ast.Name) and receiver.id in next_state.handles:
                next_state.persist(
                    next_state.handles[receiver.id],
                    expression_strings(node.args[0], next_state.values) if node.args else set(),
                    append=True,
                )
                handled = True
            elif method in {"writerow", "writerows"} and isinstance(receiver, ast.Name) and receiver.id in next_state.csv_writers:
                next_state.persist(
                    next_state.csv_writers[receiver.id],
                    expression_strings(node.args[0], next_state.values) if node.args else set(),
                    append=True,
                )
                handled = True
            elif method == "savefig" and (
                trusted_dotted(dotted, trusted_pyplot_savefig_names, next_state)
                or (isinstance(receiver, ast.Name) and receiver.id in next_state.figure_objects)
            ):
                paths = path_expression_strings(node.args[0], next_state.path_values, next_state.values) if node.args else set()
                payload = set()
                for argument in node.args[1:]: payload.update(expression_strings(argument, next_state.values))
                for keyword in node.keywords: payload.update(expression_strings(keyword.value, next_state.values))
                next_state.persist(paths, payload)
                handled = True
            elif method in {"save", "savez", "savez_compressed", "savetxt"} and trusted_dotted(dotted, trusted_numpy_sink_names, next_state):
                paths = path_expression_strings(node.args[0], next_state.path_values, next_state.values) if node.args else set()
                payload = set()
                for argument in node.args[1:]: payload.update(expression_strings(argument, next_state.values))
                for keyword in node.keywords: payload.update(expression_strings(keyword.value, next_state.values))
                next_state.persist(paths, payload)
                handled = True
            elif method == "replace" and trusted_path_expression(receiver, next_state):
                sources = path_expression_strings(receiver, next_state.path_values, next_state.values)
                targets = path_expression_strings(node.args[0], next_state.path_values, next_state.values) if node.args else set()
                payload = set()
                for source in sources: payload.update(next_state.path_payload.get(source, set()))
                if any(source in next_state.path_payload for source in sources): next_state.persist(targets, payload)
                handled = True
        if not handled and trusted_dotted(dotted, trusted_json_dump_names, next_state) and len(node.args) >= 2:
            handle = node.args[1]
            if isinstance(handle, ast.Name) and handle.id in next_state.handles:
                next_state.persist(
                    next_state.handles[handle.id],
                    expression_strings(node.args[0], next_state.values),
                    append=True,
                )
                handled = True
        if not handled and trusted_dotted(dotted, trusted_os_replace_names, next_state) and len(node.args) >= 2:
            sources = path_expression_strings(node.args[0], next_state.path_values, next_state.values)
            targets = path_expression_strings(node.args[1], next_state.path_values, next_state.values)
            payload = set()
            for source in sources: payload.update(next_state.path_payload.get(source, set()))
            if any(source in next_state.path_payload for source in sources): next_state.persist(targets, payload)
            handled = True
        result.append(next_state)
    return cap_states(result)

def cap_states(states):
    if len(states) <= 64:
        return states
    merged = states[0].clone()
    for key in list(merged.values):
        merged.values[key] = set().union(*(state.values.get(key, set()) for state in states))
    for key in set().union(*(set(state.path_values) for state in states)):
        merged.path_values[key] = set().union(*(state.path_values.get(key, set()) for state in states))
    for key in set().union(*(set(state.static_values) for state in states)):
        candidates = [state.static_values.get(key, STATIC_UNKNOWN) for state in states]
        first = candidates[0]
        merged.static_values[key] = first if all(value == first for value in candidates) else STATIC_UNKNOWN
    merged.path_objects = set.intersection(*(set(state.path_objects) for state in states))
    merged.figure_objects = set.intersection(*(set(state.figure_objects) for state in states))
    merged.handles = {}
    for key in set.intersection(*(set(state.handles) for state in states)):
        targets = set.intersection(*(set(state.handles[key]) for state in states))
        if targets: merged.handles[key] = targets
    merged.csv_writers = {}
    for key in set.intersection(*(set(state.csv_writers) for state in states)):
        targets = set.intersection(*(set(state.csv_writers[key]) for state in states))
        if targets: merged.csv_writers[key] = targets
    common_paths = set.intersection(*(set(state.path_payload) for state in states))
    merged.path_payload = {
        path: set.intersection(*(set(state.path_payload[path]) for state in states))
        for path in common_paths
    }
    merged.records = [
        {"paths": {path}, "payload": set(payload)}
        for path, payload in merged.path_payload.items()
    ]
    merged.project_claims = set().union(*(state.project_claims for state in states))
    merged.complete = all(state.complete for state in states)
    # Collapsing a jumped path together with a continuing one keeps the jumped
    # reading, so the merged path stops instead of inheriting writes it may skip.
    merged.loop_exit = any(state.loop_exit for state in states)
    return [merged]

def execute_suite(body, states, current_function, depth):
    active = [state for state in states if not state.loop_exit]
    exited = [state for state in states if state.loop_exit]
    terminals = []
    for statement in without_docstring(body):
        if not active: break
        next_active = []
        for state in active:
            falls, returns = execute_statement(statement, state, current_function, depth)
            for fall in falls:
                if fall.loop_exit: exited.append(fall)
                else: next_active.append(fall)
            terminals.extend(returns)
        active = cap_states(next_active)
        terminals = cap_states(terminals)
        exited = cap_states(exited)
    return cap_states([*active, *exited]), terminals

def execute_statement(statement, state, current_function, depth):
    if isinstance(statement, ast.If):
        truth = static_truth_with_values(statement.test, state.static_values)
        if truth is True:
            return execute_suite(statement.body, [state.clone()], current_function, depth)
        if truth is False:
            return execute_suite(statement.orelse, [state.clone()], current_function, depth)
        body_falls, body_returns = execute_suite(statement.body, [state.clone()], current_function, depth)
        else_falls, else_returns = execute_suite(statement.orelse, [state.clone()], current_function, depth) if statement.orelse else ([state.clone()], [])
        return cap_states([*body_falls, *else_falls]), cap_states([*body_returns, *else_returns])
    if isinstance(statement, ast.While):
        truth = static_truth_with_values(statement.test, state.static_values)
        if truth is False:
            return execute_suite(statement.orelse, [state.clone()], current_function, depth)
        body_falls, body_returns = execute_suite(statement.body, [state.clone()], current_function, depth)
        for fall in body_falls: fall.loop_exit = False
        candidate_falls = body_falls if truth is True else [state.clone(), *body_falls]
        else_falls, else_returns = execute_suite(statement.orelse, candidate_falls, current_function, depth) if statement.orelse else (candidate_falls, [])
        return cap_states(else_falls), cap_states([*body_returns, *else_returns])
    if isinstance(statement, (ast.For, ast.AsyncFor)):
        iterable = safe_static_with_values(statement.iter, state.static_values)
        is_empty = False
        known_nonempty = False
        if iterable is not STATIC_UNKNOWN:
            try:
                is_empty = len(iterable) == 0
                known_nonempty = len(iterable) > 0
            except TypeError:
                pass
        if is_empty:
            return execute_suite(statement.orelse, [state.clone()], current_function, depth)
        body_state = state.clone()
        if known_nonempty:
            try:
                first = next(iter(iterable))
                for identifier in target_identifiers(statement.target):
                    body_state.static_values[identifier] = first
                    body_state.values[identifier] = {first} if isinstance(first, str) else set()
            except (StopIteration, TypeError):
                pass
        body_falls, body_returns = execute_suite(statement.body, [body_state], current_function, depth)
        for fall in body_falls: fall.loop_exit = False
        candidates = body_falls if known_nonempty else [state.clone(), *body_falls]
        else_falls, else_returns = execute_suite(statement.orelse, candidates, current_function, depth) if statement.orelse else (candidates, [])
        return cap_states(else_falls), cap_states([*body_returns, *else_returns])
    if isinstance(statement, (ast.With, ast.AsyncWith)):
        nested = state.clone()
        for item in statement.items:
            paths, writable = open_sink_info(item.context_expr, nested)
            if writable:
                for identifier in target_identifiers(item.optional_vars): nested.handles[identifier] = paths
        return execute_suite(statement.body, [nested], current_function, depth)
    if isinstance(statement, (ast.Try, getattr(ast, "TryStar", ast.Try))):
        body_falls, body_returns = execute_suite(statement.body, [state.clone()], current_function, depth)
        normal_falls, normal_returns = execute_suite(statement.orelse, body_falls, current_function, depth) if statement.orelse else (body_falls, [])
        handler_falls = []
        handler_returns = []
        if suite_may_raise(statement.body):
            for handler in statement.handlers:
                falls, returns = execute_suite(handler.body, [state.clone()], current_function, depth)
                handler_falls.extend(falls)
                handler_returns.extend(returns)
        all_falls = [*normal_falls, *handler_falls]
        all_returns = [*body_returns, *normal_returns, *handler_returns]
        if statement.finalbody:
            final_falls, final_returns = execute_suite(statement.finalbody, all_falls, current_function, depth)
            return_falls, return_returns = execute_suite(statement.finalbody, all_returns, current_function, depth)
            return cap_states(final_falls), cap_states([*final_returns, *return_falls, *return_returns])
        return cap_states(all_falls), cap_states(all_returns)
    if isinstance(statement, ast.Match):
        subject = safe_static_with_values(statement.subject, state.static_values)
        candidates = potentially_matching_cases(statement) if subject is not STATIC_UNKNOWN else list(statement.cases)
        falls = []
        returns = []
        definite_default = False
        for case in candidates:
            case_falls, case_returns = execute_suite(case.body, [state.clone()], current_function, depth)
            falls.extend(case_falls)
            returns.extend(case_returns)
            if isinstance(case.pattern, ast.MatchAs) and case.pattern.pattern is None and case.guard is None:
                definite_default = True
        if subject is STATIC_UNKNOWN and not definite_default:
            falls.append(state.clone())
        if subject is not STATIC_UNKNOWN and not candidates:
            falls.append(state.clone())
        return cap_states(falls), cap_states(returns)
    if isinstance(statement, (ast.Assign, ast.AnnAssign)):
        value = statement.value
        states = execute_call(value, [state], current_function, depth) if isinstance(value, ast.Call) else [state.clone()]
        targets = statement.targets if isinstance(statement, ast.Assign) else [statement.target]
        results = []
        for next_state in states:
            assigned = expression_strings(value, next_state.values)
            assigned_paths = path_expression_strings(value, next_state.path_values, next_state.values)
            static_assigned = safe_static_with_values(value, next_state.static_values)
            for target in targets:
                for identifier in target_identifiers(target):
                    next_state.values[identifier] = set(assigned)
                    next_state.path_values[identifier] = set(assigned_paths)
                    next_state.static_values[identifier] = static_assigned
                    if trusted_path_expression(value, next_state): next_state.path_objects.add(identifier)
                    else: next_state.path_objects.discard(identifier)
                if isinstance(target, (ast.Subscript, ast.Attribute)):
                    base = container_base_identifier(target)
                    if base:
                        next_state.values[base] = set(next_state.values.get(base, set())) | set(assigned)
                        # Destination resolution is never widened here: the base
                        # keeps its own recorded path set, and an unbound base is
                        # pinned to the empty set so accumulated payload literals
                        # can never be read back as a write destination.
                        next_state.path_values.setdefault(base, set())
            paths, writable = open_sink_info(value, next_state)
            if writable:
                for target in targets:
                    for identifier in target_identifiers(target): next_state.handles[identifier] = paths
            dotted = call_dotted_name(value.func) if isinstance(value, ast.Call) else ""
            if (
                isinstance(value, ast.Call)
                and trusted_dotted(dotted, trusted_tempfile_mkstemp_names, next_state)
                and targets
                and isinstance(targets[0], (ast.Tuple, ast.List))
                and len(targets[0].elts) >= 2
            ):
                descriptor_names = target_identifiers(targets[0].elts[0])
                temporary_names = target_identifiers(targets[0].elts[1])
                temporary_token = f"__AUTOPHYSICIST_TEMP_{getattr(statement, 'lineno', 0)}__"
                for identifier in descriptor_names:
                    next_state.values[identifier] = set()
                    next_state.path_values[identifier] = set()
                for identifier in temporary_names:
                    next_state.values[identifier] = {temporary_token}
                    next_state.path_values[identifier] = {temporary_token}
                    next_state.static_values[identifier] = STATIC_UNKNOWN
            if isinstance(value, ast.Call) and trusted_dotted(dotted, trusted_csv_writer_names, next_state):
                handle_arg = value.args[0] if value.args else None
                if isinstance(handle_arg, ast.Name) and handle_arg.id in next_state.handles:
                    for target in targets:
                        for identifier in target_identifiers(target): next_state.csv_writers[identifier] = next_state.handles[handle_arg.id]
            if isinstance(value, ast.Call) and trusted_dotted(dotted, trusted_figure_constructor_names, next_state):
                for target in targets:
                    for identifier in target_identifiers(target): next_state.figure_objects.add(identifier)
            if isinstance(value, ast.Call) and trusted_dotted(dotted, trusted_subplots_names, next_state):
                for target in targets:
                    if isinstance(target, (ast.Tuple, ast.List)) and target.elts:
                        for identifier in target_identifiers(target.elts[0]): next_state.figure_objects.add(identifier)
            results.append(next_state)
        return cap_states(results), []
    if isinstance(statement, ast.Expr) and isinstance(statement.value, ast.Call):
        return execute_call(statement.value, [state], current_function, depth), []
    if isinstance(statement, ast.Return):
        completed = execute_call(statement.value, [state], current_function, depth) if isinstance(statement.value, ast.Call) else [state.clone()]
        return [], completed
    if isinstance(statement, ast.Raise):
        if (
            isinstance(statement.exc, ast.Call)
            and isinstance(statement.exc.func, ast.Name)
            and statement.exc.func.id == "SystemExit"
            and trusted_builtin_system_exit
            and "SystemExit" not in state.blocked_names
            and statement.exc.args
            and isinstance(statement.exc.args[0], ast.Call)
        ):
            return [], execute_call(statement.exc.args[0], [state], current_function, depth)
        return [], []
    if isinstance(statement, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef, ast.Import, ast.ImportFrom, ast.Pass, ast.Global, ast.Nonlocal)):
        return [state.clone()], []
    if isinstance(statement, (ast.Break, ast.Continue)):
        # A jump ends this path's progress through the enclosing loop body.  The
        # path survives as a loop-exit candidate, so any write the jump skips is
        # absent from that candidate and cannot enter the guaranteed
        # intersection.  Declaring the whole execution incomplete instead would
        # discard every unrelated proof in the module, including proofs carried
        # by functions that contain no jump at all.
        jumped = state.clone()
        jumped.loop_exit = True
        return [jumped], []
    return [state.clone()], []

definitions = set()
top_level_functions = set()
module_bindings = {}
for statement in tree.body:
    if isinstance(statement, (ast.FunctionDef, ast.AsyncFunctionDef)):
        definitions.add(statement.name)
        top_level_functions.add(statement.name)
    elif isinstance(statement, ast.ClassDef):
        definitions.add(statement.name)
    elif isinstance(statement, ast.Assign):
        names = set()
        for target in statement.targets:
            names.update(target_names(target))
        definitions.update(names)
        literals = string_literals(statement.value)
        for name in names:
            module_bindings.setdefault(name, set()).update(literals)
    elif isinstance(statement, ast.AnnAssign):
        names = target_names(statement.target)
        definitions.update(names)
        literals = string_literals(statement.value) if statement.value is not None else set()
        for name in names:
            module_bindings.setdefault(name, set()).update(literals)
    elif isinstance(statement, (ast.Import, ast.ImportFrom)):
        for alias in statement.names:
            definitions.add(alias.asname or alias.name.split(".")[0])

def is_main_guard(test):
    if not isinstance(test, ast.Compare) or len(test.ops) != 1 or not isinstance(test.ops[0], ast.Eq) or len(test.comparators) != 1:
        return False
    left, right = test.left, test.comparators[0]
    return (
        isinstance(left, ast.Name) and left.id == "__name__" and isinstance(right, ast.Constant) and right.value == "__main__"
    ) or (
        isinstance(right, ast.Name) and right.id == "__name__" and isinstance(left, ast.Constant) and left.value == "__main__"
    )

function_nodes = {}
class_function_names = {}
for statement in tree.body:
    if isinstance(statement, (ast.FunctionDef, ast.AsyncFunctionDef)):
        function_nodes[statement.name] = statement
    elif isinstance(statement, ast.ClassDef):
        method_names = []
        for child in statement.body:
            if isinstance(child, (ast.FunctionDef, ast.AsyncFunctionDef)):
                key = f"{statement.name}.{child.name}"
                function_nodes[key] = child
                method_names.append(key)
        class_function_names[statement.name] = method_names

PROJECT_SINK_SYMBOLS = {"atomic_write_json", "atomic_write_csv"}

class ConditionalModuleBindingVisitor(ast.NodeVisitor):
    """Collect names whose module binding depends on runtime control flow."""
    def __init__(self):
        self.names = set()

    def visit_Name(self, node):
        if isinstance(node.ctx, (ast.Store, ast.Del)):
            self.names.add(node.id)

    def visit_Import(self, node):
        for alias in node.names:
            self.names.add(alias.asname or alias.name.split(".")[0])

    def visit_ImportFrom(self, node):
        for alias in node.names:
            self.names.add(alias.asname or alias.name)

    def visit_FunctionDef(self, node):
        self.names.add(node.name)

    def visit_AsyncFunctionDef(self, node):
        self.names.add(node.name)

    def visit_ClassDef(self, node):
        self.names.add(node.name)

    def visit_Lambda(self, node):
        return

def direct_module_bindings(statement):
    bindings = {}
    if isinstance(statement, (ast.FunctionDef, ast.AsyncFunctionDef)):
        bindings[statement.name] = ("function", getattr(statement, "lineno", -1))
    elif isinstance(statement, ast.ClassDef):
        bindings[statement.name] = ("other", getattr(statement, "lineno", -1))
    elif isinstance(statement, ast.Assign):
        for target in statement.targets:
            for name in target_identifiers(target):
                bindings[name] = ("other", getattr(statement, "lineno", -1))
    elif isinstance(statement, (ast.AnnAssign, ast.AugAssign)):
        for name in target_identifiers(statement.target):
            bindings[name] = ("other", getattr(statement, "lineno", -1))
    elif isinstance(statement, ast.Import):
        for alias in statement.names:
            bindings[alias.asname or alias.name.split(".")[0]] = ("other", getattr(statement, "lineno", -1))
    elif isinstance(statement, ast.ImportFrom):
        for alias in statement.names:
            bound = alias.asname or alias.name
            if statement.module and alias.name in PROJECT_SINK_SYMBOLS:
                bindings[bound] = ("project_sink", statement.module, alias.name, getattr(statement, "lineno", -1))
            else:
                bindings[bound] = ("other", getattr(statement, "lineno", -1))
    return bindings

# Python resolves global call targets from the binding present when the call is
# executed, not from an earlier same-named def/import.  Record the final
# unconditional module binding and mark control-dependent rebindings ambiguous.
module_final_bindings = {}
for statement in tree.body:
    direct = direct_module_bindings(statement)
    if direct:
        module_final_bindings.update(direct)
        continue
    visitor = ConditionalModuleBindingVisitor()
    visitor.visit(statement)
    for name in visitor.names:
        module_final_bindings[name] = ("ambiguous", getattr(statement, "lineno", -1))

def module_binding_is_local_function(name):
    node = function_nodes.get(name)
    binding = module_final_bindings.get(name)
    return bool(
        node is not None
        and binding
        and binding[0] == "function"
        and binding[1] == getattr(node, "lineno", -1)
    )

function_facts = {}
placeholder_functions = []
for name, node in function_nodes.items():
    facts = RuntimeFacts()
    analyze_suite(node.body, facts)
    function_facts[name] = facts
    meaningful, _ = meaningful_suite(node.body)
    if not meaningful:
        placeholder_functions.append(name)

module_facts = RuntimeFacts()
main_guard_facts = RuntimeFacts()
module_falls_through = True
for statement in tree.body:
    if not module_falls_through:
        break
    if isinstance(statement, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef, ast.Import, ast.ImportFrom)):
        continue
    if isinstance(statement, (ast.Assign, ast.AnnAssign)):
        value = statement.value
        assignment_facts = RuntimeFacts()
        collect_runtime_facts(value, assignment_facts)
        module_facts.loaded_names.update(assignment_facts.loaded_names)
        module_facts.calls.update(assignment_facts.calls)
        module_facts.zero_arg_calls.update(assignment_facts.zero_arg_calls)
        continue
    if isinstance(statement, ast.If) and is_main_guard(statement.test):
        if use_main_guard_roots:
            analyze_suite(statement.body, main_guard_facts)
        continue
    module_falls_through = analyze_statement(statement, module_facts)

main_guard_calls = set(main_guard_facts.zero_arg_calls)
reachable_functions = set()
pending = set(module_facts.calls)
if use_main_guard_roots:
    pending.update(main_guard_calls)
else:
    pending.update(root_symbols)

while pending:
    name = pending.pop()
    if name in class_function_names:
        pending.update(class_function_names[name])
        continue
    if name in reachable_functions or name not in function_facts:
        continue
    reachable_functions.add(name)
    pending.update(function_facts[name].calls)
    for called_class, method_names in class_function_names.items():
        if called_class in function_facts[name].calls:
            pending.update(method_names)

live_literals = set(module_facts.literals)
loaded_names = set(module_facts.loaded_names)
if use_main_guard_roots:
    live_literals.update(main_guard_facts.literals)
    loaded_names.update(main_guard_facts.loaded_names)
for name in reachable_functions:
    live_literals.update(function_facts[name].literals)
    loaded_names.update(function_facts[name].loaded_names)
loaded_names.update(root_symbols.intersection(module_bindings.keys()))
for name in loaded_names:
    live_literals.update(module_bindings.get(name, set()))

module_values = {}
module_path_values = {}
module_static_values = {}
for statement in tree.body:
    if isinstance(statement, ast.Assign):
        assigned = expression_strings(statement.value, module_values)
        assigned_paths = path_expression_strings(statement.value, module_path_values, module_values)
        static_assigned = safe_static_with_values(statement.value, module_static_values)
        for target in statement.targets:
            for identifier in target_identifiers(target):
                module_values[identifier] = set(assigned)
                module_path_values[identifier] = set(assigned_paths)
                module_static_values[identifier] = static_assigned
    elif isinstance(statement, ast.AnnAssign):
        assigned = expression_strings(statement.value, module_values)
        assigned_paths = path_expression_strings(statement.value, module_path_values, module_values)
        static_assigned = safe_static_with_values(statement.value, module_static_values)
        for identifier in target_identifiers(statement.target):
            module_values[identifier] = set(assigned)
            module_path_values[identifier] = set(assigned_paths)
            module_static_values[identifier] = static_assigned

declared_project_sinks = imported_project_sinks()

# Resolve trusted standard-library persistence surfaces from exact imports.  A
# module-level rebinding invalidates the alias, and function-local bindings are
# rejected dynamically by trusted_dotted/trusted_path_expression.
trusted_path_constructor_names = set()
trusted_json_dump_names = set()
trusted_json_dumps_names = set()
trusted_os_replace_names = set()
trusted_os_path_join_names = set()
trusted_csv_writer_names = set()
trusted_numpy_sink_names = set()
trusted_pyplot_savefig_names = set()
trusted_figure_constructor_names = set()
trusted_subplots_names = set()
trusted_tempfile_mkstemp_names = set()
module_non_import_bindings = set()
for statement in tree.body:
    if isinstance(statement, (ast.Assign, ast.AnnAssign)):
        targets = statement.targets if isinstance(statement, ast.Assign) else [statement.target]
        for target in targets: module_non_import_bindings.update(target_identifiers(target))
    elif isinstance(statement, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
        module_non_import_bindings.add(statement.name)

for statement in tree.body:
    if isinstance(statement, ast.Import):
        for alias in statement.names:
            bound = alias.asname or alias.name.split(".")[0]
            if bound in module_non_import_bindings: continue
            if alias.name == "pathlib": trusted_path_constructor_names.add(f"{bound}.Path")
            elif alias.name == "json":
                trusted_json_dump_names.add(f"{bound}.dump")
                trusted_json_dumps_names.add(f"{bound}.dumps")
            elif alias.name == "os":
                trusted_os_replace_names.add(f"{bound}.replace")
                trusted_os_path_join_names.add(f"{bound}.path.join")
            elif alias.name == "csv": trusted_csv_writer_names.add(f"{bound}.writer")
            elif alias.name == "numpy":
                trusted_numpy_sink_names.update({
                    f"{bound}.save", f"{bound}.savez", f"{bound}.savez_compressed", f"{bound}.savetxt",
                })
            elif alias.name == "matplotlib.pyplot":
                trusted_pyplot_savefig_names.add(f"{bound}.savefig")
                trusted_figure_constructor_names.add(f"{bound}.figure")
                trusted_subplots_names.add(f"{bound}.subplots")
            elif alias.name == "tempfile": trusted_tempfile_mkstemp_names.add(f"{bound}.mkstemp")
    elif isinstance(statement, ast.ImportFrom) and statement.module:
        for alias in statement.names:
            bound = alias.asname or alias.name
            if bound in module_non_import_bindings: continue
            if statement.module == "pathlib" and alias.name == "Path": trusted_path_constructor_names.add(bound)
            elif statement.module == "json" and alias.name == "dump": trusted_json_dump_names.add(bound)
            elif statement.module == "json" and alias.name == "dumps": trusted_json_dumps_names.add(bound)
            elif statement.module == "os" and alias.name == "replace": trusted_os_replace_names.add(bound)
            elif statement.module == "os.path" and alias.name == "join": trusted_os_path_join_names.add(bound)
            elif statement.module == "csv" and alias.name == "writer": trusted_csv_writer_names.add(bound)
            elif statement.module == "numpy" and alias.name in {"save", "savez", "savez_compressed", "savetxt"}:
                trusted_numpy_sink_names.add(bound)
            elif statement.module == "matplotlib.pyplot" and alias.name == "savefig": trusted_pyplot_savefig_names.add(bound)
            elif statement.module == "matplotlib.pyplot" and alias.name == "figure": trusted_figure_constructor_names.add(bound)
            elif statement.module == "matplotlib.pyplot" and alias.name == "subplots": trusted_subplots_names.add(bound)
            elif statement.module == "tempfile" and alias.name == "mkstemp":
                trusted_tempfile_mkstemp_names.add(bound)

trusted_builtin_open = "open" not in module_non_import_bindings
trusted_builtin_system_exit = "SystemExit" not in module_non_import_bindings

def initial_state():
    state = FlowState()
    state.values = {key: set(value) for key, value in module_values.items()}
    state.path_values = {key: set(value) for key, value in module_path_values.items()}
    state.static_values = dict(module_static_values)
    return state

def serialized_guaranteed_writes(states):
    if not states:
        return []
    common_paths = set.intersection(*(set(state.path_payload) for state in states))
    return [
        {
            "paths": [path],
            "payload": sorted(set.intersection(*(set(state.path_payload[path]) for state in states))),
        }
        for path in sorted(common_paths)
    ]

root_executions = []
project_claims = set()
if use_main_guard_roots:
    guard_index = 0
    for statement in tree.body:
        if isinstance(statement, ast.If) and is_main_guard(statement.test):
            guard_index += 1
            falls, returns = execute_suite(statement.body, [initial_state()], "__main__", 0)
            completed = [*falls, *returns]
            for state in completed: project_claims.update(state.project_claims)
            root_executions.append({
                "root": "__main__" if guard_index == 1 else f"__main__:{guard_index}",
                "guaranteedWrites": serialized_guaranteed_writes(completed),
                "successPathCount": len(completed),
                "complete": bool(completed) and all(state.complete for state in completed),
            })
else:
    for name in sorted(root_symbols):
        if name not in function_nodes or not module_binding_is_local_function(name):
            continue
        synthetic_call = ast.Call(func=ast.Name(id=name, ctx=ast.Load()), args=[], keywords=[])
        completed = execute_function(name, synthetic_call, initial_state(), 0)
        for state in completed: project_claims.update(state.project_claims)
        root_executions.append({
            "root": name,
            "guaranteedWrites": serialized_guaranteed_writes(completed),
            "successPathCount": len(completed),
            "complete": bool(completed) and all(state.complete for state in completed),
        })

verified_persistence_symbols = set()
for name, node in function_nodes.items():
    parameters = [*node.args.posonlyargs, *node.args.args, *node.args.kwonlyargs]
    if len(parameters) < 2 or "." in name or not module_binding_is_local_function(name):
        continue
    path_token = "__AUTOPHYSICIST_PATH_PARAM_0__"
    payload_token = "__AUTOPHYSICIST_PAYLOAD_PARAM_1__"
    synthetic_call = ast.Call(
        func=ast.Name(id=name, ctx=ast.Load()),
        args=[ast.Constant(value=path_token), ast.Constant(value=payload_token)],
        keywords=[],
    )
    completed = execute_function(name, synthetic_call, initial_state(), 0)
    if completed and all(
        state.complete
        and path_token in state.path_payload
        and payload_token in state.path_payload[path_token]
        for state in completed
    ):
        verified_persistence_symbols.add(name)

all_records = [record for root in root_executions for record in root["guaranteedWrites"]]
persisted_literals = {
    value
    for record in all_records
    for value in [*record["paths"], *record["payload"]]
}
print(json.dumps({
    "ok": True,
    "definitions": sorted(definitions),
    "topLevelFunctions": sorted(top_level_functions),
    "liveStringLiterals": sorted(live_literals),
    "placeholderFunctions": sorted(set(placeholder_functions)),
    "mainGuardCalls": sorted(main_guard_calls),
    "persistedStringLiterals": sorted(persisted_literals),
    "controlDecisionStringLiterals": [],
    "rootExecutions": root_executions,
    "analysisComplete": bool(root_executions) and all(root["complete"] for root in root_executions),
    "projectSinkClaims": [
        {"moduleImport": module_import, "symbol": symbol}
        for module_import, symbol in sorted(project_claims)
        if module_import
    ],
    "persistenceSinkSymbols": sorted(verified_persistence_symbols),
    "verifiedPersistenceSymbols": sorted(verified_persistence_symbols),
}))
`;

const pythonAstFactCache = new Map<string, PythonAstFacts>();
const PYTHON_AST_LAUNCHER = [
  "import io, json, sys",
  "payload = json.load(sys.stdin)",
  "sys.stdin = io.StringIO(payload['source'])",
  "sys.argv = ['code-generation-ast-analyzer', json.dumps(payload['options'])]",
  "exec(compile(payload['script'], '<code-generation-ast-analyzer>', 'exec'))",
].join("\n");

export function inspectPythonAst(
  source: string,
  rootSymbols: string[],
  useMainGuardRoots: boolean,
): PythonAstFacts {
  const astOptions = {
    rootSymbols: normalizedSet(rootSymbols),
    useMainGuardRoots,
  };
  const cacheKey = createHash("sha256")
    .update(JSON.stringify({ source, astOptions }), "utf8")
    .digest("hex");
  const cached = pythonAstFactCache.get(cacheKey);
  if (cached) return cached;
  const result = spawnSync("python", ["-I", "-c", PYTHON_AST_LAUNCHER], {
    input: JSON.stringify({
      script: PYTHON_AST_FACT_SCRIPT,
      source,
      options: astOptions,
    }),
    encoding: "utf8",
    windowsHide: true,
    // Large, dependency-closed scientific modules can legitimately exceed the
    // former five-second Windows process-and-analysis budget. This remains a
    // bounded static AST inspection; it does not execute the generated module.
    timeout: 45_000,
    maxBuffer: 16 * 1024 * 1024,
    shell: false,
  });
  let facts: PythonAstFacts;
  if (result.error || result.status !== 0) {
    facts = {
      ok: false,
      issue: result.error?.message || result.stderr.trim() || `Python AST parser exited ${result.status}`,
      definitions: [],
      topLevelFunctions: [],
      liveStringLiterals: [],
      placeholderFunctions: [],
      mainGuardCalls: [],
      persistedStringLiterals: [],
      controlDecisionStringLiterals: [],
      rootExecutions: [],
      analysisComplete: false,
      projectSinkClaims: [],
      persistenceSinkSymbols: [],
      verifiedPersistenceSymbols: [],
    };
  } else {
    try {
      const parsed = JSON.parse(result.stdout) as Partial<PythonAstFacts>;
      facts = {
        ok: parsed.ok === true,
        issue: parsed.issue,
        definitions: Array.isArray(parsed.definitions) ? parsed.definitions : [],
        topLevelFunctions: Array.isArray(parsed.topLevelFunctions) ? parsed.topLevelFunctions : [],
        liveStringLiterals: Array.isArray(parsed.liveStringLiterals) ? parsed.liveStringLiterals : [],
        placeholderFunctions: Array.isArray(parsed.placeholderFunctions) ? parsed.placeholderFunctions : [],
        mainGuardCalls: Array.isArray(parsed.mainGuardCalls) ? parsed.mainGuardCalls : [],
        persistedStringLiterals: Array.isArray(parsed.persistedStringLiterals)
          ? parsed.persistedStringLiterals
          : [],
        controlDecisionStringLiterals: Array.isArray(parsed.controlDecisionStringLiterals)
          ? parsed.controlDecisionStringLiterals
          : [],
        rootExecutions: readPythonRootExecutions(parsed.rootExecutions),
        analysisComplete: parsed.analysisComplete === true,
        projectSinkClaims: Array.isArray(parsed.projectSinkClaims)
          ? parsed.projectSinkClaims.filter((entry): entry is { moduleImport: string; symbol: string } =>
            Boolean(
              entry &&
              typeof entry === "object" &&
              typeof (entry as { moduleImport?: unknown }).moduleImport === "string" &&
              typeof (entry as { symbol?: unknown }).symbol === "string"
            )
          )
          : [],
        persistenceSinkSymbols: Array.isArray(parsed.persistenceSinkSymbols)
          ? parsed.persistenceSinkSymbols
          : [],
        verifiedPersistenceSymbols: Array.isArray(parsed.verifiedPersistenceSymbols)
          ? parsed.verifiedPersistenceSymbols
          : [],
      };
    } catch (error) {
      facts = {
        ok: false,
        issue: `Python AST parser returned invalid JSON: ${error instanceof Error ? error.message : String(error)}`,
        definitions: [],
        topLevelFunctions: [],
        liveStringLiterals: [],
        placeholderFunctions: [],
        mainGuardCalls: [],
        persistedStringLiterals: [],
        controlDecisionStringLiterals: [],
        rootExecutions: [],
        analysisComplete: false,
        projectSinkClaims: [],
        persistenceSinkSymbols: [],
        verifiedPersistenceSymbols: [],
      };
    }
  }
  if (pythonAstFactCache.size >= 256) pythonAstFactCache.clear();
  pythonAstFactCache.set(cacheKey, facts);
  return facts;
}

export function rootGuaranteesWritePath(ast: PythonAstFacts, outputPath: string): boolean {
  return ast.analysisComplete && ast.rootExecutions.some((execution) =>
    execution.complete &&
    execution.successPathCount > 0 &&
    execution.guaranteedWrites.some((record) => record.paths.includes(outputPath))
  );
}

export function rootGuaranteesEvidencePayload(
  ast: PythonAstFacts,
  evidenceOutputs: string[],
  requiredPayloadLiterals: string[],
): boolean {
  return ast.analysisComplete && evidenceOutputs.some((evidenceOutput) =>
    ast.rootExecutions.some((execution) =>
      execution.complete &&
      execution.successPathCount > 0 &&
      execution.guaranteedWrites.some((record) =>
        record.paths.includes(evidenceOutput) &&
        requiredPayloadLiterals.every((literal) => record.payload.includes(literal))
      )
    )
  );
}

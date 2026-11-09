// Mechanical retained-record classification only. No I/O, cleanup proof, success or scientific judgement.
// Canonical parity: server/src/lightweight/tools/python.ts ExecutionStatus / isFinalExecutionStatus.
export const REAL_PYTHON_TERMINAL_STATUSES=Object.freeze([
  'completed','failed','timed_out','output_limit','cancelled','interrupted','not_started',
]);
// Historical consumers already accepted this old spelling. Retain it without rewriting a stored record.
export const LEGACY_PYTHON_TERMINAL_STATUSES=Object.freeze(['start_failed']);
export const isRealPythonTerminalStatus=status=>typeof status==='string'&&REAL_PYTHON_TERMINAL_STATUSES.includes(status);
export const isRetainedPythonTerminalStatus=status=>isRealPythonTerminalStatus(status)
  ||typeof status==='string'&&LEGACY_PYTHON_TERMINAL_STATUSES.includes(status);

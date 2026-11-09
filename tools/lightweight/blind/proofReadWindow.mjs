// Bounded work inside ONE original proof window. No cross-window cache or I/O here.
// All launched reads settle before failure is returned. Original end rereads remain mandatory.
export async function proofReadWindow(items, read) {
  if (!Array.isArray(items) || typeof read !== 'function') throw new TypeError('Exact proof work list required.');
  const result = new Array(items.length), failures = new Array(items.length);
  let cursor = 0;
  await Promise.all(Array.from({ length: Math.min(8, items.length) }, async () => {
    for (;;) {
      const at = cursor++; if (at >= items.length) return;
      try { result[at] = await read(items[at], at); } catch (error) { failures[at] = error; }
    }
  }));
  const failed = failures.findIndex((_, index) => Object.hasOwn(failures, index));
  if (failed >= 0) throw failures[failed];
  return result;
}

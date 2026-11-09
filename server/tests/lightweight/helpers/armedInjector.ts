// Store hook of the M5 injection matrices (injectionMatrixM5*.test.ts): once armed, it fails the n-th
// matching mutation once ("fail") or kills the process there ("crash": that mutation and every later
// one fail, whatever its path, until the test disarms it or restarts the service without it).
import type { StoreMutation } from "../../../src/lightweight/store.js";

export type InjectionMode = "fail" | "crash";

export function armedInjector(match: (relative: string, mutation: StoreMutation) => boolean = () => true) {
  const state = { armed: false, target: 0, mode: "fail" as InjectionMode, seen: 0, dead: false, fired: false, writes: [] as string[] };
  return {
    state,
    arm(target: number, mode: InjectionMode) { Object.assign(state, { armed: true, target, mode, seen: 0, dead: false, fired: false, writes: [] }); },
    disarm() { state.armed = false; state.dead = false; },
    hook: (relative: string, mutation: StoreMutation) => {
      if (!state.armed || mutation === "unlock") return;
      if (state.dead) throw new Error(`simulated crash: the process is gone (${mutation} ${relative})`);
      if (!match(relative, mutation)) return;
      state.writes.push(`${mutation}:${relative}`);
      if (state.seen++ === state.target) {
        state.fired = true;
        if (state.mode === "crash") state.dead = true; else state.armed = false;
        throw Object.assign(new Error(`injected ${state.mode} before ${mutation} of ${relative}`), { code: "EIO" });
      }
    },
  };
}

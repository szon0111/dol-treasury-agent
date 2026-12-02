import type { HspClient } from "../../src/hsp/types";

/** A client whose listed methods are replaced; the rest pass through. */
export function withOverrides(hsp: HspClient, overrides: Partial<HspClient>): HspClient {
  return new Proxy(hsp, {
    get(target, key, receiver) {
      if (key in overrides) return overrides[key as keyof HspClient];
      const v = Reflect.get(target, key, receiver);
      return typeof v === "function" ? v.bind(target) : v;
    },
  });
}

/** Throws "process crashed" once, before or after the real call of `method`. */
export function crashOnce(hsp: HspClient, method: keyof HspClient, when: "before" | "after"): HspClient {
  let armed = true;
  const real = (hsp[method] as (...a: unknown[]) => Promise<unknown>).bind(hsp);
  return withOverrides(hsp, {
    [method]: async (...a: unknown[]) => {
      if (armed && when === "before") {
        armed = false;
        throw new Error("process crashed");
      }
      const res = await real(...a);
      if (armed && when === "after") {
        armed = false;
        throw new Error("process crashed");
      }
      return res;
    },
  } as Partial<HspClient>);
}

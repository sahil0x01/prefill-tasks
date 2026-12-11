import * as Comlink from "comlink";
import type { Vault } from "./vault";

export type { Kdf, KeyBundle, NewAccount, PasswordChange, RecoveryKeyChange, Recovered } from "./vault";

/** The one vault for this tab. Its keys live in the worker, never on the main thread. */
export const vault = Comlink.wrap<Vault>(
  new Worker(new URL("./crypto.worker.ts", import.meta.url), { type: "module" }),
);

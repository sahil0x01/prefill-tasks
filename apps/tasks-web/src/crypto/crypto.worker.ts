import * as Comlink from "comlink";
import { Vault } from "./vault";

Comlink.expose(new Vault());

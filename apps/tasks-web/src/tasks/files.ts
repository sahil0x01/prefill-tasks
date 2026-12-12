import * as Comlink from "comlink";
import { api, ApiError } from "../api";
import { vault } from "../crypto/client";
import { report } from "../report";

/** The most one attached file may be. The server's own limit can be lower. */
export const MAX_FILE_BYTES = 100 * 1024 * 1024;

/** Where a task's files go. The real one encrypts here and keeps them in object storage. */
export type FileStore = {
  /** Whether files can be kept at all, and how big one may be. */
  limit(): Promise<number>;
  upload(id: string, file: File): Promise<void>;
  /** A blob: address for the decrypted file. */
  url(id: string, mime: string): Promise<string>;
  remove(id: string): Promise<void>;
};

/** "1.2 MB", "340 KB". */
export function sizeLabel(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  const mb = bytes / (1024 * 1024);
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
}

/** Types that open in the browser itself. SVG and HTML never do, since they can run code. */
const VIEWABLE = new Set(["application/pdf", "image/png", "image/jpeg", "image/webp", "image/gif", "image/avif", "text/plain", "video/mp4", "audio/mpeg"]);
export const viewable = (mime: string) => VIEWABLE.has(mime.toLowerCase());

function encryptedFiles(): FileStore {
  const urls = new Map<string, string>();
  let info: Promise<{ enabled: boolean; max_bytes: number }> | null = null;
  const storage = () => (info ??= api.blobsInfo().catch(() => ({ enabled: false, max_bytes: 0 })));
  return {
    async limit() {
      const i = await storage();
      return i.enabled ? Math.min(MAX_FILE_BYTES, i.max_bytes || MAX_FILE_BYTES) : 0;
    },
    async upload(id, f) {
      const sealed = await vault.sealBlob(id, new Uint8Array(await f.arrayBuffer()));
      // Room is reserved first, so a full account is told before the upload starts.
      const { url } = await api.reserveBlob(id, sealed.length);
      let res: Response;
      try {
        res = await fetch(url, { method: "PUT", body: sealed as BlobPart });
      } catch {
        throw new ApiError("network", 0);
      }
      if (!res.ok) throw new ApiError("upload_incomplete", res.status);
      await api.commitBlob(id);
    },
    async url(id, mime) {
      const have = urls.get(id);
      if (have) return have;
      const { url } = await api.blobUrl(id);
      const res = await fetch(url);
      if (!res.ok) {
        void report("download", new Error("download failed"), { status: String(res.status) });
        throw new Error("download failed");
      }
      const plain = await vault.openBlob(id, Comlink.transfer(new Uint8Array(await res.arrayBuffer()), []));
      if (!plain) {
        void report("download", new Error("file did not decrypt"));
        throw new Error("this file didn't decrypt");
      }
      const out = URL.createObjectURL(new Blob([plain as BlobPart], { type: viewable(mime) ? mime : "application/octet-stream" }));
      urls.set(id, out);
      return out;
    },
    async remove(id) {
      const u = urls.get(id);
      if (u) URL.revokeObjectURL(u);
      urls.delete(id);
      await api.deleteBlob(id).catch((e) => {
        // Already gone is fine; anything else is retried the next time the task is deleted or cleaned.
        if (!(e instanceof ApiError && e.status === 404)) throw e;
      });
    },
  };
}

export const fileStore = encryptedFiles();

/**
 * Files of a deleted task wait here a few seconds, so Undo can bring them back, and are deleted
 * after. The list is kept in this browser, so a tab closed in between deletes them next time.
 */
const TRASH = "prefill-tasks-file-trash";
type Trashed = { id: string; at: number };
const readTrash = (): Trashed[] => {
  try {
    const v = JSON.parse(localStorage.getItem(TRASH) ?? "[]");
    return Array.isArray(v) ? v.filter((x) => typeof x?.id === "string" && typeof x?.at === "number") : [];
  } catch {
    return [];
  }
};
const writeTrash = (t: Trashed[]) => {
  try {
    localStorage.setItem(TRASH, JSON.stringify(t));
  } catch {
    /* private mode: the files are deleted on the next sweep of this tab only */
  }
};

export function trashFiles(ids: string[], at: number) {
  if (ids.length) writeTrash([...readTrash().filter((x) => !ids.includes(x.id)), ...ids.map((id) => ({ id, at }))]);
}
export function untrashFiles(ids: string[]) {
  if (ids.length) writeTrash(readTrash().filter((x) => !ids.includes(x.id)));
}
/** Delete the files whose wait is over. One that fails stays for the next sweep. */
export async function sweepTrash(files: FileStore, now = Date.now()) {
  for (const t of readTrash()) {
    if (t.at > now) continue;
    try {
      await files.remove(t.id);
      untrashFiles([t.id]);
    } catch {
      /* offline or the server is down: try again later */
    }
  }
}

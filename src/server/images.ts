import { createClient } from "@supabase/supabase-js";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";

export interface ImageStore {
  put(userId: string, id: string, bytes: Uint8Array): Promise<void>;
  get(userId: string, id: string): Promise<Uint8Array | null>;
  remove(userId: string, ids: string[]): Promise<void>;
  removeUser(userId: string): Promise<void>;
}

export const IMAGE_BUCKET = "meal-photos";
const LIST_PAGE_SIZE = 100;

const objectPath = (userId: string, id: string) => `${userId}/${id}.jpg`;

export class LocalImageStore implements ImageStore {
  constructor(private readonly dataDir: string) {}

  private userDir(userId: string): string {
    return path.join(this.dataDir, "uploads", userId);
  }

  private filePath(userId: string, id: string): string {
    return path.join(this.userDir(userId), `${id}.jpg`);
  }

  async put(userId: string, id: string, bytes: Uint8Array): Promise<void> {
    const file = this.filePath(userId, id);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, bytes);
  }

  async get(userId: string, id: string): Promise<Uint8Array | null> {
    try {
      return await readFile(this.filePath(userId, id));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw err;
    }
  }

  async remove(userId: string, ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    await Promise.all(ids.map((id) => rm(this.filePath(userId, id), { force: true })));
  }

  async removeUser(userId: string): Promise<void> {
    await rm(this.userDir(userId), { recursive: true, force: true, maxRetries: 3 });
  }
}

export interface SupabaseStorageBucket {
  upload(
    path: string,
    fileBody: Uint8Array,
    fileOptions?: { contentType?: string; upsert?: boolean },
  ): Promise<{ error: unknown }>;
  download(path: string): Promise<{ data: Blob | null; error: unknown }>;
  remove(paths: string[]): Promise<{ error: unknown }>;
  list(
    path?: string,
    options?: { limit?: number; offset?: number; sortBy?: { column?: string; order?: string } },
  ): Promise<{ data: { name: string; id: string | null }[] | null; error: unknown }>;
}

export interface SupabaseClientLike {
  storage: {
    from(id: string): SupabaseStorageBucket;
  };
}

function isNotFoundStorageError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as { status?: unknown; statusCode?: unknown; code?: unknown };
  return (
    Number(e.status) === 404 ||
    Number(e.statusCode) === 404 ||
    e.code === "NoSuchKey" ||
    e.code === "NotFound"
  );
}

export class SupabaseImageStore implements ImageStore {
  private readonly storage: SupabaseClientLike["storage"];
  private readonly pageSize: number;

  constructor(url: string, secretKey: string, options?: { pageSize?: number });
  constructor(client: SupabaseClientLike, options?: { pageSize?: number });
  constructor(
    urlOrClient: string | SupabaseClientLike,
    secretKeyOrOptions?: string | { pageSize?: number },
    maybeOptions?: { pageSize?: number },
  ) {
    const options = typeof secretKeyOrOptions === "object" ? secretKeyOrOptions : maybeOptions;
    this.pageSize = options?.pageSize ?? LIST_PAGE_SIZE;
    const client: SupabaseClientLike =
      typeof urlOrClient === "string"
        ? createClient(urlOrClient, secretKeyOrOptions as string, {
            auth: { persistSession: false },
          })
        : urlOrClient;
    this.storage = client.storage;
  }

  async put(userId: string, id: string, bytes: Uint8Array): Promise<void> {
    const { error } = await this.storage.from(IMAGE_BUCKET).upload(objectPath(userId, id), bytes, {
      contentType: "image/jpeg",
      upsert: false,
    });
    if (error) throw error;
  }

  async get(userId: string, id: string): Promise<Uint8Array | null> {
    const { data, error } = await this.storage.from(IMAGE_BUCKET).download(objectPath(userId, id));
    if (error) {
      if (isNotFoundStorageError(error)) return null;
      throw error;
    }
    if (!data) return null;
    return new Uint8Array(await data.arrayBuffer());
  }

  async remove(userId: string, ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    const paths = ids.map((id) => objectPath(userId, id));
    const bucket = this.storage.from(IMAGE_BUCKET);
    for (let i = 0; i < paths.length; i += this.pageSize) {
      const { error } = await bucket.remove(paths.slice(i, i + this.pageSize));
      if (error) throw error;
    }
  }

  async removeUser(userId: string): Promise<void> {
    const bucket = this.storage.from(IMAGE_BUCKET);
    const paths: string[] = [];
    let offset = 0;
    while (true) {
      const { data, error } = await bucket.list(userId, {
        limit: this.pageSize,
        offset,
        sortBy: { column: "name", order: "asc" },
      });
      if (error) throw error;
      if (!data || data.length === 0) break;
      for (const item of data) {
        if (item.id !== null) paths.push(`${userId}/${item.name}`);
      }
      if (data.length < this.pageSize) break;
      offset += data.length;
    }
    for (let i = 0; i < paths.length; i += this.pageSize) {
      const { error } = await bucket.remove(paths.slice(i, i + this.pageSize));
      if (error) throw error;
    }
  }
}

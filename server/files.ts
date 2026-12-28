import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";

export class HttpError extends Error {
  public readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
export async function atomicWrite(file: string, data: Buffer | string) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = file + "." + randomUUID() + ".tmp";
  await fs.writeFile(tmp, data, { flag: "wx" });
  await fs.rename(tmp, file);
}

export function atomicJson(file: string, data: unknown) {
  return atomicWrite(file, JSON.stringify(data, null, 2) + "\n");
}

export async function read<T>(file: string, fallback: T): Promise<T> {
  try {
    return JSON.parse(await fs.readFile(file, "utf8"));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return fallback;
    throw e;
  }
}

import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { GetObjectCommand, S3Client } from "@aws-sdk/client-s3";

export interface ArtifactStore {
  readText(key: string): Promise<string>;
}

export class LocalArtifactStore implements ArtifactStore {
  constructor(private readonly baseDir: string) {}

  async readText(key: string): Promise<string> {
    const cleanKey = key.replace(/^\/+/, "");
    if (cleanKey.includes("..")) {
      throw new Error("Invalid artifact key");
    }
    const fullPath = resolve(this.baseDir, cleanKey);
    if (!fullPath.startsWith(resolve(this.baseDir))) {
      throw new Error("Path traversal blocked");
    }
    return readFile(fullPath, "utf-8");
  }
}

export class S3ArtifactStore implements ArtifactStore {
  constructor(
    private readonly client: S3Client,
    private readonly bucket: string,
    private readonly allowedPrefix: string
  ) {}

  async readText(key: string): Promise<string> {
    const cleanKey = key.replace(/^\/+/, "");
    if (!cleanKey.startsWith(this.allowedPrefix) || cleanKey.includes("..")) {
      throw new Error(`Prefix access denied for key: ${cleanKey}`);
    }
    const resp = await this.client.send(
      new GetObjectCommand({
        Bucket: this.bucket,
        Key: cleanKey,
      })
    );
    if (!resp.Body) {
      throw new Error(`Empty S3 body for key: ${cleanKey}`);
    }
    return resp.Body.transformToString("utf-8");
  }
}

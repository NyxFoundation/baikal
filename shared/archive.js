import tar from "tar-stream";
import { Buffer } from "node:buffer";
import { MAX_ARCHIVE, MAX_FILE, PROGRAM, fail, sha256 } from "./contract.js";

export async function packCandidate(content) {
  if (!content.length || content.length > MAX_FILE) fail("invalid_file_size");
  const pack = tar.pack();
  pack.entry({ name: PROGRAM.editable, size: content.length, mode: 0o644,
    uid: 0, gid: 0, mtime: new Date(0), type: "file" }, Buffer.from(content));
  pack.finalize();
  const chunks = [];
  for await (const chunk of pack) chunks.push(chunk);
  return Buffer.concat(chunks);
}

export async function validateArchive(bytes) {
  if (!bytes.length || bytes.length > MAX_ARCHIVE) fail("invalid_archive_size", 413);
  const extract = tar.extract();
  const files = [];
  const finished = new Promise((resolve, reject) => {
    extract.on("error", reject);
    extract.on("finish", resolve);
    extract.on("entry", (header, stream, next) => {
      if (files.length || header.name !== PROGRAM.editable || header.type !== "file" ||
        header.linkname || header.pax || header.size < 1 || header.size > MAX_FILE) {
        extract.destroy(new Error("invalid_archive"));
        stream.resume();
        return;
      }
      const chunks = [];
      files.push(chunks);
      stream.on("data", (chunk) => chunks.push(chunk));
      stream.on("end", next);
      stream.on("error", reject);
    });
  });
  extract.end(Buffer.from(bytes));
  try { await finished; } catch { fail("invalid_archive"); }
  if (files.length !== 1) fail("invalid_archive");
  const content = Buffer.concat(files[0]);
  try { new TextDecoder("utf-8", { fatal: true }).decode(content); }
  catch { fail("invalid_source_encoding"); }
  // Canonical encoding excludes hidden extensions, trailing data and ambiguous names.
  if (!Buffer.from(bytes).equals(await packCandidate(content))) fail("noncanonical_archive");
  return { content, artifactHash: await sha256(bytes), fileHash: await sha256(content) };
}

// For the duplicate check on file contents (see library.ts).

/** SHA-256 of a blob's bytes, hex-encoded. */
async function digest(blob: Blob): Promise<string> {
  const bytes = await blob.arrayBuffer();
  const hashed = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hashed), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

/** Whether two files are byte-for-byte identical: same size first (cheap), then a hash comparison only when that already matches. */
export async function filesAreIdentical(a: Blob, b: Blob): Promise<boolean> {
  if (a.size !== b.size) return false;
  const [da, db] = await Promise.all([digest(a), digest(b)]);
  return da === db;
}

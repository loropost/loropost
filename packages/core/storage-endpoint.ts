// Shared by the S3 signer and the browser policy. The client never needs bucket credentials.
export function storageEndpoint(external = false) {
  const value = (external && process.env.S3_PUBLIC_ENDPOINT) || process.env.S3_ENDPOINT;
  if (!value) throw new Error("Missing S3 endpoint");
  const url = new URL(value);
  const local = ["localhost", "127.0.0.1", "s3"].includes(url.hostname);
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== "/" ||
    (url.protocol !== "https:" && !(local && url.protocol === "http:"))
  )
    throw new Error("Invalid S3 endpoint");
  const style = process.env.S3_FORCE_PATH_STYLE || "true";
  if (!["true", "false"].includes(style)) throw new Error("Invalid S3 addressing mode");
  const forcePathStyle = style === "true";
  const endpoint = url.origin;
  const name = process.env.S3_BUCKET;
  if (!forcePathStyle) {
    if (
      !name ||
      !/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(name) ||
      url.protocol !== "https:" ||
      local ||
      url.hostname.startsWith(name + ".")
    )
      throw new Error("Expected an HTTPS base endpoint and DNS-compatible S3 bucket");
    url.hostname = name + "." + url.hostname;
  }
  return { endpoint, forcePathStyle, publicOrigin: url.origin };
}

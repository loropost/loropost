import { lookup as resolve, type LookupAddress } from "node:dns";
import { request as send, type RequestOptions } from "node:https";
import { BlockList, isIP } from "node:net";
import { ensure } from "./security";

// Addresses typed by the owner are fetched from inside the private network. Only public
// hosts are allowed, and the check runs on the exact address used for the connection.
const reserved = new BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const)
  reserved.addSubnet(network, prefix, "ipv4");
// Only 2000::/3 is globally routed. The rest covers tunnels that can embed a private IPv4 address.
const routed = new BlockList();
routed.addSubnet("2000::", 3, "ipv6");
for (const [network, prefix] of [
  ["2001::", 23],
  ["2001:db8::", 32],
  ["2002::", 16],
  ["3fff::", 20],
] as const)
  reserved.addSubnet(network, prefix, "ipv6");
export function publicAddress(address: string) {
  const version = isIP(address);
  if (version === 4) return !reserved.check(address, "ipv4");
  return version === 6 && routed.check(address, "ipv6") && !reserved.check(address, "ipv6");
}
export function externalUrl(input: string) {
  const url = URL.canParse(input) ? new URL(input) : undefined;
  ensure(
    url &&
      url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      !url.port &&
      !url.hash &&
      !isIP(url.hostname.replace(/^\[|\]$/g, "")) &&
      /^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z][a-z0-9-]+$/.test(url.hostname) &&
      !/\.(local|localhost|internal|lan|home|arpa|test|invalid|example|onion)$/.test(url.hostname),
    "invalid_url",
    422,
  );
  return url;
}
const publicLookup: RequestOptions["lookup"] = (hostname, options, done) =>
  resolve(hostname, { ...options, all: true }, (error, found) => {
    const addresses = (found ?? []) as LookupAddress[];
    if (!error && (!addresses.length || !addresses.every((item) => publicAddress(item.address))))
      error = Object.assign(new Error("Address not allowed"), { code: "EADDRNOTAVAIL" });
    if (error) return done(error, "", 4);
    if (options.all) return done(null, addresses);
    done(null, addresses[0].address, addresses[0].family);
  });
// Older blogs still publish in other encodings, named in the header or in the XML declaration.
export function decodeBody(body: Buffer, type = "") {
  const label =
    /charset=["']?([\w.:-]{2,40})/i.exec(type)?.[1] ??
    /^[^<]{0,3}<\?xml[^>]{0,200}\sencoding=["']([\w.:-]{2,40})["']/i.exec(
      body.toString("latin1", 0, 300),
    )?.[1];
  try {
    return new TextDecoder(label ?? "utf-8").decode(body);
  } catch {
    return new TextDecoder().decode(body);
  }
}
export type Reply = { status: number; headers: Record<string, string | undefined>; body: string };
export type Transport = (
  url: URL,
  options: { method?: string; headers?: Record<string, string>; body?: string; maxBytes?: number },
) => Promise<Reply>;
// One request, no redirects, bounded in time and size.
export const external: Transport = (url, { method = "GET", headers, body, maxBytes = 65536 }) =>
  new Promise((done, fail) => {
    const signal = AbortSignal.timeout(12000);
    const request = send(
      externalUrl(url.href),
      {
        method,
        headers: { "User-Agent": "LoroPost", ...headers },
        lookup: publicLookup,
        signal,
        agent: false,
      },
      (response) => {
        const chunks: Buffer[] = [];
        let size = 0;
        response.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > maxBytes) request.destroy(new Error("Response too large"));
          else chunks.push(chunk);
        });
        response.on("error", fail);
        response.on("end", () =>
          done({
            status: response.statusCode ?? 0,
            headers: Object.fromEntries(
              Object.entries(response.headers).map(([key, value]) => [key, String(value)]),
            ),
            body: decodeBody(Buffer.concat(chunks), response.headers["content-type"]),
          }),
        );
      },
    );
    request.on("error", fail);
    request.end(body);
  });

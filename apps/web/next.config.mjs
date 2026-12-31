import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL("../../", import.meta.url));
const config = {
  output: process.env.LORO_STANDALONE === "1" ? "standalone" : undefined,
  poweredByHeader: false,
  devIndicators: false,
  turbopack: { root },
  // Nothing uses the optimizer. Turning it off also removes its public resizing endpoint.
  images: { unoptimized: true, maximumDiskCacheSize: 0 },
  outputFileTracingRoot: root,
  serverExternalPackages: [
    "pg",
    "disposable-email-domains",
    "stripe",
    "@aws-sdk/client-s3",
    "@aws-sdk/s3-request-presigner",
    "@modelcontextprotocol/sdk",
  ],
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
          { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
        ],
      },
    ];
  },
};
export default config;

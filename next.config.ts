import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // pdf-parse reads test fixtures at require-time when bundled; keep it external.
  serverExternalPackages: ["pdf-parse"],
};

export default nextConfig;

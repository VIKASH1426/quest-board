import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // better-sqlite3 is a native Node module: it must run on the server as-is, never be bundled.
  serverExternalPackages: ["better-sqlite3"],
};

export default nextConfig;

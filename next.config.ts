import type { NextConfig } from "next";

// Midas DM is a private tool: the original project's public marketing and
// legal pages are not served. Each one sends the visitor to the dashboard,
// which in turn asks for sign-in when there is no session.
const MARKETING_PAGES = [
  "/",
  "/brand",
  "/comment-link-automation",
  "/contributors",
  "/data-deletion",
  "/instagram-comment-to-dm-templates",
  "/instagram-dm-automation-agencies",
  "/manychat-alternative",
  "/meta-review",
  "/privacy",
  "/sponsors",
  "/templates",
  "/templates/:slug",
  "/terms",
];

const nextConfig: NextConfig = {
  /* config options here */
  reactCompiler: true,
  turbopack: {
    root: process.cwd(),
  },
  async redirects() {
    return MARKETING_PAGES.map((source) => ({
      source,
      destination: "/dashboard",
      permanent: false,
    }));
  },
};

export default nextConfig;

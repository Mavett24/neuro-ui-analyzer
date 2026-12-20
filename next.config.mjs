// The webcam lab and the Analyzer's "Test with your eyes" run MediaPipe, which posts usage metrics
// (not images) to Google by default and has no switch to turn that off. connect-src 'self' makes the
// browser block any request that leaves this site, so the camera features really keep everything on
// the device. The Analyzer only talks to its own API routes, so it loses nothing. Other directives
// are left open. blob: and data: are allowed because they never leave the tab: the MRI viewer loads
// the brain map it builds in memory through a blob: URL.
const labHeaders = [
  { key: "Content-Security-Policy", value: "connect-src 'self' blob: data:" },
  { key: "Permissions-Policy", value: "camera=(self)" },
];

/** @type {import('next').NextConfig} */
const nextConfig = {
  async headers() {
    return [
      { source: "/lab", headers: labHeaders },
      { source: "/lab/:path*", headers: labHeaders },
      { source: "/app", headers: labHeaders },
      { source: "/app/:path*", headers: labHeaders },
    ];
  },
};

export default nextConfig;

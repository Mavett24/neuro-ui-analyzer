// The webcam lab runs MediaPipe, which posts usage metrics (not images) to Google by default and has
// no switch to turn that off. connect-src 'self' makes the browser block any request that leaves
// this site, so the lab really keeps everything on the device. Other directives are left open.
const labHeaders = [
  { key: "Content-Security-Policy", value: "connect-src 'self'" },
  { key: "Permissions-Policy", value: "camera=(self)" },
];

/** @type {import('next').NextConfig} */
const nextConfig = {
  async headers() {
    return [
      { source: "/lab", headers: labHeaders },
      { source: "/lab/:path*", headers: labHeaders },
    ];
  },
};

export default nextConfig;

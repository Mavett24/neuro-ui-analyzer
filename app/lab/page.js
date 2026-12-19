import "./lab.css";
import LabApp from "../../components/lab/LabApp";

// Hidden sandbox for the webcam eye tracker. Not linked from the site and not indexed.
// next.config.mjs sends this route a Content-Security-Policy that keeps every network request on
// this site, which also blocks MediaPipe's usage metrics.
export const metadata = {
  title: "Webcam lab · Neuro UI Analyzer",
  description: "Experimental webcam eye tracking sandbox.",
  robots: { index: false, follow: false },
};

export default function Lab() {
  return <LabApp />;
}

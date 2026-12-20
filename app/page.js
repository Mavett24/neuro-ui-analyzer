import Link from "next/link";
import "./landing/landing.css";
import Hero from "../components/landing/Hero";
import Splash from "../components/landing/Splash";
import FlowDemo from "../components/landing/FlowDemo";
import Reveal from "../components/landing/Reveal";
import Cursor from "../components/landing/Cursor";
import PixelDivider from "../components/landing/PixelDivider";
import MethodCards from "../components/landing/MethodCards";
import MetricsTour from "../components/landing/MetricsTour";
import ParticleBrain from "../components/landing/ParticleBrain";
import { VERSION } from "../lib/version";
import PrivacyLinks from "../components/PrivacyLinks";
import SectionBar from "../components/landing/SectionBar";
import HeroStop from "../components/landing/HeroStop";
import Decode from "../components/Decode";

export const metadata = {
  title: "Neuro UI Analyzer: predict how people see your interface",
  description:
    "Predicted attention from an eye-tracking-trained gaze model, an auditable layout check and brain maps from about 13,000 neuroimaging studies. Free to use.",
};

const VOID = "#000000";
const LIGHT = "#def0dd";

export default function Landing() {
  return (
    <div className="lp">
      <Cursor />
      <nav className="nav lp-nav">
        <Link className="brand" href="/">
          <span className="mark" aria-hidden="true">
            {[0, 1, 0, 1, 1, 1, 0, 1, 0].map((on, i) => (
              <i key={i} className={on ? "on" : ""} />
            ))}
          </span>
          Neuro UI Analyzer
        </Link>
        <div className="lp-nav-links">
          <a href="#how">How it works</a>
          <a href="#data">The data</a>
          <a href="#method">Method</a>
          <a href="#metrics">Metrics</a>
        </div>
        <div className="nav-links">
          <a className="lp-nav-cta lp-press" href="/app">
            Open the analyzer
          </a>
        </div>
      </nav>

      <Splash />
      <Hero />

      <section className="band void" id="how">
        <div className="band-inner">
          <Reveal className="lp-head">
            <p className="eyebrow">How it works</p>
            <Decode as="h2">Screenshot in, findings out</Decode>
            <p className="sub">Four steps on your device in seconds. The fifth only runs when you ask.</p>
          </Reveal>
          <FlowDemo />
        </div>
      </section>

      <ParticleBrain />

      <PixelDivider from={VOID} to={LIGHT} />
      <section className="band light" id="method">
        <div className="band-inner">
          <Reveal className="method">
            <div className="method-head">
              <p className="eyebrow">Method</p>
              <Decode as="h2">A prediction, and clear about being one</Decode>
              <p className="sub">
                Built by a product designer trained in cognitive psychology. Every measure comes from published research
                and shows its working.
              </p>
            </div>
            <MethodCards />
          </Reveal>
        </div>
      </section>
      <PixelDivider from={LIGHT} to={VOID} />

      <MetricsTour />

      <footer className="lp-foot" id="try">
        <div className="lp-cta" data-fx="dither">
          <div className="lp-cta-copy">
            <p className="eyebrow">Free to use</p>
            <Decode as="h2">See it on a real page</Decode>
            <p className="sub">
              Run the full report on a sample landing page in a few seconds, or drop in a screenshot of your own.
            </p>
          </div>
          <div className="lp-cta-actions">
            <a className="pill lp-press" href="/app?src=/demo/sample.jpg">
              Try it with a sample
            </a>
            <a className="lp-ghost lp-press" href="/app">
              Upload your own
            </a>
          </div>
        </div>
        <div className="lp-foot-bar">
          <Link className="brand" href="/">
            <span className="mark" aria-hidden="true">
              {[0, 1, 0, 1, 1, 1, 0, 1, 0].map((on, i) => (
                <i key={i} className={on ? "on" : ""} />
              ))}
            </span>
            Neuro UI Analyzer
          </Link>
          <nav aria-label="Footer">
            <a href="/app">Analyzer</a>
            <a href="/brain">Brain demo</a>
            <a href="#metrics">Metrics</a>
            <a href="https://matteofavetta.com">matteofavetta.com</a>
            <PrivacyLinks className="lp-privacy" />
          </nav>
        </div>
        <p className="lp-credits">
          Estimates for design exploration, not measurements of real users. Gaze model: UNISAL (Droste et al., 2020,
          Apache 2.0). Brain maps: NeuroQuery (Dockès et al., 2020). Region names: AAL atlas (Tzourio-Mazoyer et al.,
          2002). v{VERSION}
        </p>
      </footer>
      <SectionBar />
      <HeroStop />
    </div>
  );
}

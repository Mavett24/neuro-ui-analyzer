"use client";

import { useState } from "react";
import MethodViz from "./MethodViz";

// The four method principles, each in a window with a particle scene that shows it.
const ITEMS = [
  ["data", "sources.map", "Grounded in data", "Eye-tracking recordings and 13,000 neuroimaging studies."],
  ["estimate", "estimate.log", "Labelled as an estimate", "The method sits under every number."],
  ["repeat", "reading.hash", "Repeatable", "Same image, same reading. Compare versions fairly."],
  ["private", "local.only", "Private by default", "Only the opt-in review leaves your device."],
];

export default function MethodWindows() {
  const [hover, setHover] = useState(null);
  return (
    <ul className="mw-grid">
      {ITEMS.map(([kind, file, title, body], i) => (
        <li
          key={kind}
          className="m-card mw-card"
          style={{ "--i": i }}
          onPointerEnter={() => setHover(kind)}
          onPointerLeave={() => setHover(null)}
          onFocus={() => setHover(kind)}
          onBlur={() => setHover(null)}
          tabIndex={0}
        >
          <div className="window-bar">
            <i />
            <i />
            <i />
            <span>{file}</span>
          </div>
          <MethodViz kind={kind} hover={hover === kind} />
          <div className="mw-text">
            <strong>{title}</strong>
            <p>{body}</p>
          </div>
        </li>
      ))}
    </ul>
  );
}

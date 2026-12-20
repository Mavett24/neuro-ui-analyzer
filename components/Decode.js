"use client";

import { Fragment, useEffect, useRef } from "react";
import { track } from "../lib/scrollfx";

// A heading that decodes as it scrolls in: each letter starts as a dim pixel block, a lime cursor
// of two blocks runs left to right at the speed of the scroll, and the letters resolve behind it.
// Blocks sit on the real glyphs (the text is only made transparent), so nothing reflows. Screen
// readers get the plain text. It follows the scroll both ways: scrolling back up encodes the
// heading again, so it decodes again on the way down.

const EDGE = 2;

export default function Decode({ as: Tag = "h2", children, className = "", ...rest }) {
  const text = typeof children === "string" ? children : String(children ?? "");
  const ref = useRef(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const chars = [...el.querySelectorAll(".fx-c")];
    const n = chars.length;
    let shown = -1;
    const paint = (p) => {
      const k = Math.round(p * (n + EDGE));
      if (k === shown) return;
      shown = k;
      for (let i = 0; i < n; i++) chars[i].className = i < k - EDGE ? "fx-c" : i < k ? "fx-c e" : "fx-c h";
    };
    paint(0);
    return track(el, paint, { start: 0.94, span: 0.3 });
  }, [text]);

  const words = text.split(" ");
  return (
    <Tag ref={ref} className={`fx-decode ${className}`} {...rest}>
      <span className="sr-only">{text}</span>
      <span aria-hidden="true">
        {words.map((w, i) => (
          <Fragment key={i}>
            <span className="fx-w">
              {[...w].map((c, j) => (
                <span key={j} className="fx-c">
                  {c}
                </span>
              ))}
            </span>
            {i < words.length - 1 ? " " : ""}
          </Fragment>
        ))}
      </span>
    </Tag>
  );
}

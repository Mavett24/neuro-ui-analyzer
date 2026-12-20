"use client";

import { useReveal } from "./useSample";

// Entrance when a block scrolls into view, again every time it comes back. Children stagger through --i.
export default function Reveal({ as: Tag = "div", className = "", children, ...rest }) {
  const [ref, shown] = useReveal(undefined, true);
  return (
    <Tag ref={ref} className={`reveal ${shown ? "in" : ""} ${className}`} {...rest}>
      {children}
    </Tag>
  );
}

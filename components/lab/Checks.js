// Pass, warn or fail rows for the live quality checks.
export default function Checks({ checks }) {
  return (
    <ul className="lab-checks">
      {checks.map((c) => (
        <li key={c.id} className={c.status}>
          <span className="dot" aria-hidden="true" />
          <span className="label">{c.label}</span>
          <span className="value">
            {c.value}
            <span className="sr-only"> ({c.status})</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

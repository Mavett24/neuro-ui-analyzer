// The four method principles, each in a window that shows the real thing behind it: the data
// sources, an estimate with its working, two runs of the same image, and what leaves the browser.
// All values are the sample screenshot's real readings. Still at rest; hover only highlights.

const SOURCES = [
  ["Eye tracking", "MIT1003", "15 viewers, 1,003 photos, 3 s each"],
  ["Brain maps", "NeuroQuery", "13,459 papers, a map per function"],
  ["Cortex", "ICBM152", "81,924 surface vertices"],
  ["Regions", "AAL atlas", "116 named regions"],
];

const RUNS = [
  ["01", "73.3%", "37", "0.79"],
  ["02", "73.3%", "37", "0.79"],
];

const LOCAL = ["Gaze model", "Layout check", "Brain maps", "History"];

function Window({ file, title, body, children, i }) {
  return (
    <li className="m-card mw-card" style={{ "--i": i }}>
      <div className="window-bar">
        <i />
        <i />
        <i />
        <span>{file}</span>
      </div>
      <div className="mw-stage">{children}</div>
      <div className="mw-text">
        <strong>{title}</strong>
        <p>{body}</p>
      </div>
    </li>
  );
}

export default function MethodWindows() {
  return (
    <ul className="mw-grid">
      <Window
        i={0}
        file="sources.ref"
        title="Grounded in data"
        body="Eye-tracking recordings and 13,000 neuroimaging studies."
      >
        <dl className="mw-sources">
          {SOURCES.map(([k, name, detail]) => (
            <div key={k}>
              <dt className="mono">{k}</dt>
              <dd>
                <b>{name}</b>
                <span>{detail}</span>
              </dd>
            </div>
          ))}
        </dl>
      </Window>

      <Window i={1} file="estimate.log" title="Labelled as an estimate" body="The method sits under every number.">
        <div className="mw-estimate">
          <p className="mw-fn">Visual processing</p>
          <p className="mw-big">0.94</p>
          <p className="mw-unit mono">estimated demand, 0 to 1</p>
          <p className="mw-formula mono">
            <span>0.5</span> + 1.2 × <span title="RMS contrast">0.141</span> + <span title="Edge density">10.9</span> /
            40
          </p>
          <p className="mw-legend mono">contrast 0.141 · edges 10.9%</p>
        </div>
      </Window>

      <Window i={2} file="reading.hash" title="Repeatable" body="Same image, same reading. Compare versions fairly.">
        <p className="mw-hash mono">
          sha-256 <span>37aa…4fd7</span>
        </p>
        <table className="mw-runs mono">
          <thead>
            <tr>
              <th>run</th>
              <th>white space</th>
              <th>clutter</th>
              <th>balance</th>
            </tr>
          </thead>
          <tbody>
            {RUNS.map((r) => (
              <tr key={r[0]}>
                {r.map((v, j) => (
                  <td key={j}>{v}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mw-same mono">
          <i aria-hidden="true" />0 differences
        </p>
      </Window>

      <Window i={3} file="local.only" title="Private by default" body="Only the opt-in review leaves your device.">
        <div className="mw-local">
          <div className="mw-browser">
            <span className="mono">your browser</span>
            <ul>
              {LOCAL.map((x) => (
                <li key={x}>{x}</li>
              ))}
            </ul>
          </div>
          <div className="mw-out">
            <span className="mw-line" aria-hidden="true" />
            <div>
              <b>Deep review</b>
              <span className="mono">opt-in · Mistral (EU)</span>
            </div>
          </div>
        </div>
      </Window>
    </ul>
  );
}

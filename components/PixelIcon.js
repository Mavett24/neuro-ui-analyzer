// 5 by 5 pixel icons, drawn as a grid of cells. Used by the phone tab bars.
export const ICONS = {
  brain: [".###.", "#.#.#", "##.##", "#.#.#", ".###."],
  eye: [".....", ".###.", "#.#.#", ".###.", "....."],
  grid: ["##.##", "##.##", ".....", "##.##", "##.##"],
  plus: ["..#..", "..#..", "#####", "..#..", "..#.."],
  flow: ["#....", "##...", "###..", "##...", "#...."],
  doc: ["####.", ".....", "#####", ".....", "###.."],
  bars: ["....#", "..#.#", "..#.#", "#.#.#", "#.#.#"],
  arrow: ["..#..", "...#.", "#####", "...#.", "..#.."],
};

export default function PixelIcon({ rows }) {
  return (
    <span className="tab-icon" aria-hidden="true">
      {rows.flatMap((row, y) => row.split("").map((c, x) => <i key={`${x}${y}`} className={c === "#" ? "on" : ""} />))}
    </span>
  );
}

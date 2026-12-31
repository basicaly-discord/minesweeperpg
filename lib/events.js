"use strict";
// The weekly event: everyone gets the same boards and one try at each. The format changes every week.
const FORMATS = [
  { name: "Sprint Week", unit: "s", rule: "Five Intermediate boards. Fastest total time wins.", boards: Array(5).fill("intermediate") },
  { name: "Click Saver", unit: "clicks", rule: "Five Intermediate boards. Fewest total clicks wins; flags and chords count as clicks.", boards: Array(5).fill("intermediate") },
  { name: "Expert Gauntlet", unit: "s", rule: "Three Expert boards. Fastest total time wins.", boards: Array(3).fill("expert") },
  { name: "No Flags", unit: "s", noFlags: true, rule: "Five Intermediate boards with flags turned off. Fastest total time wins.", boards: Array(5).fill("intermediate") },
];
const number = (week) => Number(String(week).slice(1)); // week ids look like "w2974" and start Monday 00:00 UTC
const forWeek = (week) => FORMATS[number(week) % FORMATS.length];
const previous = (week) => "w" + (number(week) - 1);
const following = (week) => "w" + (number(week) + 1);
const ends = (week) => ((number(week) + 1) * 7 - 3) * 86400000;

// More boards cleared always ranks higher; the format's score settles it between equals.
function standings(week, users) {
  const { unit } = forWeek(week);
  const rows = users.map((u) => {
    const won = Object.values(u.event.boards).filter((b) => b.status === "Won"), sum = (k) => won.reduce((a, b) => a + b[k], 0);
    return { id: u.id, cleared: won.length, time: +sum("time").toFixed(2), score: unit === "clicks" ? sum("clicks") : +sum("time").toFixed(2) };
  }).filter((r) => r.cleared);
  const cmp = (a, b) => b.cleared - a.cleared || a.score - b.score || a.time - b.time;
  rows.sort(cmp);
  rows.forEach((r, i) => { r.place = i && cmp(rows[i - 1], r) === 0 ? rows[i - 1].place : i + 1; });
  return rows;
}
const prize = (place) => [{ gold: 30, gems: 3 }, { gold: 20, gems: 2 }, { gold: 12, gems: 1 }][place - 1] || { gold: 4, gems: 0 };
module.exports = { FORMATS, forWeek, previous, following, ends, standings, prize };

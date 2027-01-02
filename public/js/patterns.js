"use strict";
// The catalogue. Boards are drawn as rows: * hidden mine, . hidden safe square, o open, F flagged mine.
// The numbers and the answers are never typed here: the solver works them out.
const PATTERNS = [
  { id: "clear", name: "All clear", short: "Flags cover the number", level: 1, boards: [["ooo", "F.."]],
    idea: "If a number already has that many flags around it, every other hidden neighbour is safe.", look: "Find a number that is already satisfied." },
  { id: "count", name: "Full house", short: "Number equals hidden squares", level: 1, boards: [["ooooo", "o*o*o"]],
    idea: "If a number has exactly as many hidden neighbours as mines left, they are all mines.", look: "Count the hidden squares around one number." },
  { id: "11", name: "1-1", short: "Two 1s share a mine", level: 3, boards: [["ooooo", ".*..*"]],
    idea: "Two 1s side by side. If everything one of them touches, the other touches too, they share the same mine. The extra square is safe.", look: "Start at the 1 by the wall. Its mine is also the next 1's mine." },
  { id: "12", name: "1-2", short: "One more mine, one more square", level: 3, boards: [["ooo.", ".**."]],
    idea: "A 1 beside a 2. The 2 needs one more mine than the 1, and it has exactly one square the 1 cannot reach. That square is a mine.", look: "Look for the square only the 2 can touch." },
  { id: "121", name: "1-2-1", short: "Mines under the 1s", level: 4, boards: [["ooo", "*.*"]],
    idea: "1-2-1 along a wall of hidden squares: the mines sit under the two 1s and the middle is safe.", look: "It is the 1-2 pattern from both ends." },
  { id: "1221", name: "1-2-2-1", short: "Mines under the 2s", level: 4, boards: [["oooo", ".**."]],
    idea: "1-2-2-1: the mines sit under the two 2s and both ends are safe.", look: "Use 1-2 from the left, then from the right." },
  { id: "reduce", name: "Take away flags", short: "Patterns in disguise", level: 6, boards: [["ooooo", "F*.*."]],
    idea: "Subtract the mines you already know from each number. What is left is often a pattern you know: a 2 beside a flag reads like a 1.", look: "Lower every number by the flags it touches, then read it again." },
  { id: "overlap", name: "Shared squares", short: "Bigger numbers, same logic", level: 6, boards: [["oooo.", "***.."]],
    idea: "Compare two numbers. If one needs exactly as many extra mines as it has extra squares, those extra squares are all mines, and the other number's own squares are safe.", look: "Which squares do two neighbours not share?" },
  { id: "chain", name: "Put it together", short: "One answer opens the next", level: 8, boards: [["oooooo", ".**.*."]],
    idea: "Real boards are solved in steps. Every mine you prove lowers the numbers around it and unlocks the next one.", look: "Solve one end first, then take that mine away from its neighbours." },
];
const SKILLS = Object.fromEntries(PATTERNS.map((p) => [p.id, p.name]));
if (typeof module !== "undefined") module.exports = PATTERNS;

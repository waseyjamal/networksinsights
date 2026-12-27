# 0096. Charts and planners: shared drawing, tree layout and saved work

Status: Accepted
Date: 2026-12-25

## Context

The owner approved six tools as one pull request on 2026-12-25: Org Chart Maker, Family Tree Maker, Gantt Chart Maker, School Timetable Maker, Tournament Bracket Maker and Seating Chart Planner. They have much in common that no tool had before:

- Each draws a picture of any size out of boxes, lines and text, which has to look the same on the page, in a PNG and in a PDF.
- Each holds work that takes an evening or a month to make, so it has to be there the next day, move to another device, and survive a slip.
- Two of them draw trees, where boxes must never touch, whatever the family or the company looks like.

`pdf-marks` and `print-worker` (ADR 0092) draw pages from marks already, and `keeps` (ADR 0086) covers what a tool keeps between visits.

## Decision

1. **Shared, pure modules in the SDK**, and components in the design system:

   | Module | What it does | Used by |
   | --- | --- | --- |
   | `chart` | Boxes, lines and text as marks, colours that keep text readable, a title, and fitting a drawing to one page from A4 to A0 | All six |
   | `chart-worker` | The preview, the PNG and the PDF of the same marks, for a tool's `worker.ts` only | All six |
   | `tree-layout` | Places the boxes of a tree so that none touch | Org Chart Maker, Family Tree Maker |
   | `saved-work` | A versioned JSON file, its reading with checks, and undo | All six |

   In `@ui`: `ChartView` (a picture whose boxes can be chosen with a mouse, a finger or the arrow keys), `CellGrid` (a table whose cells can be chosen), `useSavedWork` with `SavedWorkBar`, and `useChartFiles`, `PaperFields` and `ChartButtons`. `ListInput` takes an `isHeading`, so a tool can name the headings it knows.
2. **No new dependency.** No chart, diagram, calendar or GEDCOM library: the layouts are a few hundred lines each, and each one is tested on many generated inputs. fontkit, pdf-lib and the Noto fonts reach six more tools under the rules of ADR 0092. Excel files are written with `xlsx-write` and `fflate` as before.
3. **Work is kept in the browser** through `keeps`, for all six, and only once the visitor changes something. A bar offers undo, redo, saving to a file, opening one, and deleting everything. What the browser kept and what a file holds are read by the same code: every field is checked for its kind and its limits, and one wrong value refuses the whole file. Two tabs with the same tool follow each other.
4. **One page.** A chart is fitted to one sheet, A4 to A0 or the American sizes. When the smallest text would be too small to read, the page says so. For many small sheets it points to Poster Printer.
5. **Org Chart Maker** names managers that are not in the list and people who manage each other in a circle; it never drops anyone in silence. Up to 500 people.
6. **Family Tree Maker** draws the tree around one person: ancestors, descendants, or both. Someone who belongs in two places, such as a common ancestor of cousins who married, is drawn twice and marked. Details of living people can be hidden in the drawing and in the GEDCOM file. It reads GEDCOM 5.5.1 and 7 and writes 5.5.1 in UTF-8. A file in the old ANSEL encoding with letters outside ASCII is refused with a message, since guessing would spoil names. Up to 1,000 people and 100 photos; photos are made smaller before they are kept.
7. **Gantt Chart Maker** moves a task that starts after another as soon as the earlier one ends, over weekends and holidays, and marks the critical path. Circles are refused when they are made. Up to 200 tasks over five years.
8. **School Timetable Maker** warns when a teacher or a room is in two places at once, and makes each teacher's and each room's timetable from the classes'. It does not make a timetable by itself: that is a hard search with rules that differ from school to school, and half an answer would be worse than none. Up to 40 classes, 12 periods and 7 days.
9. **Tournament Bracket Maker** keeps only the teams and the results; every match follows from them. A result remembers which two teams it was between, so correcting an early match never gives a later score to the wrong team. The draw is a Fisher-Yates shuffle over `crypto.getRandomValues`, without modulo bias. A round robin table goes by points, difference, points scored, then the matches among those level; teams still level share the place. Up to 64 teams in a knockout, 32 in double elimination, 20 in a round robin.
10. **Seating Chart Planner** seats people in the tool's own code: it tries sixty orders from a random seed and keeps the one that leaves the fewest without a seat and splits the fewest groups. It never breaks a rule by itself. Whoever finds no place is named, and so is every rule that seats given by hand do not keep. At classroom desks the desks around count as near. Up to 500 guests, 60 tables and 200 rules.

## Consequences

- A new tool that draws a chart starts from `chart` and `useSavedWork`, not from a copy.
- A change to `chart`, `tree-layout` or `saved-work` reaches six tools and runs the full test suite (ADR 0054).
- When the shape of saved work changes, its version goes up and the reader takes the older ones too: visitors have files.
- Browser storage can be cleared by the browser or the visitor. The bar offers a file for work that matters.
- WebKit on Windows, used only in local tests, has no OffscreenCanvas in workers. There the page says the picture cannot be shown, and the PDF is complete all the same.

## Revisit when

- People ask for a chart over many sheets directly, rather than through Poster Printer.
- Old ANSEL files turn out to be common among those who are refused.

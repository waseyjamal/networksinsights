# 0104. Answer sheets read by the camera, a quiz board and a scoreboard

Status: Accepted
Date: 2026-12-29
Amends: [ADR 0079](0079-camera-microphone-and-screen-for-named-tool-pages.md) and [ADR 0088](0088-timers-alarms-and-the-screen-wake-lock.md) (three more pages with a grant)

## Context

The owner approved three tools: Test Paper Checker, Quiz Board with Scores and Buzzer, and Live Scoreboard. The first reads answer sheets with the camera, which every page is denied. All three are used for a long time without a touch, while a device would turn its screen off. The quiz and the scoreboard are read from across a room, often from a projector, while one person holds the buttons.

**Reading a sheet.** Libraries for this start at several megabytes (OpenCV.js) and do far more than is needed. Our sheets are printed by our own page, so the places of everything on them are known once their corner marks are found. A trial on 96 made-up camera pictures, tilted, shadowed, blurred and with light pencil marks, found the sheet in 95 of them and read all 9,500 answers right, in 0.1 to 0.3 seconds each on the owner's laptop. The reader that was built from it read 66 more such pictures, some of a bent page, without a wrong answer. It also read sheets saved as PDF by the page itself, drawn on, tilted and shadowed in a browser. No real paper had been read when this was written.

## Decision

1. **The grants of this ADR:**

   | Tool | Page | Permissions |
   |---|---|---|
   | Test Paper Checker | `/test-paper-checker/` | `camera`, `screen-wake-lock` |
   | Quiz Board with Scores and Buzzer | `/quiz-board/` | `screen-wake-lock` |
   | Live Scoreboard | `/live-scoreboard/` | `screen-wake-lock` |

   The camera starts only after the visitor presses its button and the browser has asked them. Its pictures are read in a worker on the device and are never sent or kept: a picture of a sheet stays in the tab's memory, so that the teacher can look at a doubtful answer, and is gone when the tab closes. The screen is kept on only while the camera is on, or while the quiz or the scoreboard fills the screen or stands in a second window.
2. **The reader of answer sheets is our own code**, in the tool's folder. No image library. The sheets are printed with the libraries and fonts of the other tools that print (ADR 0092); this ADR adds no dependency. It reads only sheets that this page has printed: each carries a code that says how it is laid out, with a check, and a sheet of another layout is refused by name.
3. **A doubtful mark is never guessed.** A mark that is too light, or two marks on one question, is shown to the teacher with a picture of that line, and the sheet's score is called unfinished until they decide. With the camera, a sheet counts when two pictures in a row were read the same; when a few answers still waver after six pictures, it counts with those answers left to the teacher. A number that was already read asks which sheet to keep.
4. **What is kept** in the browser (ADR 0086): the tests with their keys, the class list and the answers read; the quiz and its scores; the match. All of it can be deleted on the page, and none of it is sent.
5. **A second window for a projector** is shared by the quiz and the scoreboard: `useSecondScreen` from `@ui/big-screen`, over a `BroadcastChannel`, which reaches only pages of our own origin in the same browser. The first window sends what to show. The quiz sends an answer only once it is shown to everyone. `BigScreen` from the same place fills the window or the screen. They are not in `@ui`, because every tool page downloads all of it: there they added 1.0 to 1.2 KB to each page and put Citation Generator over its limit.
6. **Buzzers are keys or places on a touch screen.** Buzzing in from the players' own phones needs a server between them, so the page says that it cannot. The quiz never uses the name of a television show.
7. **Rules of sports are starting values, not claims.** Every number can be changed on the page. Badminton starts with games to 15, the standard of the Badminton World Federation from 4 January 2027 ([bwfbadminton.com](https://bwfbadminton.com/news-single/2026/04/25/bwf-members-approve-3x15-scoring-system), read 2026-12-29), and offers 21.
8. **The first download of Test Paper Checker may be 43 KB gzip instead of 40** (ADR 0037), for this page only. It is the first tool with a raised first download. It was 44.2 KB at first, 43.5 KB after its reading, its class list and its files moved into the worker, and 42.5 KB after `@ui/big-screen` left `@ui` (point 5). What is left is the workspace of its four steps, on top of 27 KB of components that every tool page loads. It cannot be split with a dynamic `import()` in `ui.tsx`, because Vite would then share its preload helper with the search loader (ADR 0062).

   | | Limit before | Measured | Limit now |
   |---|---|---|---|
   | First download, `/test-paper-checker/` | 40 KB | 42.5 KB | 43 KB |

9. **The words for a camera that fails** are shared with Webcam Test in `@networksinsights/tool-sdk/camera`.

## Consequences

- Eleven pages have their own `Permissions-Policy`; `check:production` checks each one's live header.
- Changing the layout of the answer sheets makes sheets that are already printed unreadable. A new layout gets a new code, and the old one goes on being read.
- The tests of the reader use sheets drawn by the tests themselves. What a real phone and real paper do is checked by the owner's phone test.

## Revisit when

- Teachers need sheets from a scanner as PDF files, or sheets of other makers.
- A server exists that players' phones could buzz in through.

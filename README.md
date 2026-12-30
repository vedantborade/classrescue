# ClassRescue

[![CI](https://github.com/vedantborade/classrescue/actions/workflows/ci.yml/badge.svg)](https://github.com/vedantborade/classrescue/actions/workflows/ci.yml) [![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

> **Today’s timetable, repaired with proof.**

ClassRescue helps a college timetable coordinator respond to sudden teacher absences or room/lab outages under time pressure — without creating new clashes, while keeping earlier fixes intact, and generating ready-to-send student notices.

## Core Design

**AI reads, an exact solver decides, an independent validator checks, the coordinator approves.**

- The AI (Gemini via `@google/genai` Interactions API) only **extracts** structured disruptions (`resourceId`, `from`, `to`) or asks clarifying questions. It can never invent names or write to the timetable.
- If `GEMINI_API_KEY` is unset, times out (8s), rate-limits, or returns invalid output, `/api/parse` falls back to a deterministic offline rule parser and marks the badge **Offline parser**.
- `lib/engine/solve.ts` runs an exact backtracking search (pruned on first clash and prefix score) over affected sessions plus earlier-changed sessions using a strict 9-level objective hierarchy.
- `lib/engine/validate.ts` is completely independent: it imports **only** `types.ts` and checks the entire day from scratch on every render and before applying any plan.
- `lib/engine/notice.ts` builds student notices deterministically from applied changes (no AI), strictly under 300 characters per class, with Copy and WhatsApp share links.

## Architecture

```
message ─► POST /api/parse ─► Gemini (Interactions API, structured JSON)
                │  timeout / 429 / missing key / bad output ─► offline rule parser
                ▼
        zod: every resourceId must exist in data/today.json
                ▼
        lib/engine/solve()     ─► plan + proof cards + alternatives + rejected reasons
                ▼
        lib/engine/validate()  ─► independent full-day check (shares no logic with solve)
                ▼
        Coordinator approves (or overrides / declines moves) ─► event log ─► notices
```

```
data/today.json
lib/engine/{types,solve,validate,notice}.ts   # pure functions, no React, no network
lib/parse/{schema,offline,gemini}.ts
app/api/parse/route.ts
components/{ClassRescueApp,TimetablePanel,ProofCard,NoticeCard,StressTestPanel,BrandMark}.tsx
tests/{engine,offline}.test.ts
```

## Setup

### Requirements
- Node.js 20+ (LTS)

### Install & Run
```bash
npm install
cp .env.example .env.local
# Add your GEMINI_API_KEY in .env.local (optional — offline parser works without it)
npm run dev
```

### Environment Variables

| Variable | Required | Default | Purpose |
|---|---|---|---|
| `GEMINI_API_KEY` | Optional (falls back to offline parser if absent) | — | Server-side Gemini API key from Google AI Studio. Never prefix with `NEXT_PUBLIC_`. |
| `GEMINI_MODEL` | Optional | `gemini-3.8-flash` | Gemini model ID (fallback e.g. `gemini-3.5-flash-lite`). |

### Verification
```bash
npm test
npm run build
```

`npm test` runs all acceptance tests (1–12), a **1,000-sequence deterministic fuzz test** verifying validator invariants and uncovered maximality, a **renaming invariance test** proving zero hardcoding of names/rooms/IDs, and offline parser tests including Romanized Marathi.

## Judgment Calls & Assumptions

1. **Strict free list ("empty is not free"):** A new booking of a teacher or room in period `p` is allowed only if `p` is explicitly listed in its `free` array, undisrupted, and unoccupied. Keeping a session's own original teacher or room at its original period only requires that resource not to be disrupted. Vacated slots never become free.
2. **Later-only moves with coordinator approval:** Sessions may move only to a later period where their class has nothing else and both teacher and room pass the new-booking rule. Moves first state why the original slot fails and offer **Move** vs **Don't move (mark not covered)**.
3. **Cumulative repairs and earlier-fix stability:** Disruptions accumulate across the day. Criterion #2 counts moves relative to the current timetable (so keeping an already-moved valid class in place incurs zero move penalty and dropping a still-valid moved class to "not covered" never beats keeping it). Still-valid earlier fixes are only altered if doing so rescues another class (reduces `notCovered`).
4. **Subject expertise unknown:** The data has no teacher-subject qualification map, so every substitute displays an explicit warning asking the coordinator to confirm expertise.
5. **No database or login:** The brief asks for neither. Today's event log lives in React state mirrored to `localStorage` inside `try/catch`. Undo removes the last event; Reset clears the day.
6. **Exact solver scope:** Exact backtracking runs over affected plus earlier-changed sessions, which is sub-millisecond for one day's timetable. Scaling to a full college across weeks would add a database and swap a constraint solver (e.g. OR-Tools CP-SAT) behind `solve()`.
7. **Gemini request privacy & timeout:** Uses `store: false`, `thinking_level: 'low'` (the lowest level supported by `gemini-3.8-flash`; `minimal` is rejected by that model), an 8-second `AbortController` timeout, and never logs message contents or API keys.

## Known Limits

- Single day, single timetable (`data/today.json`) with no authentication or multi-user sync.
- Offline parser covers common English, Hindi/Hinglish, and Romanized Marathi phrasings; complex mixed-script phrasing works best with `GEMINI_API_KEY` enabled.
- Teacher subject expertise is not modeled in the input JSON.
- Do not enter real personal details when using a free Gemini API tier.

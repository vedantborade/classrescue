'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { BrandMark } from './BrandMark';
import { NoticeCard } from './NoticeCard';
import { ProofCard } from './ProofCard';
import { StressTestPanel } from './StressTestPanel';
import { TimetablePanel } from './TimetablePanel';
import { buildNotices } from '@/lib/engine/notice';
import {
  check,
  createBaseState,
  formatWindowRange,
  isModifiedFromBase,
  runStressTest,
  sameAssignment,
  solve,
  timeToMinutes,
} from '@/lib/engine/solve';
import type {
  Assignment,
  DayData,
  Disruption,
  Notice,
  Plan,
  SessionFix,
  SessionState,
  StressTestItem,
} from '@/lib/engine/types';
import { validate } from '@/lib/engine/validate';

const STORAGE_KEY = 'classrescue_events_v1';

const EXAMPLE_CHIPS = [
  'Patil sir is on leave after 11',
  'Lab 2 PCs are down today',
  'Lab 2 che PC aaj band aahet',
];

interface AppliedIncident {
  id: string;
  timestamp: string;
  message: string;
  understoodAs: string;
  parser: 'gemini' | 'offline';
  addedDisruptions: Disruption[];
  plan: Plan;
  appliedAssignments: SessionState;
  declinedMoveIds: string[];
  notices: Notice[];
  affectedCount: number;
}

interface PendingIncident {
  id: string;
  message: string;
  understoodAs: string;
  parser: 'gemini' | 'offline';
  addedDisruptions: Disruption[];
  plan: Plan;
  overrides: Record<string, { period: string; teacher: string; room: string }>;
  declinedMoveIds: string[];
}

interface ClarificationState {
  originalMessage: string;
  question: string;
  options: string[];
  understoodAs: string;
  parser: 'gemini' | 'offline';
}

interface FeedbackBanner {
  tone: 'info' | 'warning' | 'error';
  text: string;
  parser?: 'gemini' | 'offline';
}

function isDisruptionAlreadyCovered(
  candidate: Disruption,
  existing: Disruption[],
): boolean {
  const cf = timeToMinutes(candidate.from);
  const ct = timeToMinutes(candidate.to);
  return existing.some(
    (d) =>
      d.resourceId === candidate.resourceId &&
      timeToMinutes(d.from) <= cf &&
      timeToMinutes(d.to) >= ct,
  );
}

function makeId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function ClassRescueApp({ data }: { data: DayData }) {
  const [events, setEvents] = useState<AppliedIncident[]>([]);
  const [pending, setPending] = useState<PendingIncident | null>(null);
  const [clarification, setClarification] = useState<ClarificationState | null>(null);
  const [feedback, setFeedback] = useState<FeedbackBanner | null>(null);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [lastParser, setLastParser] = useState<'gemini' | 'offline' | null>(null);
  const [stressResults, setStressResults] = useState<StressTestItem[] | null>(null);
  const [storageWarning, setStorageWarning] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  const [dateLabel, setDateLabel] = useState('');
  const inputRef = useRef<HTMLTextAreaElement>(null);

  // Hydrate persisted event log safely inside try/catch
  useEffect(() => {
    setDateLabel(
      new Intl.DateTimeFormat('en-IN', {
        weekday: 'short',
        day: 'numeric',
        month: 'short',
      }).format(new Date()),
    );
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          setEvents(parsed as AppliedIncident[]);
        }
      }
    } catch {
      setStorageWarning(true);
    }
    setHydrated(true);
  }, []);

  // Persist event log safely whenever events change after hydration
  useEffect(() => {
    if (!hydrated) return;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(events));
    } catch {
      setStorageWarning(true);
    }
  }, [events, hydrated]);

  const baseState = useMemo(() => createBaseState(data), [data]);

  const currentState: SessionState = useMemo(() => {
    if (events.length === 0) return baseState;
    return events[events.length - 1].appliedAssignments;
  }, [events, baseState]);

  const currentDisruptions: Disruption[] = useMemo(
    () => events.flatMap((e) => e.addedDisruptions),
    [events],
  );

  // Previously modified session IDs (for "UPDATED" label on replacement notices)
  const modifiedSessionIds = useMemo(() => {
    const ids = new Set<string>();
    for (const base of data.sessions) {
      const cur = currentState[base.id];
      if (cur && isModifiedFromBase(cur, base)) {
        ids.add(base.id);
      }
    }
    return ids;
  }, [currentState, data]);

  // Independent full-day validator check (drives the header live pill)
  const allViolations = useMemo(
    () => validate(currentState, currentDisruptions, data),
    [currentState, currentDisruptions, data],
  );
  const clashOrRuleViolations = useMemo(
    () => allViolations.filter((v) => v.code !== 'NOT_COVERED'),
    [allViolations],
  );
  const notCoveredViolations = useMemo(
    () => allViolations.filter((v) => v.code === 'NOT_COVERED'),
    [allViolations],
  );

  // Compute pending effective assignments (incorporating any user override or declined move)
  const pendingEffectiveState: SessionState | null = useMemo(() => {
    if (!pending) return null;
    const next: SessionState = { ...pending.plan.assignments };
    const declineSet = new Set(pending.declinedMoveIds);
    for (const fix of pending.plan.fixes) {
      if (declineSet.has(fix.sessionId)) {
        next[fix.sessionId] = {
          ...fix.proposed,
          notCovered: true,
        };
      } else if (pending.overrides[fix.sessionId]) {
        const ov = pending.overrides[fix.sessionId];
        next[fix.sessionId] = {
          sessionId: fix.sessionId,
          period: ov.period,
          teacher: ov.teacher,
          room: ov.room,
          notCovered: false,
        };
      }
    }
    return next;
  }, [pending]);

  // Check if any pending override violates constraints (disables Apply!)
  const pendingBlockingViolations = useMemo(() => {
    if (!pending || !pendingEffectiveState) return [];
    const combinedDisruptions = [...currentDisruptions, ...pending.addedDisruptions];
    const errs: string[] = [];
    for (const [sid, ov] of Object.entries(pending.overrides)) {
      if (pending.declinedMoveIds.includes(sid)) continue;
      const base = data.sessions.find((s) => s.id === sid);
      if (!base) continue;
      const others: SessionState = {};
      for (const [k, v] of Object.entries(pendingEffectiveState)) {
        if (k !== sid) others[k] = v;
      }
      const res = check(base, ov, others, combinedDisruptions, data);
      for (const v of res) errs.push(v.message);
    }
    return errs;
  }, [pending, pendingEffectiveState, currentDisruptions, data]);

  const affectedPreviewIds = useMemo(() => {
    if (!pending) return new Set<string>();
    return new Set(pending.plan.affectedSessionIds);
  }, [pending]);

  const buildResourceSummary = (added: Disruption[]): string => {
    const names = new Map<string, string>([
      ...data.teachers.map((t) => [t.id, t.name] as [string, string]),
      ...data.rooms.map((r) => [r.id, r.name] as [string, string]),
    ]);
    return added
      .map((d) => `${names.get(d.resourceId) ?? d.resourceId} (${formatWindowRange(d.from, d.to)})`)
      .join(', ');
  };

  const submitMessage = async (rawMessage: string, isClarificationRetry = false) => {
    const msg = rawMessage.trim();
    if (!msg) {
      setFeedback({
        tone: 'error',
        text: 'Please describe what went wrong before checking impact.',
      });
      return;
    }
    if (msg.length > 500) {
      setFeedback({
        tone: 'error',
        text: 'Message is too long (maximum 500 characters).',
      });
      return;
    }

    setLoading(true);
    setFeedback(null);
    if (!isClarificationRetry) {
      setClarification(null);
    }

    try {
      const res = await fetch('/api/parse', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: msg }),
      });

      const payload = await res.json().catch(() => null);
      if (!res.ok || !payload) {
        setFeedback({
          tone: 'error',
          text: payload?.error ?? 'Could not parse that message. Please try again.',
        });
        return;
      }

      setLastParser(payload.parser === 'gemini' ? 'gemini' : 'offline');

      if (payload.kind === 'clarify') {
        setClarification({
          originalMessage: isClarificationRetry && clarification ? clarification.originalMessage : msg,
          question: payload.question ?? 'Could you clarify which teacher or room and what time?',
          options: Array.isArray(payload.options) ? payload.options.slice(0, 4) : [],
          understoodAs: payload.understoodAs ?? '',
          parser: payload.parser,
        });
        return;
      }

      if (payload.kind === 'unsupported' || !Array.isArray(payload.disruptions) || payload.disruptions.length === 0) {
        setClarification(null);
        setFeedback({
          tone: 'warning',
          text:
            payload.understoodAs ||
            'Could not identify a timetable disruption. Name a teacher or room and a time.',
          parser: payload.parser,
        });
        return;
      }

      setClarification(null);

      // Check for repeated disruptions
      const added: Disruption[] = payload.disruptions;
      const newOnes = added.filter((d) => !isDisruptionAlreadyCovered(d, currentDisruptions));
      if (newOnes.length === 0) {
        setFeedback({
          tone: 'info',
          text: `Already recorded: ${buildResourceSummary(added)} is already in today's disruption log.`,
          parser: payload.parser,
        });
        return;
      }

      const combinedDisruptions = [...currentDisruptions, ...newOnes];
      const plan = solve(currentState, combinedDisruptions, data);
      setStressResults(null); // stale stress test results after new plan

      if (plan.affectedSessionIds.length === 0 && plan.fixes.every((f) => !f.changedFromPrevious)) {
        // Record zero-impact event immediately so the disruption stays on file
        const zeroEvent: AppliedIncident = {
          id: makeId(),
          timestamp: new Date().toLocaleTimeString('en-IN', {
            hour: '2-digit',
            minute: '2-digit',
          }),
          message: msg,
          understoodAs: payload.understoodAs || buildResourceSummary(newOnes),
          parser: payload.parser,
          addedDisruptions: newOnes,
          plan,
          appliedAssignments: { ...currentState },
          declinedMoveIds: [],
          notices: [],
          affectedCount: 0,
        };
        setEvents((prev) => [...prev, zeroEvent]);
        setPending(null);
        setInput('');
        setFeedback({
          tone: 'info',
          text: `No classes affected by ${buildResourceSummary(newOnes)}. Logged for today.`,
          parser: payload.parser,
        });
        return;
      }

      setPending({
        id: makeId(),
        message: msg,
        understoodAs: payload.understoodAs || buildResourceSummary(newOnes),
        parser: payload.parser,
        addedDisruptions: newOnes,
        plan,
        overrides: {},
        declinedMoveIds: [],
      });
      setInput('');
    } catch {
      setFeedback({
        tone: 'error',
        text: 'Network error reaching the parser. Please try again.',
      });
    } finally {
      setLoading(false);
    }
  };

  const handleApplyPending = () => {
    if (!pending || !pendingEffectiveState || pendingBlockingViolations.length > 0) return;

    const combinedDisruptions = [...currentDisruptions, ...pending.addedDisruptions];
    // Independent sanity check with validate() before committing
    const checkErrors = validate(pendingEffectiveState, combinedDisruptions, data).filter(
      (v) => v.code !== 'NOT_COVERED',
    );
    if (checkErrors.length > 0) {
      setFeedback({
        tone: 'error',
        text: `Blocked by validator: ${checkErrors.map((e) => e.message).join(' ')}`,
      });
      return;
    }

    // Reconcile fix records with final overrides / declined moves so notices reflect what was applied
    const finalizedFixes: SessionFix[] = pending.plan.fixes.map((fix) => {
      const finalAssign: Assignment = pendingEffectiveState[fix.sessionId] ?? fix.proposed;
      return {
        ...fix,
        proposed: finalAssign,
        changedFromPrevious: !sameAssignment(fix.previous, finalAssign),
      };
    });

    const notices = buildNotices(
      finalizedFixes,
      pendingEffectiveState,
      modifiedSessionIds,
      data,
    );

    const committed: AppliedIncident = {
      id: pending.id,
      timestamp: new Date().toLocaleTimeString('en-IN', {
        hour: '2-digit',
        minute: '2-digit',
      }),
      message: pending.message,
      understoodAs: pending.understoodAs,
      parser: pending.parser,
      addedDisruptions: pending.addedDisruptions,
      plan: {
        ...pending.plan,
        assignments: pendingEffectiveState,
        fixes: finalizedFixes,
      },
      appliedAssignments: pendingEffectiveState,
      declinedMoveIds: pending.declinedMoveIds,
      notices,
      affectedCount: pending.plan.affectedSessionIds.length,
    };

    setEvents((prev) => [...prev, committed]);
    setPending(null);
    setStressResults(null);
    setFeedback(null);
  };

  const handleDiscardPending = () => {
    setPending(null);
    setFeedback(null);
  };

  const handleUndo = () => {
    if (pending) {
      setPending(null);
      return;
    }
    setEvents((prev) => prev.slice(0, -1));
    setStressResults(null);
    setFeedback(null);
  };

  const handleReset = () => {
    setEvents([]);
    setPending(null);
    setClarification(null);
    setFeedback(null);
    setStressResults(null);
    setInput('');
    setLastParser(null);
    try {
      window.localStorage.removeItem(STORAGE_KEY);
    } catch {
      setStorageWarning(true);
    }
  };

  const handleRunStressTest = () => {
    const results = runStressTest(currentState, currentDisruptions, data);
    setStressResults(results);
  };

  const handleClarificationPick = (option: string) => {
    if (!clarification) return;
    const combined = `${clarification.originalMessage} — ${option}`;
    setInput(combined);
    void submitMessage(combined, true);
  };

  const reversedEvents = useMemo(() => [...events].reverse(), [events]);

  return (
    <div className="min-h-screen bg-[#FAFAF9] text-[#0F172A]">
      {/* Header */}
      <header className="sticky top-0 z-20 border-b border-slate-200 bg-[#FAFAF9]/95 backdrop-blur-xs">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-3">
            <BrandMark className="h-9 w-9 shrink-0" />
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-lg font-bold tracking-tight text-[#0F172A]">
                  ClassRescue
                </h1>
                {dateLabel && (
                  <span className="hidden text-xs font-medium text-slate-500 sm:inline">
                    {dateLabel}
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-600">
                Today’s timetable, repaired with proof.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Parser badge */}
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold ${
                lastParser === 'gemini'
                  ? 'border-indigo-200 bg-indigo-50 text-[#4F46E5]'
                  : lastParser === 'offline'
                    ? 'border-amber-300 bg-amber-50 text-[#B45309]'
                    : 'border-slate-200 bg-white text-slate-600'
              }`}
              title={
                lastParser === 'gemini'
                  ? 'Parsed by Gemini API'
                  : lastParser === 'offline'
                    ? 'Parsed by deterministic offline parser'
                    : 'Uses Gemini API when configured, offline parser as fallback'
              }
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  lastParser === 'gemini'
                    ? 'bg-[#4F46E5]'
                    : lastParser === 'offline'
                      ? 'bg-[#B45309]'
                      : 'bg-slate-400'
                }`}
                aria-hidden="true"
              />
              {lastParser === 'gemini'
                ? 'Gemini'
                : lastParser === 'offline'
                  ? 'Offline parser'
                  : 'Parser ready'}
            </span>

            {/* Live validator pill */}
            <span
              aria-live="polite"
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold ${
                clashOrRuleViolations.length > 0
                  ? 'border-red-300 bg-red-50 text-[#DC2626]'
                  : notCoveredViolations.length > 0
                    ? 'border-amber-300 bg-amber-50 text-[#B45309]'
                    : 'border-green-200 bg-green-50 text-[#15803D]'
              }`}
            >
              <span aria-hidden="true">
                {clashOrRuleViolations.length > 0
                  ? '✕'
                  : notCoveredViolations.length > 0
                    ? '!'
                    : '✓'}
              </span>
              {clashOrRuleViolations.length > 0
                ? `Checked: ${clashOrRuleViolations.length} issue${clashOrRuleViolations.length > 1 ? 's' : ''}`
                : notCoveredViolations.length > 0
                  ? `Checked: 0 clashes · ${notCoveredViolations.length} not covered`
                  : 'Checked: 0 clashes'}
            </span>

            <button
              type="button"
              onClick={handleUndo}
              disabled={!pending && events.length === 0}
              className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-[#0F172A] transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
            >
              Undo
            </button>

            <button
              type="button"
              onClick={handleReset}
              disabled={!pending && events.length === 0 && !clarification}
              className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-[#0F172A] transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
            >
              Reset
            </button>
          </div>
        </div>
      </header>

      {/* Main layout */}
      <main className="mx-auto grid max-w-7xl grid-cols-1 gap-5 px-4 py-5 lg:grid-cols-12">
        {/* Left: timetable, who is free, stress test */}
        <div className="space-y-4 lg:col-span-7">
          {storageWarning && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-[#B45309]">
              Browser storage is unavailable — your session works normally until you refresh.
            </div>
          )}

          <TimetablePanel
            data={data}
            currentState={currentState}
            previewState={pendingEffectiveState}
            affectedIds={affectedPreviewIds}
            disruptions={currentDisruptions}
            previewDisruptions={pending?.addedDisruptions ?? []}
          />

          <StressTestPanel
            results={stressResults}
            onRun={handleRunStressTest}
            onClear={() => setStressResults(null)}
          />
        </div>

        {/* Right: input + clarification + incident log */}
        <div className="space-y-4 lg:col-span-5">
          <section
            aria-label="Report a disruption"
            className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs"
          >
            <label
              htmlFor="disruption-input"
              className="block text-sm font-semibold text-[#0F172A]"
            >
              What went wrong?
            </label>
            <p className="mt-0.5 text-xs text-slate-600">
              Type in English, Hindi, Marathi, or a mix. AI reads; deterministic rules decide.
            </p>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void submitMessage(input);
              }}
              className="mt-3 space-y-2.5"
            >
              <textarea
                ref={inputRef}
                id="disruption-input"
                rows={2}
                maxLength={500}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void submitMessage(input);
                  }
                }}
                placeholder='e.g. "Patil sir is on leave after 11"'
                className="block w-full resize-none rounded-xl border border-slate-300 bg-[#FAFAF9] px-3.5 py-2.5 text-sm text-[#0F172A] placeholder:text-slate-400 focus:border-[#4F46E5] focus:bg-white"
              />

              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] tabular-nums text-slate-400">
                  {input.length}/500
                </span>
                <button
                  type="submit"
                  disabled={loading}
                  className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[#4F46E5] px-5 text-sm font-semibold text-white transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {loading ? (
                    <>
                      <span
                        className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white"
                        aria-hidden="true"
                      />
                      Checking…
                    </>
                  ) : (
                    'Check impact'
                  )}
                </button>
              </div>
            </form>

            {/* Example chips */}
            <div className="mt-3">
              <div className="mb-1.5 text-[11px] font-medium text-slate-500">Try an example</div>
              <div className="flex flex-wrap gap-1.5">
                {EXAMPLE_CHIPS.map((example) => (
                  <button
                    key={example}
                    type="button"
                    disabled={loading}
                    onClick={() => {
                      setInput(example);
                      void submitMessage(example);
                    }}
                    className="min-h-[44px] rounded-lg border border-slate-200 bg-[#FAFAF9] px-3 text-left text-xs font-medium text-slate-700 transition hover:border-[#4F46E5] hover:bg-indigo-50 hover:text-[#4F46E5]"
                  >
                    {example}
                  </button>
                ))}
              </div>
            </div>

            {/* Feedback banner */}
            {feedback && (
              <div
                aria-live="polite"
                className={`mt-3 rounded-xl border px-3 py-2.5 text-xs ${
                  feedback.tone === 'error'
                    ? 'border-red-200 bg-red-50 text-[#DC2626]'
                    : feedback.tone === 'warning'
                      ? 'border-amber-200 bg-amber-50 text-[#B45309]'
                      : 'border-indigo-200 bg-indigo-50 text-[#0F172A]'
                }`}
              >
                <span className="font-medium">{feedback.text}</span>
                {feedback.parser === 'offline' && (
                  <span className="ml-2 inline-flex rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-[#B45309]">
                    Offline parser
                  </span>
                )}
              </div>
            )}

            {/* Clarification prompt */}
            {clarification && (
              <div
                aria-live="polite"
                className="mt-3 rounded-xl border border-indigo-200 bg-indigo-50/70 p-3.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="text-xs font-semibold text-[#4F46E5]">
                    Need clarification
                  </div>
                  <span
                    className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                      clarification.parser === 'gemini'
                        ? 'border-indigo-200 bg-white text-[#4F46E5]'
                        : 'border-amber-300 bg-amber-50 text-[#B45309]'
                    }`}
                  >
                    {clarification.parser === 'gemini' ? 'Gemini' : 'Offline parser'}
                  </span>
                </div>
                <p className="mt-1.5 text-sm font-medium text-[#0F172A]">
                  {clarification.question}
                </p>
                {clarification.options.length > 0 && (
                  <div className="mt-2.5 flex flex-wrap gap-2">
                    {clarification.options.map((opt) => (
                      <button
                        key={opt}
                        type="button"
                        disabled={loading}
                        onClick={() => handleClarificationPick(opt)}
                        className="min-h-[44px] rounded-lg border border-[#4F46E5] bg-white px-3.5 text-xs font-semibold text-[#4F46E5] transition hover:bg-[#4F46E5] hover:text-white"
                      >
                        {opt}
                      </button>
                    ))}
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => setClarification(null)}
                  className="mt-2 text-xs font-medium text-slate-500 hover:text-[#0F172A]"
                >
                  Dismiss
                </button>
              </div>
            )}
          </section>

          {/* Pending incident (review & approve) */}
          {pending && pendingEffectiveState && (
            <section
              aria-label="Proposed repair plan"
              aria-live="polite"
              className="rounded-2xl border-2 border-[#4F46E5]/40 bg-white p-4 shadow-sm"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <span className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-[#4F46E5]">
                    Pending approval
                  </span>
                  <h2 className="mt-1 text-sm font-semibold text-[#0F172A]">
                    “{pending.message}”
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-600">
                    Understood as: <strong>{pending.understoodAs}</strong>
                  </p>
                </div>
                <span
                  className={`shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${
                    pending.parser === 'gemini'
                      ? 'border-indigo-200 bg-indigo-50 text-[#4F46E5]'
                      : 'border-amber-300 bg-amber-50 text-[#B45309]'
                  }`}
                >
                  {pending.parser === 'gemini' ? 'Gemini' : 'Offline parser'}
                </span>
              </div>

              <div className="mt-3 text-xs text-slate-600">
                Affected classes:{' '}
                <strong className="text-[#DC2626]">
                  {pending.plan.affectedSessionIds
                    .map((id) => {
                      const s = data.sessions.find((x) => x.id === id);
                      return s ? `${s.class} ${s.subject}` : id;
                    })
                    .join(', ') || 'None'}
                </strong>
              </div>

              <div className="mt-3 space-y-3">
                {pending.plan.fixes.map((fix) => {
                  const others: SessionState = {};
                  for (const [k, v] of Object.entries(pendingEffectiveState)) {
                    if (k !== fix.sessionId) others[k] = v;
                  }
                  return (
                    <ProofCard
                      key={fix.sessionId}
                      fix={fix}
                      data={data}
                      disruptions={[...currentDisruptions, ...pending.addedDisruptions]}
                      othersState={others}
                      isPending={true}
                      overrideValue={pending.overrides[fix.sessionId]}
                      isDeclined={pending.declinedMoveIds.includes(fix.sessionId)}
                      onOverrideChange={(val) => {
                        setPending((prev) => {
                          if (!prev) return null;
                          const nextOv = { ...prev.overrides };
                          if (val === null) {
                            delete nextOv[fix.sessionId];
                          } else {
                            nextOv[fix.sessionId] = val;
                          }
                          return { ...prev, overrides: nextOv };
                        });
                      }}
                      onToggleDeclineMove={(decline) => {
                        setPending((prev) => {
                          if (!prev) return null;
                          const set = new Set(prev.declinedMoveIds);
                          if (decline) {
                            set.add(fix.sessionId);
                          } else {
                            set.delete(fix.sessionId);
                          }
                          return { ...prev, declinedMoveIds: [...set] };
                        });
                      }}
                    />
                  );
                })}
              </div>

              {pendingBlockingViolations.length > 0 && (
                <div className="mt-3 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-[#DC2626]">
                  Resolve the blocked override above before applying.
                </div>
              )}

              <div className="mt-4 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={handleApplyPending}
                  disabled={pendingBlockingViolations.length > 0}
                  className="min-h-[44px] flex-1 rounded-xl bg-[#0F172A] px-4 text-sm font-semibold text-white transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Apply repair
                </button>
                <button
                  type="button"
                  onClick={handleDiscardPending}
                  className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"
                >
                  Discard
                </button>
              </div>
            </section>
          )}

          {/* Incident log, newest first */}
          <section aria-label="Incident log" className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-[#0F172A]">
                Incident log ({events.length})
              </h2>
            </div>

            {events.length === 0 && !pending && (
              <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-6 text-center">
                <p className="text-sm font-medium text-[#0F172A]">No disruptions yet</p>
                <p className="mt-1 text-xs text-slate-500">
                  Report a teacher absence or room issue above to preview a verified fix.
                </p>
              </div>
            )}

            {reversedEvents.map((ev, revIdx) => {
              const cumDisruptions = events
                .slice(0, events.length - revIdx)
                .flatMap((e) => e.addedDisruptions);
              return (
                <article
                  key={ev.id}
                  className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs space-y-3"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="text-xs text-slate-500">
                        Applied · {ev.timestamp}
                      </div>
                      <h3 className="mt-0.5 text-sm font-semibold text-[#0F172A]">
                        “{ev.message}”
                      </h3>
                      <p className="mt-0.5 text-xs text-slate-600">
                        Understood as: <strong>{ev.understoodAs}</strong>
                      </p>
                    </div>
                    <span
                      className={`shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${
                        ev.parser === 'gemini'
                          ? 'border-indigo-200 bg-indigo-50 text-[#4F46E5]'
                          : 'border-amber-300 bg-amber-50 text-[#B45309]'
                      }`}
                    >
                      {ev.parser === 'gemini' ? 'Gemini' : 'Offline parser'}
                    </span>
                  </div>

                  {ev.affectedCount === 0 && ev.plan.fixes.every((f) => !f.changedFromPrevious) ? (
                    <div className="rounded-xl border border-slate-200 bg-[#FAFAF9] px-3 py-2 text-xs text-slate-600">
                      ✓ No classes affected. Recorded in today’s disruption log.
                    </div>
                  ) : (
                    <>
                      <div className="space-y-2.5">
                        {ev.plan.fixes.map((fix) => {
                          const others: SessionState = {};
                          for (const [k, v] of Object.entries(ev.appliedAssignments)) {
                            if (k !== fix.sessionId) others[k] = v;
                          }
                          return (
                            <ProofCard
                              key={fix.sessionId}
                              fix={fix}
                              data={data}
                              disruptions={cumDisruptions}
                              othersState={others}
                              isPending={false}
                              isDeclined={ev.declinedMoveIds.includes(fix.sessionId)}
                            />
                          );
                        })}
                      </div>

                      {ev.notices.length > 0 && (
                        <div className="space-y-2 pt-1">
                          {ev.notices.map((notice) => (
                            <NoticeCard key={`${ev.id}-${notice.className}`} notice={notice} />
                          ))}
                        </div>
                      )}
                    </>
                  )}
                </article>
              );
            })}
          </section>
        </div>
      </main>

      <footer className="mx-auto max-w-7xl px-4 pb-6 pt-2 text-center text-[11px] text-slate-500">
        ClassRescue · AI only parses messages. Deterministic solver decides; independent validator verifies. Do not enter real personal details.
      </footer>
    </div>
  );
}

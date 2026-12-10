"use client";

import { useId, useRef, useState } from "react";
import { EncounterTracker } from "@/components/EncounterTracker";
import { FixScreen } from "@/components/FixScreen";
import { MonsterLoader } from "@/components/MonsterLoader";
import { PartyPicker } from "@/components/PartyPicker";
import { PartyRoster } from "@/components/PartyRoster";
import { RecommendationCard } from "@/components/RecommendationCard";
import { ReviewScreen } from "@/components/ReviewScreen";
import { SituationForm } from "@/components/SituationForm";
import { TrackerSidebar } from "@/components/TrackerSidebar";
import { TurnLog } from "@/components/TurnLog";
import { Panel } from "@/components/ui";
import { type BlockedRecommendation, type DecideRequest, DecideResponseSchema, type Recommendation } from "@/lib/decide/types";
import { type RechargeRoll, createTracker, duplicate, startTurn, syncSituation, turnTaken } from "@/lib/encounter/state";
import type { Player, Situation, Tracker } from "@/lib/encounter/types";
import { errorText, log } from "@/lib/log";
import { extractAbilities, type ReviewDraft } from "@/lib/monster/extract";
import type { NormalizeResult } from "@/lib/monster/normalize";
import type { ReviewedMonster } from "@/lib/monster/types";
import { useTrackers } from "./useTrackers";

type LoadFlow =
  | { step: "load" }
  | { step: "fix"; result: NormalizeResult }
  | { step: "review"; draft: ReviewDraft; result: NormalizeResult }
  | { step: "party"; reviewed: ReviewedMonster; result: NormalizeResult };

/** Which decision model answered, how long it took and what it used, for the debug footer. */
interface DecisionModelMeta {
  readonly model: string;
  readonly latencyMs: number;
  readonly usage?: Readonly<Record<string, number>>;
}

/** What `/api/decide` gave back. `failed` (an error answer or no answer at all) means the DM picks by hand. */
type DecideOutcome =
  | { readonly kind: "recommended"; readonly recommendation: Recommendation; readonly meta: DecisionModelMeta }
  | { readonly kind: "blocked"; readonly recommendation: BlockedRecommendation }
  | { readonly kind: "failed"; readonly message: string };

/** One Recommend press: the tracker and situation it was decided on, and the answer once it arrives. */
interface Decision {
  readonly trackerId: string;
  readonly situation: Situation;
  readonly outcome: DecideOutcome | null;
}

/** The last Start turn press, kept so its rolls show until the tracker or round changes. */
interface TurnStart {
  readonly trackerId: string;
  readonly round: number;
  readonly rolls: readonly RechargeRoll[];
}

const UNEXPECTED_ANSWER = "The server's answer wasn't in the expected shape.";

async function requestDecision(tracker: Tracker, situation: Situation): Promise<DecideOutcome> {
  const { reviewed, state, settings, roster, log: turns } = tracker;
  const body: DecideRequest = { tracker: { reviewed, state, settings, roster, log: turns }, situation };
  let json: unknown;
  try {
    const response = await fetch("/api/decide", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    json = await response.json();
  } catch (e) {
    log.error("decide.request_failed", { error: errorText(e) });
    return { kind: "failed", message: `Couldn't get a recommendation from the server: ${errorText(e)}` };
  }
  const parsed = DecideResponseSchema.safeParse(json);
  if (!parsed.success) {
    log.error("decide.response_invalid", { issues: parsed.error.issues.length, paths: parsed.error.issues.map((i) => i.path.join(".")).join(",") });
    return { kind: "failed", message: UNEXPECTED_ANSWER };
  }
  const answer = parsed.data;
  if (!answer.ok) {
    log.warn("decide.error_answer", { kind: answer.error.kind });
    return { kind: "failed", message: answer.error.message };
  }
  if ("blocked" in answer.recommendation) return { kind: "blocked", recommendation: answer.recommendation };
  // The schema pairs a full recommendation with the model's meta, but zod's union doesn't tie the two
  // fields together for TypeScript, so the meta is narrowed on its own.
  if (!("latencyMs" in answer.meta)) {
    log.error("decide.response_invalid", { reason: "recommendation without model meta" });
    return { kind: "failed", message: UNEXPECTED_ANSWER };
  }
  return { kind: "recommended", recommendation: answer.recommendation, meta: answer.meta };
}

export default function Home() {
  const { loaded, trackers, selected, select, upsert, remove, groups, saveGroup, deleteGroup, storageWarning, dismissWarning } = useTrackers();
  const [flow, setFlow] = useState<LoadFlow | null>(null);
  // The tracker drawer below the xl breakpoint; from xl up the sidebar is always shown.
  const [drawerOpen, setDrawerOpen] = useState(false);
  // From xl up the DM can hide the sidebar column, so the monster, players and battlefield get its width.
  const [sidebarHidden, setSidebarHidden] = useState(false);
  const sidebarId = useId();
  const [decision, setDecision] = useState<Decision | null>(null);
  // Only the latest Recommend press may set the decision; an older answer that arrives late is dropped.
  const latestRequest = useRef(0);
  const [turnStart, setTurnStart] = useState<TurnStart | null>(null);
  const loading = flow !== null || (loaded && trackers.length === 0);
  // The selected tracker has no players, so its turn planner is locked and the Party panel is where to start.
  const partyEmpty = !loading && selected !== null && selected.roster.length === 0;
  const partyHintId = useId();
  const current: LoadFlow = flow ?? { step: "load" };
  const shown = decision !== null && decision.trackerId === selected?.id ? decision : null;

  function startTracker(reviewed: ReviewedMonster, roster: readonly Player[]) {
    const tracker = createTracker(reviewed, crypto.randomUUID(), new Date().toISOString(), roster);
    upsert(tracker);
    select(tracker.id);
    setFlow(null);
  }

  /** Back from the party step to the review, keeping the DM's review edits. */
  function backToReview(reviewed: ReviewedMonster, result: NormalizeResult) {
    const { confirmedAt: _confirmedAt, ...draft } = reviewed;
    setFlow({ step: "review", draft, result });
  }

  function onSelected(id: string) {
    setFlow(null);
    select(id);
  }

  function onDuplicated(tracker: Tracker) {
    const copy = duplicate(tracker, trackers.map((t) => t.name), crypto.randomUUID(), new Date().toISOString());
    upsert(copy);
    onSelected(copy.id);
  }

  async function recommend(tracker: Tracker, situation: Situation) {
    const request = ++latestRequest.current;
    setDecision({ trackerId: tracker.id, situation, outcome: null });
    const outcome = await requestDecision(tracker, situation);
    if (request !== latestRequest.current) return;
    setDecision({ trackerId: tracker.id, situation, outcome });
  }

  /** Drops the shown recommendation, and any answer still on its way. */
  function clearDecision() {
    latestRequest.current++;
    setDecision(null);
  }

  function onApplied(next: Tracker) {
    upsert(next);
    clearDecision();
  }

  /** Start turn, from the monster panel or the Battlefield panel. The recommendation on screen was for the last turn. */
  function onStartTurn(tracker: Tracker) {
    const result = startTurn(tracker, Math.random);
    setTurnStart({ trackerId: result.tracker.id, round: result.tracker.state.round, rolls: result.rolls });
    upsert(result.tracker);
    clearDecision();
  }

  // The recommendation and the turn log, under the Battlefield panel in the last column.
  const outcomePanels = (
    <>
      {selected && shown?.outcome ? (
        <>
          {shown.outcome.kind === "failed" && (
            <p role="alert" className="rounded bg-red-50 p-2 text-sm text-red-800">
              {shown.outcome.message}
            </p>
          )}
          <RecommendationCard
            tracker={selected}
            situation={shown.situation}
            recommendation={shown.outcome.kind === "failed" ? null : shown.outcome.recommendation}
            onApply={onApplied}
          />
        </>
      ) : (
        <Panel title="Recommendation" accent="recommendation">
          <p className="text-sm text-stone-500">
            {shown
              ? "Recommending…"
              : !selected
                ? "Select a tracker."
                : turnTaken(selected)
                  ? `Round ${selected.state.round}'s turn is applied. Record its result in the turn log.`
                  : "Fill in the situation and press Recommend."}
          </p>
        </Panel>
      )}
      {selected && <TurnLog tracker={selected} onChange={upsert} />}
    </>
  );

  return (
    <div className="flex min-h-screen flex-col">
      <header className="flex items-center justify-between bg-linear-to-r from-rose-700 via-violet-700 to-blue-700 px-4 py-3 text-white shadow">
        <h1 className="text-lg font-bold tracking-wide">Monster Turn Advisor</h1>
        {/* With an empty party it's ringed, with a dot, since below xl the Party panel is in the drawer it opens. */}
        <button
          type="button"
          className={`inline-flex min-h-11 items-center gap-2 rounded-md border border-white/60 px-3 text-sm font-semibold hover:bg-white/10 xl:hidden ${partyEmpty ? "ring-2 ring-white ring-offset-2 ring-offset-blue-700" : ""}`}
          aria-expanded={drawerOpen}
          aria-controls={sidebarId}
          aria-describedby={partyEmpty ? partyHintId : undefined}
          onClick={() => setDrawerOpen((open) => !open)}
        >
          Trackers
          {partyEmpty && <span aria-hidden="true" className="size-2 rounded-full bg-amber-400" />}
        </button>
        {partyEmpty && (
          <span id={partyHintId} className="sr-only">
            The party has no players yet. Add them in the Party panel.
          </span>
        )}
      </header>

      {storageWarning && (
        <div role="alert" className="flex items-start justify-between gap-4 bg-amber-100 px-4 py-2 text-sm text-amber-900">
          <span>{storageWarning}</span>
          <button className="min-h-11 px-2 underline" onClick={dismissWarning}>
            Dismiss
          </button>
        </div>
      )}

      {/*
        Below xl the sidebar is a drawer outside the grid's flow, so the content columns get the full width.
        On md the monster spans both rows on the left and the players and battlefield columns stack on the
        right; the second row takes the leftover height, so the battlefield sits right under the players.
      */}
      <div className={`relative grid flex-1 grid-cols-1 gap-4 p-4 md:grid-cols-2 md:grid-rows-[auto_1fr] xl:grid-rows-none ${sidebarHidden ? "xl:grid-cols-3" : "xl:grid-cols-[14rem_1fr_1fr_1fr]"}`}>
        <TrackerSidebar
          id={sidebarId}
          open={drawerOpen}
          onClose={() => setDrawerOpen(false)}
          hidden={sidebarHidden}
          onToggleHidden={() => setSidebarHidden((isHidden) => !isHidden)}
          loaded={loaded}
          trackers={trackers}
          selectedId={flow ? null : (selected?.id ?? null)}
          onSelect={onSelected}
          onAdd={() => setFlow({ step: "load" })}
          onDuplicate={onDuplicated}
          onDelete={remove}
        >
          {/* Keyed by tracker, so a player left open for editing closes on a switch. */}
          {!loading && selected && (
            <PartyRoster
              key={selected.id}
              monsterName={selected.name}
              roster={selected.roster}
              onChange={(roster) => upsert({ ...selected, roster, situation: syncSituation(selected.situation, roster) })}
              groups={groups}
              onSaveGroup={(name) => saveGroup(name, selected.roster)}
            />
          )}
        </TrackerSidebar>

        {loaded && loading ? (
          <div className="md:col-span-2 xl:col-span-3">
            {current.step === "load" && (
              <MonsterLoader
                onLoaded={(result) => setFlow({ step: "fix", result })}
                onCancel={trackers.length > 0 ? () => setFlow(null) : undefined}
              />
            )}
            {current.step === "fix" && (
              <FixScreen
                result={current.result}
                onChange={(result) => setFlow({ step: "fix", result })}
                onContinue={(monster) => setFlow({ step: "review", draft: extractAbilities(monster), result: current.result })}
                onCancel={() => setFlow(trackers.length > 0 ? null : { step: "load" })}
              />
            )}
            {current.step === "review" && (
              <ReviewScreen
                draft={current.draft}
                onConfirm={(reviewed) => setFlow({ step: "party", reviewed, result: current.result })}
                onBack={() => setFlow({ step: "fix", result: current.result })}
              />
            )}
            {current.step === "party" && (
              // `selected` is still the tracker that was selected when Add monster was pressed: the load flow never changes it.
              <PartyPicker
                monsterName={current.reviewed.monster.body.CharacterName}
                sameAs={selected && { name: selected.name, roster: selected.roster }}
                groups={groups}
                onDeleteGroup={deleteGroup}
                onStart={(roster) => startTracker(current.reviewed, roster)}
                onBack={() => backToReview(current.reviewed, current.result)}
              />
            )}
          </div>
        ) : (
          <>
            <div className="min-w-0 space-y-4 md:row-span-2 xl:row-span-1">
              {selected ? (
                <EncounterTracker
                  tracker={selected}
                  onChange={upsert}
                  rolls={turnStart?.trackerId === selected.id && turnStart.round === selected.state.round ? turnStart.rolls : null}
                  onStartTurn={() => onStartTurn(selected)}
                />
              ) : (
                <Panel title="Monster" accent="monster">
                  <p className="text-sm text-stone-500">Select a tracker.</p>
                </Panel>
              )}
            </div>

            {selected ? (
              <SituationForm
                roster={selected.roster}
                situation={selected.situation}
                onChange={(situation) => upsert({ ...selected, situation })}
                onRecommend={(situation) => void recommend(selected, situation)}
                pending={shown !== null && shown.outcome === null}
                appliedRound={turnTaken(selected) ? selected.state.round : null}
                onStartTurn={() => onStartTurn(selected)}
              >
                {outcomePanels}
              </SituationForm>
            ) : (
              <>
                <div className="min-w-0">
                  <Panel title="Players this turn" accent="party">
                    <p className="text-sm text-stone-500">Select a tracker.</p>
                  </Panel>
                </div>
                <div className="min-w-0 space-y-4">{outcomePanels}</div>
              </>
            )}
          </>
        )}
      </div>

      {shown?.outcome?.kind === "recommended" && (
        <footer aria-label="Debug" className="border-t border-stone-200 bg-white px-4 py-2 text-xs text-stone-500">
          {debugLine(shown.outcome.meta)}
        </footer>
      )}
    </div>
  );
}

function debugLine({ model, latencyMs, usage }: DecisionModelMeta): string {
  const used = usage ? Object.entries(usage).map(([name, count]) => `${name} ${count}`) : [];
  return [`Model ${model}`, `${latencyMs} ms`, used.length > 0 ? `usage: ${used.join(", ")}` : "no usage reported"].join(" · ");
}

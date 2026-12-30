import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { normalizeState } from "../assets/js/store.js";
import { dailyChecklist, startDailySession, startSession, finishSession, toggleDaily, plankSeconds, PLANK_ID } from "../assets/js/session.js";
import { planStatus, suggestNextSession } from "../assets/js/plan.js";
import { mergeHistory, countSessionsInMonth } from "../assets/js/history.js";
import { renderToday } from "../assets/js/views/today.js";
import { renderLog } from "../assets/js/views/log.js";
import { renderRun } from "../assets/js/views/run.js";
import { todayString } from "../assets/js/format.js";

const plan = JSON.parse(readFileSync(new URL("../plans/current.json", import.meta.url), "utf8"));
const today = todayString();
const app = (state, date = today) => ({ state, today: () => date, ui: { clearingDaily: new Set() } });
const create = () => normalizeState({ plan });

test("計画の前・期間中・終了後でも、今日に日課の行とプランクが並ぶ", () => {
  const state = create();
  const count = plan.dailyTaskTemplate.length;
  assert.ok(count > 0);
  assert.equal(planStatus(plan, "2099-01-01"), "ended");
  for (const day of ["2000-01-01", plan.startDate, "2099-01-01"]) {
    const html = renderToday(app(state, day));
    assert.equal(html.match(/class="daily-row /g).length, count);
    assert.match(html, /data-action="plank-start"/);
    assert.ok(html.indexOf("daily-list") < html.indexOf("session-preview"));
  }
  assert.equal(state.activeSession, null);
  assert.equal(startDailySession(normalizeState({})), null);
});

test("日課だけの保存はメインを進めず、過去の記録も消さない", () => {
  const state = create();
  const first = startSession(state, plan.sessions[0].sessionPlanId);
  assert.equal(startDailySession(state), null);
  assert.equal(state.activeSession, first);
  first.exercises[0].sets[0].completed = true;
  const main = finishSession(state);
  const snapshot = JSON.stringify(main);
  const next = suggestNextSession(plan, state.history);
  const daily = startDailySession(state);
  assert.equal(startSession(state, plan.sessions[1].sessionPlanId), null);
  assert.equal(daily.executionMode, "daily_only");
  assert.deepEqual(daily.exercises, []);
  assert.equal(finishSession(state), null);
  toggleDaily(daily, 0);
  const saved = finishSession(state);
  assert.equal(suggestNextSession(plan, state.history), next);
  assert.equal(JSON.stringify(main), snapshot);
  assert.notEqual(main.sessionId, saved.sessionId);
  assert.equal(mergeHistory(state.history, state.history).sessions.length, 2);
});

test("一部を保存・再開後も同じ日課を二重に数えず、翌日はリセットする", () => {
  let state = create();
  const first = startDailySession(state);
  toggleDaily(first, 0);
  state = normalizeState(JSON.parse(JSON.stringify(state)));
  assert.match(renderRun(app(state)), /終えて保存/);
  const morning = finishSession(state);
  assert.match(renderLog(app(state)), /これまでの日/);
  assert.ok(renderLog(app(state)).includes(morning.dailyTasks[0].name));
  assert.doesNotMatch(renderLog(app(state)), /まだ記録がありません/);
  const later = startDailySession(state);
  assert.equal(later.dailyTasks[0].saved, true);
  assert.equal(toggleDaily(later, 0), false);
  assert.equal(finishSession(state), null);
  toggleDaily(later, 2);
  const saved = finishSession(state);
  assert.equal(saved.dailyTasks.some((task) => task.taskId === morning.dailyTasks[0].taskId), false);
  assert.equal(dailyChecklist(state, today).filter((t) => t.completed).length, 2);
  assert.equal(dailyChecklist(state, "2099-12-31").some((t) => t.completed), false);
  assert.equal(countSessionsInMonth(state.history, today), 1);
  const main = startSession(state, plan.sessions[0].sessionPlanId);
  assert.equal(main.dailyTasks.filter((t) => t.saved).length, 2);
  main.exercises[0].sets[0].completed = true;
  assert.equal(finishSession(state).dailyTasks.some((t) => t.saved || t.completed), false);
});

test("プランクはメインと日課で記録を共有し、計画の期限に関係なく続く", () => {
  const state = create();
  const main = startSession(state, plan.sessions[0].sessionPlanId);
  const plank = main.dailyTasks.find((t) => t.taskId === PLANK_ID);
  assert.equal(plankSeconds(state.history), 120);
  Object.assign(plank, { completed: true, seconds: 120 });
  finishSession(state);
  const session = startDailySession(state);
  assert.equal(session.dailyTasks.find((t) => t.taskId === PLANK_ID).saved, true);
  toggleDaily(session, 0);
  finishSession(state);
  assert.equal(plankSeconds(state.history), 121);
  const repeat = startDailySession(state, today, true);
  assert.ok(repeat.dailyTasks.every((t) => !t.saved && !t.completed));
  Object.assign(repeat.dailyTasks.find((t) => t.taskId === PLANK_ID), { completed: true, seconds: 121 });
  finishSession(state);
  assert.equal(plankSeconds(state.history), 122);
  assert.match(renderLog(app(state)), /プランク 2:01/);
});

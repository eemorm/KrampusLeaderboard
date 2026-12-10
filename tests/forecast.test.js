import test from "node:test";
import assert from "node:assert/strict";
import {forecastTeams, formatWinChance} from "../js/forecast.js";

test("waits for essay data and supports the older public view", () => {
  assert.deepEqual(forecastTeams([{team_name: "A", overall_score: 25}]), []);
  assert.deepEqual(forecastTeams([{team_name: "A", projected_score: null, score_uncertainty: null}]), []);
});

test("updates the projected order and win chances when the scores change", () => {
  const teams = [
    {team_name: "A", projected_score: "175", score_uncertainty: "40"},
    {team_name: "B", projected_score: "220", score_uncertainty: "40"}
  ];
  const before = forecastTeams(teams);
  assert.equal(before[0].teamName, "B");
  assert.ok(before[0].winChance > 0.7 && before[0].winChance < 1);
  assert.ok(Math.abs(before[0].winChance + before[1].winChance - 1) < 1e-9);
  assert.deepEqual(forecastTeams([...teams].reverse()), before);

  teams[0].projected_score = "260";
  const after = forecastTeams(teams);
  assert.equal(after[0].teamName, "A");
  assert.equal(after[0].projectedScore, 260);
  assert.ok(after[0].winChance > before[1].winChance);
});

test("settled scores award all win credit to first place and split ties", () => {
  const teams = [
    {team_name: "A", projected_score: 210, score_uncertainty: 0},
    {team_name: "B", projected_score: 210, score_uncertainty: 0},
    {team_name: "C", projected_score: 209, score_uncertainty: 0}
  ];
  assert.deepEqual(forecastTeams(teams).map(team => team.winChance), [0.5, 0.5, 0]);
  teams[0].projected_score++;
  assert.deepEqual(forecastTeams(teams).map(team => team.winChance), [1, 0, 0]);
});

test("distinguishes a win chance below the display threshold from a settled loss", () => {
  const teams = forecastTeams([
    {team_name: "A", projected_score: 250, score_uncertainty: 0},
    {team_name: "B", projected_score: 175, score_uncertainty: 10},
    {team_name: "C", projected_score: 170, score_uncertainty: 0}
  ]);
  assert.equal(teams[1].winChance, 0);
  assert.equal(formatWinChance(teams[1].winChance, teams[1].canWin), "<0.1%");
  assert.equal(formatWinChance(teams[2].winChance, teams[2].canWin), "0%");
  assert.equal(formatWinChance(0.0008, true), "<0.1%");
});

test("respects the scoring ceiling when simulating wins", () => {
  const teams = [
    {team_name: "Settled", projected_score: 250, score_uncertainty: 0},
    {team_name: "Still scoring", projected_score: 240, score_uncertainty: 100, maximum_final_score: 249}
  ];
  const [, capped] = forecastTeams(teams);
  assert.equal(capped.winChance, 0);
  assert.equal(formatWinChance(capped.winChance, capped.canWin), "0%");

  teams[1].maximum_final_score = 250;
  const [, canTie] = forecastTeams(teams);
  assert.ok(canTie.winChance > 0 && canTie.winChance < 0.25);
});

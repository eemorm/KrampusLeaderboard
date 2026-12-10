import assert from "node:assert/strict";
import test from "node:test";
import {winnerScreen} from "../js/winner.js";

test("shows every tied winner and escapes the team names", () => {
  const screen = winnerScreen([
    {team_name: "A & B", overall_score: 1200},
    {team_name: "Almost", overall_score: 1199},
    {team_name: "<Co-winner>", overall_score: 1200}
  ]);
  assert.match(screen, /Co-winners/);
  assert.match(screen, /A &amp; B/);
  assert.match(screen, /&lt;Co-winner&gt;/);
  assert.match(screen, /1,200/);
  assert.doesNotMatch(screen, /Almost/);
});

test("distinguishes the preview and skips teams without a recorded final score", () => {
  const screen = winnerScreen([
    {team_name: "No score", overall_score: null},
    {team_name: "Scored", overall_score: -5}
  ], {preview: true});
  assert.match(screen, /Test winner screen/);
  assert.match(screen, /Scored/);
  assert.match(screen, /-5/);
  assert.doesNotMatch(screen, /No score/);
});

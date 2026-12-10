import assert from "node:assert/strict";
import test from "node:test";
import {winnerScreen} from "../js/winner.js";

test("shows the full standings and highlights every tied winner", () => {
  const screen = winnerScreen([
    {team_name: "A & B", overall_score: 1200},
    {team_name: "Almost", overall_score: 1199},
    {team_name: "<Co-winner>", overall_score: 1200}
  ]);
  assert.equal(screen.match(/final-standing-winner/g).length, 2);
  assert.equal(screen.match(/>Co-winner</g).length, 2);
  assert.match(screen, /A &amp; B/);
  assert.match(screen, /&lt;Co-winner&gt;/);
  assert.match(screen, /1,200/);
  assert.match(screen, /Almost[\s\S]*1,199/);
});

test("distinguishes the preview and shows teams without scores as unranked", () => {
  const screen = winnerScreen([
    {team_name: "No score", overall_score: null},
    {team_name: "Scored", overall_score: -5}
  ], {preview: true});
  assert.match(screen, /Test winner screen/);
  assert.match(screen, /Exit preview/);
  assert.match(screen, /Scored[\s\S]*-5[\s\S]*No score[\s\S]*>—</);
  assert.equal(screen.match(/final-standing-winner/g).length, 1);
});

test("previews a winner even before scores have been recorded", () => {
  const screen = winnerScreen([{team_name: "First team", overall_score: null}], {preview: true});
  assert.match(screen, /Winner[\s\S]*First team[\s\S]*100/);
});

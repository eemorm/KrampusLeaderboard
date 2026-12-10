import assert from "node:assert/strict";
import test from "node:test";
import {groupByEssay, summarizeRatings, summarizeScores} from "../js/dev-scoring.js";

test("original ratings preserve ambiguity and omit totals outside the score table", () => {
  const essay = raw_score => ({raw_score, is_locked: true});
  assert.deepEqual(summarizeRatings([essay(54)]), {min: 5, max: 5, unmapped: 0});
  assert.deepEqual(summarizeRatings([essay(0)]), {min: 0, max: 1, unmapped: 0});
  assert.deepEqual(summarizeRatings([essay(54), essay(0), essay(1)]), {min: 2.5, max: 3, unmapped: 1});
});

test("developer averages preserve zeroes and distinguish submitted from counted scores", () => {
  const scores = summarizeScores([
    {raw_score: 54, is_locked: true},
    {raw_score: 0, is_locked: true},
    {raw_score: 60, is_locked: true, is_dropped: true},
    {raw_score: 30, is_locked: false},
    {raw_score: null, is_locked: false},
  ]);

  assert.deepEqual(scores, {
    assigned: 5,
    submitted: 3,
    excluded: 1,
    average: 38,
    componentAverage: 38 / 3,
    countedAverage: 27,
    aboveScale: 1,
  });
});

test("empty groups and groups with only excluded scores have no counted average", () => {
  assert.equal(summarizeScores([]).average, null);
  assert.equal(summarizeScores([{raw_score: 54, is_locked: true, is_dropped: true}]).countedAverage, null);
});

test("essay groups include unsubmitted slots and sort by essay number", () => {
  const first = {essay_number: 1, raw_score: null, is_locked: false};
  const second = {essay_number: 2, raw_score: 30, is_locked: true};
  assert.deepEqual(groupByEssay([second, first, second]), [[1, [first]], [2, [second, second]]]);
});

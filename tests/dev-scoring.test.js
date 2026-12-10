import assert from "node:assert/strict";
import test from "node:test";
import {groupByEssay, scoreReviewFlags, summarizeRatings, summarizeScores} from "../js/dev-scoring.js";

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

function memberScores(scores) {
  return {essays: scores.map((raw_score, index) => ({raw_score, is_locked: true, essay_number: index + 1}))};
}

test("score review compares a large gain against both previous gains and the same essays for peers", () => {
  const member = memberScores([30, 31, 32, 33, 50]);
  const peers = Array.from({length: 5}, () => memberScores([34, 35, 36, 37, 39]));
  assert.deepEqual(scoreReviewFlags([member, ...peers]), [
    {kind: "unusualGain", memberIndex: 0, essayNumber: 5, score: 50, gain: 17, personalGain: 1, peerGain: 2}
  ]);

  assert.deepEqual(scoreReviewFlags([member, ...peers.slice(0, 4)]), []);
  assert.deepEqual(scoreReviewFlags([member, ...Array.from({length: 5}, () => memberScores([30, 31, 32, 33, 50]))]), []);
  assert.deepEqual(scoreReviewFlags([memberScores([51, 50, 33, 34, 49]), ...peers]), []);
});

test("score review uses locked entries and treats above-scale values as a separate flag", () => {
  const member = memberScores([30, 31, 32, 33, 60, 64, null]);
  member.essays[4].is_dropped = true;
  member.essays[5].is_locked = false;
  const peers = Array.from({length: 5}, () => memberScores([34, 35, 36, 37, 39]));
  assert.deepEqual(scoreReviewFlags([member, ...peers]), [
    {kind: "aboveScale", memberIndex: 0, essayNumber: 5, score: 60}
  ]);
});

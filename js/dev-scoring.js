export const COMPONENT_MAX = 18;
export const COMPONENT_COUNT = 3;
export const ESSAY_MAX = COMPONENT_MAX * COMPONENT_COUNT;
const POINTS_BY_RATING = [0, 0, 9, 13, 15, 18];
const ratingRanges = new Map();

for (const [first, firstPoints] of POINTS_BY_RATING.entries()) {
  for (const [second, secondPoints] of POINTS_BY_RATING.entries()) {
    for (const [third, thirdPoints] of POINTS_BY_RATING.entries()) {
      const points = firstPoints + secondPoints + thirdPoints;
      const rating = (first + second + third) / COMPONENT_COUNT;
      const range = ratingRanges.get(points) ?? {min: rating, max: rating};
      ratingRanges.set(points, {min: Math.min(range.min, rating), max: Math.max(range.max, rating)});
    }
  }
}

export function summarizeRatings(essays) {
  let mapped = 0;
  let unmapped = 0;
  let min = 0;
  let max = 0;
  for (const essay of essays) {
    if (!essay.is_locked || essay.raw_score == null) continue;
    const range = ratingRanges.get(Number(essay.raw_score));
    if (!range) {
      unmapped++;
      continue;
    }
    mapped++;
    min += range.min;
    max += range.max;
  }
  return mapped ? {min: min / mapped, max: max / mapped, unmapped} : {min: null, max: null, unmapped};
}

export function summarizeScores(essays) {
  let submitted = 0;
  let excluded = 0;
  let total = 0;
  let countedTotal = 0;
  let aboveScale = 0;

  for (const essay of essays) {
    if (!essay.is_locked || essay.raw_score == null) continue;
    const score = Number(essay.raw_score);
    submitted++;
    total += score;
    if (score > ESSAY_MAX) aboveScale++;
    if (essay.is_dropped) excluded++;
    else countedTotal += score;
  }

  const counted = submitted - excluded;
  const average = submitted ? total / submitted : null;

  return {
    assigned: essays.length,
    submitted,
    excluded,
    average,
    componentAverage: average === null ? null : average / COMPONENT_COUNT,
    countedAverage: counted ? countedTotal / counted : null,
    aboveScale,
  };
}

export function groupByEssay(essays) {
  const groups = new Map();
  for (const essay of essays) {
    const number = essay.essay_number;
    if (!groups.has(number)) groups.set(number, []);
    groups.get(number).push(essay);
  }
  return [...groups].sort(([a], [b]) => a - b);
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return (sorted[middle] + sorted[Math.ceil(sorted.length / 2) - 1]) / 2;
}

function gainBaseline(gains) {
  const center = median(gains);
  const spread = 1.4826 * median(gains.map(gain => Math.abs(gain - center)));
  return {center, spread};
}

export function scoreReviewFlags(members) {
  const flags = [];
  const changesByEssay = new Map();
  const changesByMember = members.map((member, memberIndex) => {
    const scores = new Map();
    for (const essay of member.essays ?? []) {
      if (!essay.is_locked || essay.raw_score == null) continue;
      const essayNumber = Number(essay.essay_number);
      const score = Number(essay.raw_score);
      if (score > ESSAY_MAX) {
        flags.push({kind: "aboveScale", memberIndex, essayNumber, score});
      } else {
        scores.set(essayNumber, score);
      }
    }

    const changes = [];
    for (const essayNumber of [...scores.keys()].sort((a, b) => a - b)) {
      if (!scores.has(essayNumber - 1)) continue;
      const score = scores.get(essayNumber);
      const gain = score - scores.get(essayNumber - 1);
      const change = {memberIndex, essayNumber, score, gain};
      changes.push(change);
      if (!changesByEssay.has(essayNumber)) changesByEssay.set(essayNumber, []);
      changesByEssay.get(essayNumber).push(change);
    }
    return changes;
  });

  for (const changes of changesByMember) {
    changes.forEach((change, index) => {
      const prior = changes.slice(Math.max(0, index - 5), index);
      const peers = changesByEssay.get(change.essayNumber).filter(peer => peer.memberIndex !== change.memberIndex);
      if (prior.length < 3 || peers.length < 5 || change.score <= Math.max(...prior.map(entry => entry.score))) return;

      const personal = gainBaseline(prior.map(entry => entry.gain));
      const cohort = gainBaseline(peers.map(entry => entry.gain));
      const expectedGain = Math.max(0, personal.center, cohort.center);
      const threshold = Math.max(9, 3 * personal.spread, 3 * cohort.spread);
      if (change.gain - expectedGain >= threshold) {
        flags.push({...change, kind: "unusualGain", personalGain: personal.center, peerGain: cohort.center});
      }
    });
  }

  return flags.sort((a, b) => a.essayNumber - b.essayNumber || a.memberIndex - b.memberIndex);
}

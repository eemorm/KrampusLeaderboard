const trialCount = 10000;
const percent = new Intl.NumberFormat("en-US", {style: "percent", maximumFractionDigits: 1});

export function formatWinChance(winChance, canWin) {
  return canWin && winChance < 0.001 ? "<0.1%" : percent.format(winChance);
}

export function forecastTeams(teams) {
  if (!teams.length || teams.some(team => team.projected_score == null || team.score_uncertainty == null)) return [];

  const forecasts = teams.map(team => ({
    teamName: team.team_name,
    projectedScore: Number(team.projected_score),
    uncertainty: Number(team.score_uncertainty),
    maximumScore: team.maximum_final_score == null ? Infinity : Number(team.maximum_final_score),
    wins: 0
  })).sort((a, b) => a.teamName.localeCompare(b.teamName));

  // Repeat the same simulations for a given snapshot so odds stay stable
  // between refreshes. Draw a normal score around each team's projected total.
  let seed = 42;
  function random() {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  }

  const scores = Array(forecasts.length);
  const trials = forecasts.some(team => team.uncertainty > 0) ? trialCount : 1;
  for (let trial = 0; trial < trials; trial++) {
    for (const [index, team] of forecasts.entries()) {
      const deviation = Math.sqrt(-2 * Math.log(random())) * Math.cos(2 * Math.PI * random());
      scores[index] = Math.round(Math.min(team.maximumScore, team.projectedScore + team.uncertainty * deviation));
    }
    const highest = Math.max(...scores);
    const tied = scores.filter(score => score === highest).length;
    scores.forEach((score, index) => {
      if (score === highest) forecasts[index].wins += 1 / tied;
    });
  }

  const highestSettledScore = Math.max(...forecasts
    .filter(team => team.uncertainty === 0)
    .map(team => Math.round(team.projectedScore)));
  forecasts.sort((a, b) => b.projectedScore - a.projectedScore || a.teamName.localeCompare(b.teamName));
  return forecasts.map(({teamName, projectedScore, uncertainty, maximumScore, wins}) => ({
    teamName,
    projectedScore: Math.round(projectedScore),
    winChance: wins / trials,
    canWin: Math.round(uncertainty > 0 ? maximumScore : projectedScore) >= highestSettledScore
  }));
}

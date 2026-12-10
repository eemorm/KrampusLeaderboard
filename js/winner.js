import {escapeHTML} from "./authentication.js";
import {formatScore, rankTeams} from "./scoring.js";

export const WINNER_PREVIEW_KEY = "krampus-winner-preview";

export function isWinnerPreview() {
  try {
    return sessionStorage.getItem(WINNER_PREVIEW_KEY) === "1";
  } catch {
    return false;
  }
}

export function winnerScreen(teams, {preview = false} = {}) {
  const scored = teams.filter(team => team.overall_score != null);
  const unscored = teams.filter(team => team.overall_score == null);
  if (preview && !scored.length) {
    const sample = unscored.shift();
    scored.push({team_name: sample?.team_name ?? "Sample team", overall_score: 100});
  }
  const ranked = rankTeams(scored);
  const tied = ranked.filter(team => team.rank === 1).length > 1;
  const rows = [...ranked, ...unscored.map(team => ({...team, rank: null}))].map(team => {
    const won = team.rank === 1;
    return `<div class="leaderboard-row final-standing${won ? " final-standing-winner" : ""}" role="row">
      <div class="rank${won ? " rank-1" : ""}" role="cell">${team.rank ?? "—"}</div>
      <div class="team-name" role="rowheader">${won ? `<span class="winner-label">${tied ? "Co-winner" : "Winner"}</span>` : ""}${escapeHTML(team.team_name)}</div>
      <div class="team-score" role="cell">${team.overall_score == null ? "—" : formatScore(team.overall_score)}</div>
    </div>`;
  }).join("");

  return `<div class="winner-screen">
    ${preview ? '<div class="winner-preview-banner"><strong>Test winner screen</strong><button class="button button-secondary button-small" type="button" id="exit-winner-preview">Exit preview</button></div>' : ""}
    <div class="leaderboard-card final-standings" role="table" aria-label="Final standings">
      <div class="leaderboard-head" role="row"><span role="columnheader">Rank</span><span role="columnheader">Team</span><span role="columnheader">Final score</span></div>
      ${rows}
    </div>
  </div>`;
}

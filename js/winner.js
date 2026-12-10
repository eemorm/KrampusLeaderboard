import {escapeHTML} from "./authentication.js";
import {formatScore, rankTeams} from "./scoring.js";

export function winnerScreen(teams, {preview = false} = {}) {
  const winners = rankTeams(teams.filter(team => team.overall_score != null)).filter(team => team.rank === 1);
  const title = winners.length > 1 ? "Co-winners" : "Competition winner";
  return `<div class="winner-screen">
    <p class="winner-label">${preview ? "Test winner screen" : "Final results"}</p>
    <h2>${winners.length ? title : "Competition ended"}</h2>
    ${winners.length ? `<ul class="winner-teams">${winners.map(team => `<li>${escapeHTML(team.team_name)}</li>`).join("")}</ul>
      <p class="winner-score">${formatScore(winners[0].overall_score)} <span>points</span></p>` : ""}
  </div>`;
}

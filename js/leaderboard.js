import {createPublicClient, isConfigured, configurationMessage} from "./supabase.js";
import {forecastTeams, formatWinChance} from "./forecast.js?v=3";
import {formatScore, rankTeams} from "./scoring.js";
import {loadTeamConfig, publicTeamName} from "./team-config.js";
import {isWinnerPreview, winnerScreen, WINNER_PREVIEW_KEY} from "./winner.js?v=standings-3";

const outlet = document.querySelector("#leaderboard-content");
const forecastOutlet = document.querySelector("#forecast-content");
const title = document.querySelector("#leaderboard-title");
const forecastSection = document.querySelector("#forecast-section");
const client = isConfigured() ? createPublicClient() : null;
let loading = false;
let lastSnapshot;
let ended = false;

function state(message, error = false) {
  outlet.innerHTML = `<div class="state-card ${error ? "error-state" : ""}">${error ? `<strong>Leaderboard unavailable</strong>${message}<br><button class="button button-secondary button-small" id="retry-load" style="margin-top:14px">Try again</button>` : message}</div>`;
  document.querySelector("#retry-load")?.addEventListener("click", load);
}

function escapeHTML(value) { return String(value).replace(/[&<>"']/g, char => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[char])); }

function forecastState(message) {
  forecastOutlet.innerHTML = `<p class="forecast-note">${message}</p>`;
}

function renderForecast(teams) {
  const forecasts = forecastTeams(teams);
  if (!forecasts.length) {
    forecastState(teams.some(team => !Object.hasOwn(team, "projected_score"))
      ? "Projections are currently unavailable."
      : "Projections will appear once essay scores are locked.");
    return;
  }

  const rows = forecasts.map(team => `<tr>
    <th scope="row">${escapeHTML(team.teamName)}</th>
    <td>${formatScore(team.projectedScore)}</td>
    <td>${escapeHTML(formatWinChance(team.winChance, team.canWin))}</td>
  </tr>`).join("");
  forecastOutlet.innerHTML = `<div class="forecast-card">
    <table class="forecast-table" aria-labelledby="forecast-title">
      <thead><tr><th scope="col">Team</th><th scope="col">Projected final score</th><th scope="col">Chance to win</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
  </div>`;
}

async function load() {
  if (!client) {
    state(configurationMessage(), true);
    forecastState("Projections are currently unavailable.");
    return;
  }
  if (loading || ended) return;
  loading = true;

  try {
    const config = await loadTeamConfig();
    const {data, error} = await client.from("public_leaderboard").select();
    if (error) throw error;
    const teams = rankTeams((data ?? []).map(team => ({
      ...team,
      team_name: publicTeamName(config, team.team_name) || `Unmapped team (${team.team_name})`
    })));
    const finished = teams.some(team => team.ended_at);
    const preview = !finished && isWinnerPreview();
    const snapshot = JSON.stringify([preview, teams]);
    if (snapshot === lastSnapshot) return;

    title.textContent = finished || preview ? "Competition results" : "Leaderboard";
    forecastSection.hidden = finished || preview;

    if (finished || preview) {
      outlet.innerHTML = winnerScreen(teams, {preview});
      if (preview) {
        outlet.querySelector("#exit-winner-preview").onclick = () => {
          localStorage.removeItem(WINNER_PREVIEW_KEY);
          load();
        };
      }
      ended = finished;
      lastSnapshot = snapshot;
      return;
    }

    if (teams.every(team => team.overall_score === null)) {
      state('<div class="empty-state"><strong>No scores yet.</strong></div>');
    } else {
      const rows = teams.map(team => `<div class="leaderboard-row">
        <div class="rank rank-${team.rank}">${team.rank}</div>
        <div class="team-name">${escapeHTML(team.team_name)}</div>
        <div class="team-score">${formatScore(team.overall_score)}<span class="score-unit">PTS</span></div>
      </div>`).join("");
      outlet.innerHTML = `<div class="leaderboard-card"><div class="leaderboard-head"><span>Rank</span><span>Team</span><span>Overall score</span></div>${rows}</div>`;
    }
    renderForecast(teams);
    lastSnapshot = snapshot;
  } catch (error) {
    lastSnapshot = undefined;
    state("The leaderboard could not be loaded. Confirm the Supabase project URL and key are correct and that supabase/schema.sql has been run.", true);
    forecastState("Projections are currently unavailable.");
    console.error(error);
  } finally {
    loading = false;
  }
}

load();
setInterval(load, 30000);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) load();
});
window.addEventListener("storage", event => {
  if (event.storageArea === localStorage && (event.key === WINNER_PREVIEW_KEY || event.key === null)) load();
});
window.addEventListener("pageshow", event => {
  if (event.persisted) load();
});

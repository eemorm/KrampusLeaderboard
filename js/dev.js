import {clearToken, escapeHTML, readToken} from "./authentication.js";
import {loadEssayNames, essayName} from "./essay-config.js";
import {formatScore} from "./scoring.js";
import {loadDevOverview} from "./supabase.js";
import {getTeamById, loadTeamConfig, mapMembers} from "./team-config.js";
import {COMPONENT_MAX, ESSAY_MAX, groupByEssay, scoreReviewFlags, summarizeRatings, summarizeScores} from "./dev-scoring.js?v=score-review-1";

const dashboard = document.querySelector("#dev-dashboard");
const refresh = document.querySelector("#dev-refresh");
const status = document.querySelector("#dev-status");
const results = document.querySelector("#dev-results");

async function loadResults() {
  const session = readToken("dev");
  if (!session) {
    signOut();
    return;
  }

  dashboard.classList.remove("hidden");
  refresh.disabled = true;
  status.textContent = "Loading scores…";

  try {
    const [teams, config, names] = await Promise.all([
      loadDevOverview(session.token),
      loadTeamConfig(),
      loadEssayNames(),
    ]);
    if (readToken("dev")?.token !== session.token) {
      if (!readToken("dev")) signOut();
      return;
    }
    render(teams, config, names);
    status.textContent = "";
  } catch (error) {
    if (error.status === 401) {
      signOut();
      return;
    }
    status.textContent = `Could not load scores. ${error.message}`;
  } finally {
    refresh.disabled = false;
  }
}

function signOut() {
  clearToken("dev");
  results.replaceChildren();
  window.location.replace("submit.html");
}

refresh.addEventListener("click", loadResults);
document.querySelector("#dev-sign-out").addEventListener("click", () => signOut());

function render(records, config, names) {
  const teams = records.map(team => {
    const display = getTeamById(config, team.id);
    const {members} = mapMembers(display, team.members ?? []);
    return {
      name: display?.name ?? team.team_name,
      members,
      essays: members.flatMap(member => member.essays ?? []),
    };
  });
  const essays = teams.flatMap(team => team.essays);
  const overall = summarizeScores(essays);

  results.innerHTML = `
    <p>Each locked member essay contributes one total out of ${ESSAY_MAX}. The / ${COMPONENT_MAX} equivalent divides that total by three. Individual component scores are unavailable.</p>
    <p>Submitted averages include excluded scores. Counted averages omit excluded scores. Blank and unlocked entries only count toward assigned slots.</p>
    <p>The /5 average uses the original scale: ratings 0, 1, 2, 3, 4, and 5 earn 0, 0, 9, 13, 15, and 18 points respectively. Ranges show the lowest and highest averages consistent with the recorded totals. Totals that cannot be formed from three ratings are omitted from the /5 average.</p>
    ${overall.aboveScale ? `<p>${overall.aboveScale} locked scores exceed ${ESSAY_MAX} and are included at their recorded value.</p>` : ""}
    ${scoreReview(teams, names)}
    ${table("Competition and teams", "Team", [["Competition", essays], ...teams.map(team => [team.name, team.essays])])}
    ${table("Essays across all teams", "Essay", essayRows(essays, names))}
    ${teams.map(team => `
      <details class="dev-team">
        <summary>${escapeHTML(team.name)}</summary>
        ${table("Member averages", "Member", team.members.map(member => [member.display_name, member.essays ?? []]))}
        ${table("Essay averages", "Essay", essayRows(team.essays, names))}
      </details>
    `).join("")}`;
}

function scoreReview(teams, names) {
  const members = teams.flatMap(team => team.members.map(member => ({...member, teamName: team.name})));
  const flags = scoreReviewFlags(members);
  const rows = flags.map(flag => {
    const member = members[flag.memberIndex];
    const reason = flag.kind === "aboveScale"
      ? `Above the ${ESSAY_MAX}-point scale`
      : `Gain of ${formatScore(flag.gain)} points (member median change ${formatScore(flag.personalGain)}, peer median change ${formatScore(flag.peerGain)})`;
    return `<tr><th scope="row">${escapeHTML(member.display_name)}</th>
      <td>${escapeHTML(member.teamName)}</td>
      <td>${escapeHTML(essayName(names, flag.essayNumber))}</td>
      <td>${formatScore(flag.score)}</td>
      <td>${reason}</td></tr>`;
  }).join("");

  return `<section aria-labelledby="score-review-title">
    <h2 id="score-review-title">Scores for review</h2>
    <p>Flags highlight locked scores above ${ESSAY_MAX} and gains that stand out against the member’s recent history and peers on the same essays. Check the original work and score entry before drawing a conclusion.</p>
    ${rows ? `<div class="admin-grid-wrap dev-table" tabindex="0" role="region" aria-labelledby="score-review-title">
      <table class="admin-grid-table dev-review-table" aria-labelledby="score-review-title">
        <thead><tr><th scope="col">Member</th><th scope="col">Team</th><th scope="col">Essay</th><th scope="col">Score</th><th scope="col">Reason</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>` : "<p>No locked scores met the review criteria.</p>"}
  </section>`;
}

function essayRows(essays, names) {
  return groupByEssay(essays).map(([number, entries]) => [essayName(names, number), entries]);
}

function table(title, label, rows) {
  if (!rows.length) return `<h2>${title}</h2><p>No score slots available.</p>`;

  const values = rows.map(([name, essays]) => {
    const scores = summarizeScores(essays);
    const ratings = summarizeRatings(essays);
    const display = value => value === null ? "—" : formatScore(value);
    const low = display(ratings.min);
    const high = display(ratings.max);
    const rating = low === high ? low : `${low}–${high}`;
    return `<tr><th scope="row">${escapeHTML(name)}</th>
      <td>${scores.submitted} / ${scores.assigned}</td>
      <td>${scores.excluded}</td>
      <td>${display(scores.average)}</td>
      <td>${display(scores.componentAverage)}</td>
      <td>${rating}${ratings.unmapped ? ` (${ratings.unmapped} unmapped)` : ""}</td>
      <td>${display(scores.countedAverage)}</td></tr>`;
  }).join("");

  return `<div class="admin-grid-wrap dev-table" tabindex="0" role="region" aria-label="${title}">
    <table class="admin-grid-table">
      <caption>${title}</caption>
      <thead><tr><th scope="col">${label}</th><th scope="col">Locked / assigned</th><th scope="col">Excluded</th>
      <th scope="col">Submitted avg / ${ESSAY_MAX}</th><th scope="col">Equivalent / ${COMPONENT_MAX}</th>
      <th scope="col">Submitted avg / 5</th><th scope="col">Counted avg / ${ESSAY_MAX}</th></tr></thead>
      <tbody>${values}</tbody>
    </table>
  </div>`;
}

loadResults();

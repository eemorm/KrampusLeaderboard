import {adminAction, createPrivateClient} from "./supabase.js?v=locked-actions-1";
import {formatScore, competitionPoints} from "./scoring.js?v=points-1";
import {readToken, clearToken, escapeHTML} from "./authentication.js";
import {loadTeamConfig, getTeamById, mapMembers} from "./team-config.js";
import {loadEssayNames, essayName} from "./essay-config.js";
import {winnerScreen} from "./winner.js";

const dashboard = document.querySelector("#admin-dashboard");
const auth = readToken("admin");
let client = null;
let essayNames = [];

async function start() {
  if (!auth) {
    window.location.replace("submit.html");
    return;
  }
  client = createPrivateClient(auth.token);
  dashboard.classList.remove("hidden");
  dashboard.innerHTML = '<div class="state-card"><span class="spinner" aria-hidden="true"></span>Loading scores…</div>';
  try {
    await load();
  } catch (error) {
    dashboard.innerHTML = `<div class="state-card error-state"><strong>Could not load scores.</strong>${escapeHTML(error.message)}<br><button class="button button-secondary button-small" id="admin-out">Sign in again</button></div>`;
    dashboard.querySelector("#admin-out").onclick = signOut;
  }
}

async function load() {
  const [overview, audit, config, names] = await Promise.all([
    client.rpc("admin_overview"),
    client.rpc("admin_audit_log", {p_limit: 30}),
    loadTeamConfig(),
    loadEssayNames()
  ]);
  if (overview.error) throw overview.error;
  if (audit.error) throw audit.error;
  essayNames = names;
  const teams = (overview.data || []).map(team => {
    const configuredTeam = getTeamById(config, team.id);
    const mapping = mapMembers(configuredTeam, team.members || []);
    return {...team, team_name: configuredTeam?.name || `Unmapped team (${team.id})`, members: mapping.members, member_mapping_complete: mapping.complete};
  });
  render(teams, audit.data || []);
}

function signOut() {
  clearToken("admin");
  window.location.replace("submit.html");
}

function render(teams, audit) {
  const essayCount = teams[0]?.essay_count ?? teams[0]?.members[0]?.essays.length ?? 0;
  const ended = Boolean(teams[0]?.ended_at);
  dashboard.innerHTML = `
    <header class="admin-heading"><div><p class="eyebrow">ADMIN</p><h1 class="admin-title">Competition scores</h1></div><div class="admin-heading-actions"><div class="essay-count-control"><span class="essay-count-title">Number of Essays</span><div class="essay-stepper"><button id="admin-remove-essay" type="button" aria-label="Remove latest essay" ${ended || essayCount <= 1 ? "disabled" : ""}>−</button><output aria-live="polite">${essayCount}</output><button id="admin-add-essay" type="button" aria-label="Add essay" ${ended || essayCount >= 32767 ? "disabled" : ""}>+</button></div></div><button class="button button-secondary button-small" id="admin-sign-out">Sign out</button></div></header>
    <div class="dashboard-notice hidden" role="status"></div>
    ${ended ? '<p class="drop-rule">The competition has ended. Scores are permanently locked.</p>' : ""}
    <div id="admin-teams">${teams.map(renderTeam).join("")}</div>
    <section class="admin-audit"><h2>Recent changes</h2><div class="audit-list">${audit.length ? audit.map(renderAudit).join("") : "No changes recorded."}</div></section>
    ${lockedActions(ended)}`;
  dashboard.querySelector("#admin-sign-out").onclick = signOut;
  bindLockedActions(teams);
  const changeEssayCount = async direction => {
    const adding = direction === 1;
    const prompt = adding
      ? `Add ${essayName(essayNames, essayCount + 1)} for every team member?`
      : `Remove ${essayName(essayNames, essayCount)} for every team member? Only an essay with no saved scores or exclusions can be removed.`;
    if (!confirm(prompt)) return;
    const buttons = dashboard.querySelectorAll(".essay-stepper button");
    buttons.forEach(button => button.disabled = true);
    let savedCount;
    try {
      const {data, error} = await client.rpc(adding ? "admin_add_essay" : "admin_remove_essay");
      if (error) throw error;
      savedCount = data;
    } catch (error) {
      buttons.forEach(button => button.disabled = button.id === "admin-remove-essay" ? essayCount <= 1 : essayCount >= 32767);
      notice(error.message || "The essay count could not be changed.", "error");
      return;
    }
    try {
      await load();
      notice(adding ? `Essay ${savedCount} added for every team member.` : `Essay ${essayCount} removed for every team member.`);
    } catch (error) {
      notice(`Essay count saved as ${savedCount}, but the dashboard could not refresh: ${error.message}`, "error");
    }
  };
  dashboard.querySelector("#admin-add-essay").onclick = () => changeEssayCount(1);
  dashboard.querySelector("#admin-remove-essay").onclick = () => changeEssayCount(-1);
  dashboard.querySelectorAll(".admin-toggle").forEach(button => {
    button.addEventListener("click", () => {
      const expanded = button.getAttribute("aria-expanded") === "true";
      button.setAttribute("aria-expanded", String(!expanded));
      button.closest(".admin-team").querySelector(".admin-team-detail").classList.toggle("hidden", expanded);
      button.textContent = expanded ? "Show scores" : "Hide scores";
    });
  });
  if (ended) {
    dashboard.querySelectorAll(".admin-team-detail :is(input, select, button)").forEach(control => control.disabled = true);
  } else {
    bindEssayActions();
    bindExtraActions();
  }
}

function lockedActions(ended) {
  return `<details class="admin-audit" id="admin-locked-actions">
    <summary>Locked actions</summary>
    <form id="admin-unlock-actions" autocomplete="off">
      <label>Admin PIN <input name="pin" type="password" required maxlength="64" autocomplete="off"></label>
      <label>Repeat admin PIN <input name="repeated_pin" type="password" required maxlength="64" autocomplete="off"></label>
      <button class="button button-secondary button-small" type="submit">Unlock</button>
    </form>
    <p id="admin-action-status" role="status"></p>
    <div id="admin-unlocked-actions" hidden>
      <div class="admin-locked-buttons">
        ${ended ? "" : '<button class="button button-primary button-small" type="button" data-operation="end">End competition</button><button class="button button-secondary button-small" type="button" data-operation="clear">Clear all scores</button>'}
        <button class="button button-secondary button-small" type="button" id="admin-test-winner">Test win screen</button>
        <button class="button button-secondary button-small" type="button" id="admin-lock-actions">Lock section</button>
      </div>
      <div id="admin-winner-preview" tabindex="-1" hidden></div>
    </div>
  </details>`;
}

function bindLockedActions(teams) {
  const section = dashboard.querySelector("#admin-locked-actions");
  const form = section.querySelector("#admin-unlock-actions");
  const actions = section.querySelector("#admin-unlocked-actions");
  const status = section.querySelector("#admin-action-status");
  const preview = section.querySelector("#admin-winner-preview");
  const unlockButton = form.querySelector("button");
  let unlockToken = null;
  let expiryTimer;

  function lock(message = "") {
    unlockToken = null;
    clearTimeout(expiryTimer);
    form.hidden = false;
    actions.hidden = true;
    preview.hidden = true;
    preview.replaceChildren();
    status.textContent = message;
  }

  section.querySelector("#admin-lock-actions").onclick = () => {
    lock();
    form.elements.pin.focus();
  };
  section.addEventListener("toggle", () => {
    if (!section.open) {
      form.reset();
      lock();
    }
  });
  form.addEventListener("submit", async event => {
    event.preventDefault();
    const {pin, repeated_pin} = Object.fromEntries(new FormData(form));
    form.reset();
    unlockButton.disabled = true;
    status.textContent = "Checking PIN…";
    try {
      const unlock = await adminAction(auth.token, {action: "unlock_admin_actions", pin, repeated_pin});
      if (!section.open) return;
      unlockToken = unlock.token;
      expiryTimer = setTimeout(() => lock("The section locked again. Enter the PIN twice to reopen it."), Math.max(0, unlock.expires_at * 1000 - Date.now()));
      form.hidden = true;
      actions.hidden = false;
      status.textContent = "";
      actions.querySelector("button").focus();
    } catch (error) {
      if (error.status === 401) return signOut();
      status.textContent = error.message;
    } finally {
      unlockButton.disabled = false;
    }
  });

  section.querySelector("#admin-test-winner").onclick = () => {
    const scored = teams.filter(team => team.submitted_essays > 0 || team.extra_locked);
    preview.innerHTML = winnerScreen(scored.length ? scored : [{team_name: "Sample team", overall_score: 100}], {preview: true});
    preview.hidden = false;
    preview.focus();
  };

  const operations = [...actions.querySelectorAll("[data-operation]")];
  operations.forEach(button => {
    button.onclick = async () => {
      const operation = button.dataset.operation;
      const ending = operation === "end";
      const message = ending
        ? "End the competition? All saved scores and extra points will be locked permanently, and the winner screen will go live."
        : "Clear every essay score, exclusion, and extra-points entry? The essay count and audit history will be kept.";
      if (!unlockToken || !confirm(message)) return;
      operations.forEach(control => control.disabled = true);
      status.textContent = ending ? "Ending competition…" : "Clearing scores…";
      try {
        await adminAction(auth.token, {action: "manage_competition", operation, unlock_token: unlockToken});
      } catch (error) {
        if (error.status === 401) return signOut();
        lock(error.message);
        return;
      } finally {
        operations.forEach(control => control.disabled = false);
      }
      lock();
      try {
        await load();
        notice(ending ? "Competition ended. The final result is public." : "All scores were cleared.");
      } catch {
        notice("The change was saved. Refresh the page to see the updated competition.", "error");
      }
    };
  });
}

function renderTeam(team) {
  const mayDropEssay = team.members.length === 5;
  const excludedByEssay = Object.fromEntries(team.members.flatMap(member => member.essays.filter(essay => essay.is_dropped).map(essay => [essay.essay_number, essay])));
  const excludedCount = Object.keys(excludedByEssay).length;
  const essayNumbers = team.members[0]?.essays.map(essay => essay.essay_number) || [];
  return `<section class="admin-team" data-team="${team.id}">
    <div class="admin-team-summary">
      <div class="admin-team-name">${escapeHTML(team.team_name)}</div>
      <div class="admin-metric">Team score<strong>${formatScore(team.overall_score)} pts</strong></div>
      <div class="admin-metric">Essays<strong>${team.submitted_essays} / ${team.maximum_essays}</strong></div>
      <div class="admin-metric">Extra points<strong>${team.extra_locked ? "Locked" : "Pending"} · ${extraPointsLabel(team, "—")}</strong></div>
      <button class="admin-toggle" type="button" aria-expanded="false">Show scores</button>
    </div>
    ${team.member_mapping_complete ? "" : '<p class="drop-rule">Some competitors could not be matched to data/teams.json. Unmapped records are labeled by competitor number.</p>'}
    <div class="admin-team-detail hidden">
      ${mayDropEssay ? `<p class="drop-rule">Choose one member’s score to exclude for each essay. ${excludedCount} / ${essayNumbers.length} selected.</p>` : ""}
      <div class="admin-grid-wrap" tabindex="0" role="region" aria-label="${escapeHTML(team.team_name)} essay scores"><table class="admin-grid-table"><thead><tr><th scope="col">Essay</th>${team.members.map(member => `<th scope="col">${escapeHTML(member.display_name)}</th>`).join("")}${mayDropEssay ? '<th scope="col">Excluded member</th>' : ""}<th scope="col">Status</th><th scope="col">Actions</th></tr></thead><tbody>${essayNumbers.map(number => renderEssayRow(team, number, mayDropEssay, excludedByEssay[number])).join("")}</tbody></table></div>
      ${renderExtras(team)}
    </div>
  </section>`;
}

function renderEssayRow(team, essayNumber, mayDropEssay, excludedEssay) {
  const label = essayName(essayNames, essayNumber);
  const essays = team.members.map(member => member.essays.find(essay => essay.essay_number === essayNumber));
  const lockedCount = essays.filter(essay => essay.is_locked).length;
  const fullyLocked = lockedCount === essays.length;
  const missingCount = essays.filter(essay => essay.raw_score === null).length;
  const status = fullyLocked ? "Locked" : lockedCount ? `Partially locked · ${lockedCount}/${essays.length}` : "Unlocked";
  const scores = essays.map((essay, index) => `<td><div class="admin-grid-score"><input class="admin-score-input" type="number" min="0" step="1" inputmode="numeric" placeholder="Points" value="${essay.raw_score ?? ""}" data-member-number="${team.members[index].member_number}" data-current-score="${essay.raw_score ?? ""}" aria-label="${escapeHTML(team.members[index].display_name)} ${escapeHTML(label)} points"></div></td>`).join("");
  const exclusion = mayDropEssay
    ? `<td><div class="admin-exclusion"><select class="admin-drop-choice" aria-label="Member excluded for essay ${essayNumber}" ${fullyLocked ? "" : "disabled"}><option value="">Choose member</option>${essays.map((essay, index) => `<option value="${essay.id}" ${essay.is_dropped ? "selected" : ""}>${escapeHTML(team.members[index].display_name)}</option>`).join("")}</select><button class="button button-secondary button-small admin-save-drop" type="button" data-current-drop="${excludedEssay?.id || ""}" ${fullyLocked ? "" : "disabled"}>Save choice</button></div></td>`
    : "";
  const lockText = fullyLocked ? "Unlock essay" : lockedCount ? "Lock all" : "Lock essay";
  return `<tr class="admin-grid-row" data-essay-number="${essayNumber}" data-team="${team.id}" data-locked="${fullyLocked}" data-locked-count="${lockedCount}" data-member-count="${essays.length}" data-missing-count="${missingCount}" data-essay-ids="${essays.map(essay => essay.id).join(",")}"><th scope="row">${escapeHTML(label)}</th>${scores}${exclusion}<td><span class="status-pill ${fullyLocked ? "locked" : ""}">${status}</span></td><td><div class="admin-row-actions"><button class="button button-secondary button-small admin-save-row" type="button">Save scores</button><button class="button ${fullyLocked ? "button-secondary" : "button-primary"} button-small admin-group-lock" type="button" data-lock="${!fullyLocked}" ${!fullyLocked && missingCount ? "disabled title=\"Enter every member score before locking\"" : ""}>${lockText}</button></div></td></tr>`;
}

function renderExtras(team) {
  return `<div class="admin-extras">
    <div>Team extra points: <strong>${extraPointsLabel(team, "Not submitted")}</strong> · ${team.extra_locked ? "Locked" : "Unlocked"}</div>
    <div class="admin-essay-actions">${team.extra_locked
      ? '<button class="button button-secondary button-small admin-unlock-extra" type="button">Unlock extra points</button>'
      : `<input class="admin-extra-value" type="number" step="1" value="${team.extra_points ?? ""}" placeholder="Whole points" aria-label="Edit team extra points">
         <button class="button button-secondary button-small admin-save-extra" type="button">Save points</button>
         <button class="button button-primary button-small admin-lock-extra" type="button">Lock points</button>`}
    </div>
  </div>`;
}

function extraPointsLabel(team, emptyLabel) {
  return team.extra_points === null || (!team.extra_locked && team.extra_points === 0)
    ? emptyLabel
    : formatScore(team.extra_points);
}

function renderAudit(item) {
  const actions = {
    competition_ended: "Competition ended",
    competition_scores_cleared: "All scores cleared",
    essay_added: "Essay added",
    essay_removed: "Essay removed",
    essay_locked: "Essay locked",
    essay_unlocked: "Essay unlocked",
    essay_score_cleared_for_resubmission: "Score cleared for resubmission",
    essay_score_corrected: "Score changed",
    essay_exclusion_reassigned: "Excluded score changed",
    essay_excluded_from_team_total: "Score excluded from team total",
    essay_restored_to_team_total: "Score restored to team total",
    extra_points_locked: "Extra points locked",
    extra_points_unlocked: "Extra points unlocked",
    extra_points_corrected: "Extra points changed"
  };
  const action = actions[item.action] || String(item.action || "Change made").replaceAll("_", " ");
  return `<div class="audit-item"><strong>${escapeHTML(action)}</strong> · ${escapeHTML(item.team_name || "Competition")} · ${new Date(item.created_at).toLocaleString()}</div>`;
}

function bindEssayActions() {
  dashboard.querySelectorAll(".admin-save-row").forEach(button => {
    button.onclick = async () => {
      const row = button.closest(".admin-grid-row");
      const inputs = [...row.querySelectorAll(".admin-score-input")];
      const changed = inputs.filter(input => input.value !== input.dataset.currentScore);
      if (!changed.length) return notice("No score changes to save. Leave a field blank to clear an existing score for team resubmission.", "error");
      try { changed.filter(input => input.value !== "").forEach(input => competitionPoints(input.value)); } catch (error) { return notice(error.message, "error"); }
      const cleared = changed.filter(input => input.value === "");
      const memberNames = cleared.map(input => input.getAttribute("aria-label").replace(/ points$/, ""));
      const confirmation = row.dataset.locked === "true"
        ? `Save score corrections for Essay ${row.dataset.essayNumber}? Existing locks will remain in place.`
        : `Save score changes for Essay ${row.dataset.essayNumber}? Existing locks will remain in place.`;
      const clearMessage = cleared.length ? ` Choosing the blank option will clear ${memberNames.join(", ")} and unlock that score for team resubmission. Other populated scores in this row will be locked.` : "";
      if (!confirm(`${confirmation}${clearMessage} The change will be recorded.`)) return;
      await modify("admin_set_team_essay_scores", {p_team_id: row.dataset.team, p_essay_number: Number(row.dataset.essayNumber), p_raw_scores: inputs.map(input => input.value === "" ? null : Number(input.value))});
    };
  });
  dashboard.querySelectorAll(".admin-group-lock").forEach(button => {
    button.onclick = async () => {
      const row = button.closest(".admin-grid-row");
      const lock = button.dataset.lock === "true";
      if (lock && Number(row.dataset.missingCount)) return notice("Choose or clear the missing scores before locking this essay.", "error");
      if (!confirm(`${lock ? "Lock all member scores" : "Unlock all member scores"} for Essay ${row.dataset.essayNumber}? This change will be recorded.`)) return;
      await modify("admin_set_team_essay_lock", {p_team_id: row.dataset.team, p_essay_number: Number(row.dataset.essayNumber), p_locked: lock});
    };
  });
  dashboard.querySelectorAll(".admin-save-drop").forEach(button => {
    button.onclick = async () => {
      const row = button.closest(".admin-grid-row");
      const selected = row.querySelector(".admin-drop-choice").value;
      const previous = button.dataset.currentDrop;
      if (selected === previous) return notice("No exclusion change to save.", "error");
      if (!selected && !previous) return notice("Choose a member to exclude.", "error");
      const target = selected || previous;
      const prompt = !selected
        ? `Restore the excluded score for Essay ${row.dataset.essayNumber}?`
        : previous
          ? `Replace the current selection for Essay ${row.dataset.essayNumber} with the chosen member? Both changes will be recorded.`
          : `Exclude the chosen member’s score for Essay ${row.dataset.essayNumber}?`;
      if (!confirm(`${prompt} This change will be recorded.`)) return;
      await modify("admin_set_essay_dropped", {p_essay_id: target, p_dropped: Boolean(selected)});
    };
  });
}

function bindExtraActions() {
  dashboard.querySelectorAll(".admin-unlock-extra").forEach(button => {
    button.onclick = async () => {
      if (!confirm("Unlock team extra points and clear the submitted value for an administrator correction? This action will be recorded.")) return;
      await modify("admin_set_extra_lock", {p_team_id: button.closest(".admin-team").dataset.team, p_locked: false});
    };
  });
  dashboard.querySelectorAll(".admin-save-extra").forEach(button => {
    button.onclick = async () => {
      const input = button.closest(".admin-extras").querySelector(".admin-extra-value");
      const value = Number(input.value);
      if (input.value === "" || !Number.isInteger(value)) return notice("Enter a whole number.", "error");
      if (!confirm("Save these team extra points? The change will be recorded.")) return;
      await modify("admin_set_extra_points", {p_team_id: button.closest(".admin-team").dataset.team, p_points: value});
    };
  });
  dashboard.querySelectorAll(".admin-lock-extra").forEach(button => {
    button.onclick = async () => {
      if (!confirm("Lock these team extra points?")) return;
      await modify("admin_set_extra_lock", {p_team_id: button.closest(".admin-team").dataset.team, p_locked: true});
    };
  });
}

function notice(message, type = "success") {
  const node = dashboard.querySelector(".dashboard-notice");
  node.textContent = message;
  node.className = `dashboard-notice ${type}`;
}

async function modify(rpc, args) {
  try {
    const {error} = await client.rpc(rpc, args);
    if (error) throw error;
    await load();
    notice("Saved and recorded.");
  } catch (error) {
    notice(error.message || "The change could not be saved.", "error");
  }
}

start();

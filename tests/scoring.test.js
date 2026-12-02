import test from "node:test";
import assert from "node:assert/strict";
import {competitionPoints,summarizeTeam,rankTeams} from "../js/scoring.js";
import {SUPABASE_URL,API_FUNCTION_URL} from "../js/config.js";
import {essayName} from "../js/essay-config.js";

test("accepts direct point values for different team members",()=>{
  assert.deepEqual([0,45,51,10000].map(competitionPoints),[0,45,51,10000]);
  assert.equal(competitionPoints(""),null);
});

test("rejects negative, fractional, malformed, and unsafe point values",()=>{
  for(const invalid of [-1,1.5,"five",NaN,Number.MAX_SAFE_INTEGER+1])assert.throws(()=>competitionPoints(invalid),RangeError);
});

test("uses configured essay names and defaults for newly added essays",()=>{
  assert.equal(essayName(["Timed Argument", "Rhetorical Analysis"],1),"Timed Argument");
  assert.equal(essayName(["Timed Argument"],2),"Essay 2");
});

test("calculates member/team totals and submission progress without extra points in member totals",()=>{
  const members=Array.from({length:5},(_,member)=>({essays:Array.from({length:15},(_,essay)=>({competition_points:member===0&&essay<2?18:0,is_locked:member===0&&essay<2}))}));
  const summary=summarizeTeam(members,-3);
  assert.deepEqual(summary.memberTotals,[36,0,0,0,0]);
  assert.equal(summary.essayTotal,36);
  assert.equal(summary.total,33);
  assert.equal(summary.submitted,2);
  assert.equal(summary.maximum,75);
  assert.equal(summarizeTeam(members).maximum,75);
  assert.equal(summarizeTeam(members.slice(0,4)).maximum,60);
});

test("progress grows when another essay is added for every member",()=>{
  const members=Array.from({length:5},()=>({essays:Array.from({length:16},()=>({competition_points:null,is_locked:false}))}));
  const summary=summarizeTeam(members);
  assert.equal(summary.maximum,80);
  assert.equal(summary.submitted,0);
  members[0].essays[15]={competition_points:18,is_locked:true};
  assert.equal(summarizeTeam(members).submitted,1);
  members.forEach(member => member.essays.pop());
  assert.equal(summarizeTeam(members).maximum,75);
});

test("excludes the teacher-selected essay from totals while retaining it in submitted progress",()=>{
  const members=Array.from({length:5},(_,member)=>({essays:Array.from({length:15},(_,essay)=>({competition_points:18,is_locked:member===2&&essay<2,is_dropped:member===2&&essay===0}))}));
  const summary=summarizeTeam(members,0);
  assert.deepEqual(summary.memberTotals,[0,0,36,0,0]);
  assert.equal(summary.essayTotal,18);
  assert.equal(summary.submitted,2);
  assert.equal(summary.maximum,75);
});

test("supports one excluded member score for each of the five-person team’s 15 essays",()=>{
  const members=Array.from({length:5},(_,member)=>({essays:Array.from({length:15},(_,essay)=>({competition_points:18,is_locked:true,is_dropped:essay%5===member}))}));
  const summary=summarizeTeam(members,0);
  assert.deepEqual(summary.memberTotals,[270,270,270,270,270]);
  assert.equal(summary.essayTotal,1080);
  assert.equal(summary.submitted,75);
  assert.equal(summary.maximum,75);
});

test("sorts descending and uses competition ranking for ties",()=>{
  const ranked=rankTeams([{team_name:"Team C",overall_score:80},{team_name:"Team B",overall_score:80},{team_name:"Team D",overall_score:25},{team_name:"Team A",overall_score:100}]);
  assert.deepEqual(ranked.map(team=>[team.team_name,team.rank]),[["Team A",1],["Team B",2],["Team C",2],["Team D",4]]);
});

test("matches the seven-team, 29-competitor, 435-essay structure",()=>{
  const teamSizes=[4,4,4,4,4,4,5];
  assert.equal(teamSizes.length,7);
  assert.equal(teamSizes.reduce((sum,size)=>sum+size,0),29);
  assert.equal(teamSizes.reduce((sum,size)=>sum+size*15,0),435);
});

test("keeps Supabase endpoints rooted at the project URL",()=>{
  assert.equal(SUPABASE_URL.endsWith("/rest/v1"),false);
  assert.equal(API_FUNCTION_URL,`${SUPABASE_URL}/functions/v1/competition-api`);
});

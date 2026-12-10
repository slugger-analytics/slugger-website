/**
 * Which rows in the team table people can be put on.
 *
 * The table also holds rows that aren't teams anyone joins: "ALPB Central
 * Office" (front office staff use the site-wide League Office account type
 * instead) and unnamed rows left over from data imports. Only the league's
 * own teams, plus the Johns Hopkins research team, can be assigned.
 */

import { SEATS } from "./accountPermissions.js";

/** team_code of the Johns Hopkins research team. */
export const RESEARCH_TEAM_CODE = "JHU";

/**
 * Johns Hopkins is a research team, not a league team, so League Office
 * (league front office staff) can't see it: its roster, its invite links or
 * the widgets shared only with it. Website admins see every team.
 */
export function teamHiddenFrom(seat, team) {
  return seat === SEATS.LEAGUE_OFFICE && team?.team_code === RESEARCH_TEAM_CODE;
}

/** The teams in a list that this account type may see. */
export function teamsVisibleTo(seat, teams) {
  return teams.filter((team) => !teamHiddenFrom(seat, team));
}

export function isAssignableTeam(team) {
  if (!team || typeof team.team_name !== "string" || team.team_name.trim() === "") return false;
  return team.is_league_team === true || team.team_code === RESEARCH_TEAM_CODE;
}

/** Assignable teams, sorted by name. */
export function assignableTeams(teams) {
  return teams.filter(isAssignableTeam).sort((a, b) => a.team_name.localeCompare(b.team_name));
}

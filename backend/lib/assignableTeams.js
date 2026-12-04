/**
 * Which rows in the team table people can be put on.
 *
 * The table also holds rows that aren't teams anyone joins: "ALPB Central
 * Office" (front office staff use the site-wide League Office account type
 * instead) and unnamed rows left over from data imports. Only the league's
 * own teams, plus the Johns Hopkins research team, can be assigned.
 */

/** team_code of the Johns Hopkins research team. */
export const RESEARCH_TEAM_CODE = "JHU";

export function isAssignableTeam(team) {
  if (!team || typeof team.team_name !== "string" || team.team_name.trim() === "") return false;
  return team.is_league_team === true || team.team_code === RESEARCH_TEAM_CODE;
}

/** Assignable teams, sorted by name. */
export function assignableTeams(teams) {
  return teams.filter(isAssignableTeam).sort((a, b) => a.team_name.localeCompare(b.team_name));
}

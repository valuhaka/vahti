export { openDatabase, parseTarget, type SqlClient } from './client.ts';
export {
  getMeeting,
  getOverview,
  listAgendaItems,
  listAgendaItemsByMeeting,
  listBallots,
  listBallotsByMeeting,
  listMeetings,
  listParties,
  listPeople,
  listPersonBallots,
  listRegions,
  listVotes,
  outcomeOf,
} from './queries.ts';
export { majorityOf } from './majority.ts';
export type {
  AgendaItem,
  Choice,
  MeetingSummary,
  Overview,
  Party,
  PartySpan,
  Person,
  PersonBallot,
  PersonLink,
  PersonSeat,
  Region,
  SeatRole,
  VoteBallot,
  VoteStatus,
  VoteSummary,
} from './types.ts';

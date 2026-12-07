// Online ao vivo: protocolo e núcleo da sala. TS puro, sem rede.
export { canOpenRoom, clockLimitMs, clockOptions, isRoomCode, onlineConfig, roomCodeFrom } from "./config";
export type { ClockOption } from "./config";
export { decodeClientMessage, normalizeName, parseAction, parseClientMessage, parseNameRequest, PROTOCOL_VERSION } from "./protocol";
export type {
  ClientAction, ClientMessage, ClockView, CloseReason, ErrorCode, GameReason, LobbyMemberView, LobbyView, NameRefusal, NameRequest, ParseError, ParseResult,
  SeatView, ServerMessage,
} from "./protocol";
export { autoSeats, clockView, gameMessage, lobbyView, nextDeadline, roomInfo, roomReduce, seatOrder, seatViews, snapshotFor } from "./room";
export type { Member, Outgoing, ReduceResult, Room, RoomInput, RoomPhase, RoomRefusal, TurnClock } from "./room";

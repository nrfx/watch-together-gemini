export type VideoSourceKind =
  | 'html5'
  | 'hls'
  | 'youtube'
  | 'vk'
  | 'rutube'
  | 'external';

export type VideoSource = {
  kind: VideoSourceKind;
  url: string;
  embedUrl?: string;
  videoId?: string;
  ownerId?: string;
  hash?: string;
  startSec?: number;
  title?: string;
  originalInput: string;
};

export type ParticipantStatus =
  | 'in_room'
  | 'watching'
  | 'buffering'
  | 'ad'
  | 'disconnected';

export type WaitingReasons = {
  buffering: boolean;
  ad: boolean;
  manual: boolean;
};

export type Participant = {
  id: string;
  name: string;
  avatar: string;
  status: ParticipantStatus;
  connected: boolean;
  joinedAtMs: number;
  waitingReasons: WaitingReasons;
};

export type RoomState = {
  seq: number;
  source: VideoSource | null;
  playing: boolean;
  anchorPositionSec: number;
  anchorServerMs: number;
  rate: number;
  waitingFor: string[];
};

export type SyncCommand =
  | { type: 'play'; baseSeq: number; positionSec?: number }
  | { type: 'pause'; baseSeq: number; positionSec?: number }
  | { type: 'seek'; baseSeq: number; positionSec: number }
  | { type: 'load'; baseSeq: number; source: VideoSource }
  | { type: 'rate'; baseSeq: number; rate: number };

export type RoomMeta = {
  roomId: string;
  hasPassword: boolean;
  maxParticipants: number;
  participantCount: number;
};

export type RoomSnapshot = {
  roomId: string;
  selfId: string;
  maxParticipants: number;
  state: RoomState;
  participants: Participant[];
  serverNowMs: number;
};

export type ChatMessageKind = 'text' | 'sticker' | 'system';

export type ChatMessage = {
  id: number;
  roomId: string;
  clientMsgId: string | null;
  senderId: string | null;
  senderName: string;
  senderAvatar: string;
  kind: ChatMessageKind;
  body: string;
  stickerUrl: string | null;
  createdAtMs: number;
};

export const REACTION_EMOJIS = ['❤️', '😂', '😮', '😢', '🔥'] as const;

export type ReactionEmoji = (typeof REACTION_EMOJIS)[number];

export type ReactionBurst = {
  id: string;
  emoji: ReactionEmoji;
  senderId: string;
  senderName: string;
  senderAvatar: string;
  createdAtMs: number;
};

export type CustomSticker = {
  id: string;
  url: string;
  mimeType: 'image/png' | 'image/webp';
  sizeBytes: number;
  label: string;
  createdAtMs: number;
};

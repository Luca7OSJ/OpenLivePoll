import { sql } from "drizzle-orm";
import { type AnyPgColumn, boolean, check, customType, index, integer, jsonb, pgTable, primaryKey, text, timestamp, unique, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import type { DeckDraft, DeckInput, NumericAnswer, QuestionStatus, SlideState, TextStatus } from "../shared/model";
import type { ReactionKind } from "../shared/reactions";

const date = (name: string) => timestamp(name, { withTimezone: true });
const created = () => date("created_at").notNull().defaultNow();
const updated = () => date("updated_at").notNull().defaultNow();

export const user = pgTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").notNull().default(false),
  image: text("image"),
  createdAt: created(),
  updatedAt: updated(),
});

export const session = pgTable("session", {
  id: text("id").primaryKey(),
  expiresAt: date("expires_at").notNull(),
  token: text("token").notNull().unique(),
  createdAt: created(),
  updatedAt: updated(),
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
}, (table) => [index("auth_sessions_user").on(table.userId)]);

export const account = pgTable("account", {
  id: text("id").primaryKey(),
  accountId: text("account_id").notNull(),
  providerId: text("provider_id").notNull(),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  accessToken: text("access_token"),
  refreshToken: text("refresh_token"),
  idToken: text("id_token"),
  accessTokenExpiresAt: date("access_token_expires_at"),
  refreshTokenExpiresAt: date("refresh_token_expires_at"),
  scope: text("scope"),
  password: text("password"),
  createdAt: created(),
  updatedAt: updated(),
}, (table) => [index("auth_accounts_user").on(table.userId)]);

export const verification = pgTable("verification", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: date("expires_at").notNull(),
  createdAt: created(),
  updatedAt: updated(),
}, (table) => [index("auth_verifications_identifier").on(table.identifier)]);

export const folders = pgTable("folders", {
  id: uuid("id").defaultRandom().primaryKey(),
  ownerId: text("owner_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  parentId: uuid("parent_id").references((): AnyPgColumn => folders.id, { onDelete: "set null" }),
  name: text("name").notNull(),
  createdAt: created(),
}, (table) => [index("folders_owner").on(table.ownerId), index("folders_parent").on(table.parentId)]);

export const decks = pgTable("decks", {
  id: uuid("id").defaultRandom().primaryKey(),
  ownerId: text("owner_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  folderId: uuid("folder_id").references(() => folders.id, { onDelete: "set null" }),
  content: jsonb("content").$type<DeckDraft>().notNull(),
  updatedAt: updated(),
}, (table) => [index("decks_owner").on(table.ownerId), index("decks_folder").on(table.folderId)]);

const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => "bytea" });

export const images = pgTable("images", {
  id: uuid("id").defaultRandom().primaryKey(),
  ownerId: text("owner_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  digest: text("digest").notNull(),
  data: bytea("data").notNull(),
  createdAt: created(),
}, (table) => [unique().on(table.ownerId, table.digest)]);

export const audioFiles = pgTable("audio_files", {
  id: uuid("id").defaultRandom().primaryKey(),
  ownerId: text("owner_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  digest: text("digest").notNull(),
  mimeType: text("mime_type").notNull(),
  data: bytea("data").notNull(),
  createdAt: created(),
}, (table) => [unique().on(table.ownerId, table.digest)]);

export const rooms = pgTable("rooms", {
  id: uuid("id").defaultRandom().primaryKey(),
  deckId: uuid("deck_id").notNull().references(() => decks.id, { onDelete: "cascade" }),
  ownerId: text("owner_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  code: text("code"),
  content: jsonb("content").$type<DeckInput>().notNull(),
  slideIndex: integer("slide_index").notNull().default(-1),
  closed: boolean("closed").notNull().default(false),
  revealed: boolean("revealed").notNull().default(false),
  deadline: date("deadline"),
  slideStates: jsonb("slide_states").$type<Record<string, SlideState>>().notNull().default({}),
  spotlightId: uuid("spotlight_id"),
  questionsPaused: boolean("questions_paused").notNull().default(false),
  showJoinCode: boolean("show_join_code").notNull().default(true),
  showInstructions: boolean("show_instructions").notNull().default(false),
  moderatorDigest: text("moderator_digest"),
  resultShare: jsonb("result_share").$type<{ nonce: string; indices: number[] }>(),
  archivedBeforeReset: boolean("archived_before_reset").notNull().default(false),
  startedAt: date("started_at").notNull().defaultNow(),
  expiresAt: date("expires_at"),
  endedAt: date("ended_at"),
}, (table) => [
  unique("rooms_code").on(table.code),
  uniqueIndex("rooms_active_deck").on(table.deckId).where(sql`${table.endedAt} IS NULL`),
  index("rooms_expiry").on(table.expiresAt),
  index("rooms_ended").on(table.endedAt),
]);

export const participants = pgTable("participants", {
  roomId: uuid("room_id").notNull().references(() => rooms.id, { onDelete: "cascade" }),
  key: text("key").notNull(),
  number: integer("number").notNull(),
  name: text("name"),
  handoffId: uuid("handoff_id"),
}, (table) => [primaryKey({ columns: [table.roomId, table.key] }), unique().on(table.roomId, table.number)]);

export const reactions = pgTable("reactions", {
  roomId: uuid("room_id").notNull().references(() => rooms.id, { onDelete: "cascade" }),
  slideIndex: integer("slide_index").notNull(),
  participantKey: text("participant_key").notNull(),
  kind: text("kind").$type<ReactionKind>().notNull(),
}, (table) => [primaryKey({ columns: [table.roomId, table.slideIndex, table.participantKey, table.kind] })]);

export const answers = pgTable("answers", {
  id: uuid("id").defaultRandom().primaryKey(),
  roomId: uuid("room_id").notNull().references(() => rooms.id, { onDelete: "cascade" }),
  slideIndex: integer("slide_index").notNull(),
  participantKey: text("participant_key").notNull(),
  entryIndex: integer("entry_index").notNull().default(0),
  choice: integer("choice"),
  selections: jsonb("selections").$type<NumericAnswer>(),
  body: text("body"),
  status: text("status").$type<TextStatus>().notNull(),
  correct: boolean("correct").notNull().default(false),
  speedPoints: integer("speed_points"),
  publishedAt: date("published_at"),
}, (table) => [unique("answers_participant_entry_unique").on(table.roomId, table.slideIndex, table.participantKey, table.entryIndex)]);

export const responseVotes = pgTable("response_votes", {
  answerId: uuid("answer_id").notNull().references(() => answers.id, { onDelete: "cascade" }),
  participantKey: text("participant_key").notNull(),
  votes: integer("votes").notNull(),
}, (table) => [
  primaryKey({ columns: [table.answerId, table.participantKey] }),
  check("response_votes_positive", sql`${table.votes} > 0`),
]);

export const wordEntries = pgTable("word_entries", {
  id: uuid("id").defaultRandom().primaryKey(),
  answerId: uuid("answer_id").notNull().references(() => answers.id, { onDelete: "cascade" }),
  position: integer("position").notNull(),
  body: text("body").notNull(),
  status: text("status").$type<TextStatus>().notNull().default("pending"),
}, (table) => [unique().on(table.answerId, table.position)]);

export const questions = pgTable("questions", {
  id: uuid("id").defaultRandom().primaryKey(),
  roomId: uuid("room_id").notNull().references(() => rooms.id, { onDelete: "cascade" }),
  participantKey: text("participant_key").notNull(),
  body: text("body").notNull(),
  status: text("status").$type<QuestionStatus>().notNull().default("pending"),
  slideIndex: integer("slide_index"),
  createdAt: created(),
}, (table) => [index("questions_room").on(table.roomId)]);

export const votes = pgTable("votes", {
  questionId: uuid("question_id").notNull().references(() => questions.id, { onDelete: "cascade" }),
  participantKey: text("participant_key").notNull(),
}, (table) => [primaryKey({ columns: [table.questionId, table.participantKey] })]);

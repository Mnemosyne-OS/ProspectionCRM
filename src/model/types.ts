/**
 * ProspectionCRM record shapes (doc 198 §5, §10, §11).
 *
 * Every optional field is ABSENT when nobody typed it and no registry gave it:
 * never `0`, never `''`. The core knows no country: a record carries its ISO
 * code, its registry id and a sector `{ scheme, code, nace4 }`.
 * `schema` travels in every file so a later version can read an older one.
 */
import type { CompanyHit } from '../countries/types';
import type { Icp } from './icp';

export const PROSPECT_SCHEMA = 1 as const;
export const SETTINGS_SCHEMA = 1 as const;

/** Where a company stands with us. "doNotContact" is kept so a new search never brings it back. */
export const LIFECYCLES = ['prospect', 'client', 'doNotContact'] as const;
export type Lifecycle = typeof LIFECYCLES[number];

export const ACTIVITY_KINDS = ['note', 'call', 'email', 'meeting'] as const;
export type ActivityKind = typeof ACTIVITY_KINDS[number];

export interface Activity {
  id: string;
  /** ISO date-time. */
  at: string;
  kind: ActivityKind;
  text: string;
}

export interface FollowUp {
  /** Local calendar day, YYYY-MM-DD. */
  date: string;
  note?: string;
  /** True only once the host agenda REPORTED the event as added. */
  inAgenda?: boolean;
}

/** Where the company's facts come from, so the person can always say it (GDPR, doc 198 §6). */
export interface Provenance {
  /** i18n key of the registry, or "manual". */
  registry: string;
  /** ISO date-time the facts were read. */
  at: string;
  url?: string;
}

/**
 * What the company's own website said, read on the person's click (doc 198 §12).
 * Proposals only: nothing here is copied into the contact fields until the
 * person picks it. `verified` = the record's registry id is written on a page.
 */
export interface SiteRead {
  at: string;
  url: string;
  verified: boolean;
  pages: { url: string; status: 'ok' | string; truncated?: true }[];
  /** `otherDomain`: not the site's domain (its host, a group sibling), listed after the site's own. */
  emails: { value: string; kind: 'generic' | 'personal'; source: string; otherDomain?: true }[];
  /** `legalPage`: read on the legal notice, where the web host's number often sits; listed after. */
  phones: { value: string; source: string; legalPage?: true }[];
  protectedEmails?: number;
  /**
   * Not proven by the registry id, but its pages NAME the company ('name'), and
   * its town too ('nameAndCity'): a probable site (doc 198 §18.11). It may be a
   * namesake's, so nothing read on it is used before the person confirms.
   */
  named?: 'name' | 'nameAndCity';
  /** ISO date-time the person said « this is their site » about an unverified read. */
  confirmedAt?: string;
}

/**
 * How well the company fits the person's offer, said by the model on a click
 * (doc 198 §14). A score is never invented: no call, no qualification.
 */
export interface Qualification {
  /** 1 (does not fit) to 5 (fits very well). */
  score: number;
  reason: string;
  at: string;
  /** The offer text it was judged against, so a changed offer shows the score as stale. */
  offer: string;
}

/**
 * A licence code given to a partner (doc 198 §15): a note of what left, made
 * in the Founders Console by a human. The app never creates, checks or sends one.
 */
export interface LicenceGiven {
  code: string;
  /** ISO date-time the person recorded it. */
  at: string;
  note?: string;
}

/**
 * One Google Maps lookup. `found` absent = Maps had no place for the query.
 * Maps may answer a namesake: its website becomes the company's only through
 * the site reader's registry-id check.
 */
export interface PlacesLookup {
  at: string;
  query: string;
  location: string;
  found?: { title: string; website?: string; phone?: string; address?: string; mapsUrl?: string; rating?: number; category?: string };
}

/** A first message the person edits and sends themselves (doc 198 §14). Never sent by the app. */
export interface Draft {
  subject: string;
  body: string;
  at: string;
}

/**
 * What to say on the phone (doc 198 §18): written by the model from the
 * registry's facts, edited by the person. Read aloud by a human, never by the app.
 */
export interface CallScript {
  /** The first sentence, said once the right person is on the line. */
  opening: string;
  /** Two to four arguments, one line each. */
  points: string[];
  /** What the company may answer, and a reply to each. */
  objections: { objection: string; reply: string }[];
  /** The question that ends the call with a next step. */
  close: string;
  at: string;
}

/**
 * Where the first contact stands (doc 198 §18). `sent` is said by the person,
 * or by the host when IT sent the message the person approved (§18.2).
 * `unknown`: the host got no answer in time from the mail server, so the
 * message may have gone; only the person can say which, after a look at their
 * sent mail. It is never sent again on its own.
 */
export const OUTREACH_STATES = ['sent', 'replied', 'unknown'] as const;
export type OutreachState = typeof OUTREACH_STATES[number];

export interface Outreach {
  state: OutreachState;
  channel: 'email' | 'call';
  /** The address or number it went to, as it was then. */
  to?: string;
  subject?: string;
  /** ISO date-time the person said it left. */
  sentAt: string;
  /** ISO date-time the person recorded an answer. */
  repliedAt?: string;
  /** The stage the record was on when « sent » moved it forward, so taking « sent » back puts it there again. */
  fromStage?: string;
  /** The follow-up day « sent » set by itself (none existed), so taking « sent » back removes that one only. */
  autoFollowUp?: string;
  /**
   * A message from the address written to reached the person's inbox after the
   * send (the host said so: an address and a time, nothing of the message).
   * ⚠️ It may be an automatic reply: only the person says it is an answer.
   * `dismissedAt` = the arrival time of the message the person said was NOT
   * one; a later message raises the question again.
   */
  inbound?: { at: string; dismissedAt?: string };
  /**
   * The HOST answered « sent » for this message (§18.2): a fact, not something
   * the person said. It cannot be taken back as « it did not leave after all ».
   */
  byHost?: true;
}

/** The legal ground for processing this record. Only legitimate interest exists for now (B2B). */
export type LegalBasis = 'legitimateInterest';

export interface Prospect {
  schema: typeof PROSPECT_SCHEMA;
  /** `<country>-<registryId>` lower-cased for a registry record, a random id for a manual one. */
  id: string;
  /** The registry facts, as read (absent fields stay absent). */
  company: CompanyHit;
  lifecycle: Lifecycle;
  pipelineId: string;
  stageId: string;
  /** Typed by the person, never by the registry. */
  website?: string;
  email?: string;
  phone?: string;
  contactName?: string;
  tags: string[];
  activities: Activity[];
  followUp?: FollowUp;
  siteRead?: SiteRead;
  qualification?: Qualification;
  draft?: Draft;
  callScript?: CallScript;
  outreach?: Outreach;
  /**
   * ISO date-time the person said nothing left to this company (a « sent »
   * taken back, or « nothing left » on a record held back). E-mail lines of
   * the history up to then no longer hold a first message back (§18.2).
   */
  contactCleared?: string;
  /** Licence codes handed to this partner, as the person pasted them. Never minted here. */
  licences: LicenceGiven[];
  /** What Google Maps said through Apify, on the person's click (doc 198 §16). Proposals only. */
  placesLookup?: PlacesLookup;
  provenance: Provenance;
  legalBasis: LegalBasis;
  createdAt: string;
  updatedAt: string;
}

export interface Stage {
  id: string;
  /** The person's own word, stored as data. Starter stages carry an i18n key instead until renamed. */
  label?: string;
  labelKey?: string;
}

export interface Pipeline {
  id: string;
  label?: string;
  labelKey?: string;
  stages: Stage[];
}

export interface BookSettings {
  schema: typeof SETTINGS_SCHEMA;
  pipelines: Pipeline[];
  /** ISO code of the country searched last, so the search opens where it was left. */
  country: string;
  /** Sets of sector codes the person saved and named, per country. */
  sectorGroups: SavedSectorGroup[];
  /**
   * What the person sells and to whom, in their words: the yardstick the
   * model scores a company against and the base of every draft. Absent until typed.
   */
  offer?: string;
  /** The signature put under a draft. Absent until typed. */
  signature?: string;
  /** Ideal Customer Profiles the person saved (doc 198 §17). */
  icps: Icp[];
}

export interface SavedSectorGroup {
  id: string;
  label: string;
  country: string;
  codes: string[];
}

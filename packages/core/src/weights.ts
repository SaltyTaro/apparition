// Weights_Config: the single, deeply frozen object that holds every point value, threshold and
// phrase list used by the Signals, the Scorer, the Token_Generator and the Describer
// (requirements.md, Requirement 12.1). Pure_Module: no I/O, no clock, no randomness. Times are
// written as `Date.UTC(...)` literals.
//
// Point values are signed integers added to `rawScore`. The `alive` points are negative because
// signs of life lower the score (Requirement 20). A "day" is exactly 86,400,000 ms.

/** Point values and thresholds for the `age` Signal (Requirement 13). */
export interface AgeWeights {
  /** Posting_Age, in Days, below which the signal gives 0 points. Unit: Days. */
  readonly noneUnderDays: number;
  /** Posting_Age, in Days, at the end of the first linear ramp (inclusive). Unit: Days. */
  readonly midDays: number;
  /** Posting_Age, in Days, at or above which the signal gives `maxPoints`. Unit: Days. */
  readonly maxDays: number;
  /** Points reached at `midDays`, the top of the first ramp. Unit: integer points. */
  readonly midPoints: number;
  /** Points given at or above `maxDays`, the most the signal can give. Unit: integer points. */
  readonly maxPoints: number;
}

/** Point value and thresholds for the `refreshed` Signal (Requirement 14). */
export interface RefreshedWeights {
  /** Points given when an old posting was updated recently. Unit: integer points. */
  readonly points: number;
  /** Largest `now − updatedAt` that counts as a recent update (inclusive). Unit: Days. */
  readonly withinDays: number;
  /** Posting_Age that must be exceeded (strictly) for an update to count. Unit: Days. */
  readonly olderThanDays: number;
}

/** Point values and thresholds for the `clones` Signal (Requirement 15). */
export interface ClonesWeights {
  /** Points given when the clone count is from `smallMin` to `largeMin − 1`. Unit: integer points. */
  readonly smallPoints: number;
  /** Points given when the clone count is `largeMin` or more. Unit: integer points. */
  readonly largePoints: number;
  /** Smallest clone count that gives `smallPoints`. Unit: postings. */
  readonly smallMin: number;
  /** Smallest clone count that gives `largePoints`. Unit: postings. */
  readonly largeMin: number;
}

/** Point value, phrase list and quote window for the `evergreen` Signal (Requirement 16). */
export interface EvergreenWeights {
  /** Points given when any evergreen phrase matches, however many match. Unit: integer points. */
  readonly points: number;
  /**
   * Phrases that describe a talent pool rather than an opening, matched as a Phrase_Match.
   * Evidence is listed in this order. Unit: lower-case phrases.
   */
  readonly phrases: readonly string[];
  /** Characters of Normalized_Text kept before and after a match in `quote`. Unit: characters. */
  readonly quoteRadius: number;
}

/** Point value, start date, location markers and source for the `ontario` Signal (Requirement 17). */
export interface OntarioWeights {
  /** Points given for a missing existing-vacancy statement on an Ontario posting. Unit: integer points. */
  readonly points: number;
  /**
   * First instant at which the signal can fire: the date the Ontario ESA publicly advertised
   * job posting rules came into force. Unit: Epoch_Ms (UTC).
   */
  readonly inForceFrom: number;
  /**
   * Location phrases that mark a location string as being in Ontario (Requirement 17.1),
   * matched case-insensitively as a Phrase_Match. A bare "London" is deliberately absent.
   * Unit: phrases.
   */
  readonly markersOntario: readonly string[];
  /**
   * Location phrases that mark a location string as outside Ontario (Requirement 17.3), matched
   * case-insensitively as a Phrase_Match; any match excludes the string. Unit: phrases.
   */
  readonly markersNonOntario: readonly string[];
  /**
   * Upper-case two-letter United States state, district and territory codes. A location string
   * with a comma, optional spaces and one of these codes, and no upper-case "ON" token after a
   * comma or space, is not an Ontario_Location (Requirement 17.3). Unit: postal codes.
   */
  readonly usStateCodes: readonly string[];
  /** Source cited by the "25+ employees" evidence item (Requirement 17.6). Unit: https URL. */
  readonly sourceUrl: string;
  /** When Apparition last retrieved `sourceUrl` and checked its content. Unit: Epoch_Ms (UTC). */
  readonly sourceRetrievedAt: number;
}

/** Point value and thresholds for the `reposted` Signal (Requirement 18). */
export interface RepostedWeights {
  /** Points given when archived records show a repost or a long listing, at most once. Unit: integer points. */
  readonly points: number;
  /** Smallest number of distinct archived posting ids with the same title that counts. Unit: posting ids. */
  readonly distinctIdsMin: number;
  /** Shortest continuous archived listing span (`to − from`, inclusive) that counts. Unit: Days. */
  readonly continuousDays: number;
}

/** Point value and window for the `layoffs` Signal (Requirement 19). */
export interface LayoffsWeights {
  /** Points given when a matched WARN notice falls in the window. Unit: integer points. */
  readonly points: number;
  /** Window before `now` (inclusive at both ends) in which a notice date counts. Unit: Days. */
  readonly windowDays: number;
}

/** Point values and threshold for the `alive` Signal, signs of life (Requirement 20). */
export interface AliveWeights {
  /** Points added (negative) when Posting_Age is under `freshUnderDays`. Unit: integer points. */
  readonly freshPoints: number;
  /** Points added (negative), once, for an Affirmative_Vacancy_Statement. Unit: integer points. */
  readonly vacancyPoints: number;
  /** Points added (negative) for a valid Pay_Range. Unit: integer points. */
  readonly payPoints: number;
  /** Posting_Age below which (strictly) a posting counts as fresh. Unit: Days. */
  readonly freshUnderDays: number;
}

/** Every point value, threshold and phrase list used by Apparition's scoring (Requirement 12.1). */
export interface WeightsConfig {
  /** Weights for the `age` Signal. */
  readonly age: AgeWeights;
  /** Weights for the `refreshed` Signal. */
  readonly refreshed: RefreshedWeights;
  /** Weights for the `clones` Signal. */
  readonly clones: ClonesWeights;
  /** Weights and phrases for the `evergreen` Signal. */
  readonly evergreen: EvergreenWeights;
  /** Weights, markers and source for the `ontario` Signal. */
  readonly ontario: OntarioWeights;
  /** Weights for the `reposted` Signal. */
  readonly reposted: RepostedWeights;
  /** Weights for the `layoffs` Signal. */
  readonly layoffs: LayoffsWeights;
  /** Weights for the `alive` Signal. */
  readonly alive: AliveWeights;
  /**
   * Affirmative_Vacancy_Phrases: phrases that state a posting is for an existing vacancy,
   * matched as a Phrase_Match in the title or description. Unit: lower-case phrases.
   */
  readonly affirmativeVacancyPhrases: readonly string[];
  /**
   * Negative_Vacancy_Phrases: phrases that state a posting is not for an existing vacancy,
   * matched as a Phrase_Match in the title or description. Unit: lower-case phrases.
   */
  readonly negativeVacancyPhrases: readonly string[];
  /**
   * Canonical_Vacancy_Sentence: an existing-vacancy statement that, appended to any text, adds an
   * affirmative match and no evergreen or negative match (Requirement 20.7). Unit: sentence.
   */
  readonly canonicalVacancySentence: string;
  /**
   * Trailing corporate-suffix words the Token_Generator strips from company names
   * (Requirement 11.3). Unit: lower-case words.
   */
  readonly companySuffixes: readonly string[];
  /** Coverage_Statement included in every verdict description (Requirement 25.4). Unit: sentence. */
  readonly coverageStatement: string;
  /** Next_Step_Sentence included for Haunted and Likely ghost verdicts (Requirement 25.5). Unit: sentence. */
  readonly nextStepSentence: string;
}

/** Freezes `value` and every object and array reachable from it. Pure; returns its argument. */
function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) {
      deepFreeze((value as Record<string, unknown>)[key]);
    }
  }
  return value;
}

/** The exported Weights_Config. Frozen at every level; see {@link WeightsConfig} for each field. */
export const WEIGHTS: WeightsConfig = deepFreeze<WeightsConfig>({
  age: {
    noneUnderDays: 30,
    midDays: 180,
    maxDays: 365,
    midPoints: 35,
    maxPoints: 40,
  },
  refreshed: {
    points: 10,
    withinDays: 7,
    olderThanDays: 60,
  },
  clones: {
    smallPoints: 10,
    largePoints: 15,
    smallMin: 3,
    largeMin: 10,
  },
  evergreen: {
    points: 15,
    phrases: [
      "talent community",
      "talent pipeline",
      "candidate pipeline",
      "future opportunities",
      "future opening",
      "general application",
      "always accepting",
      "no current opening",
      "no current openings",
    ],
    quoteRadius: 60,
  },
  ontario: {
    points: 10,
    inForceFrom: Date.UTC(2026, 0, 1, 0, 0, 0), // 2026-01-01T00:00:00Z
    markersOntario: [
      "Ontario",
      "ON, Canada",
      "London, ON",
      "London ON",
      "Toronto",
      "Ottawa",
      "Mississauga",
      "Waterloo",
      "Kitchener",
      "Hamilton",
      "Markham",
      "Vaughan",
      "Brampton",
    ],
    markersNonOntario: [
      "California",
      "USA",
      "U.S.",
      "US",
      "United States",
      "New Zealand",
      "NZ",
      "Waikato",
      "Bermuda",
      "United Kingdom",
      "UK",
      "England",
      "Belgium",
    ],
    usStateCodes: [
      // The 50 states.
      "AL", "AK", "AZ", "AR", "CA", "CO", "CT", "DE", "FL", "GA",
      "HI", "ID", "IL", "IN", "IA", "KS", "KY", "LA", "ME", "MD",
      "MA", "MI", "MN", "MS", "MO", "MT", "NE", "NV", "NH", "NJ",
      "NM", "NY", "NC", "ND", "OH", "OK", "OR", "PA", "RI", "SC",
      "SD", "TN", "TX", "UT", "VT", "VA", "WA", "WV", "WI", "WY",
      // District of Columbia and the inhabited territories.
      "DC", "AS", "GU", "MP", "PR", "VI",
    ],
    sourceUrl:
      "https://www.ontario.ca/document/your-guide-employment-standards-act-0/requirements-related-publicly-advertised-job",
    sourceRetrievedAt: Date.UTC(2026, 11, 3, 19, 3, 0), // 2026-12-03T19:03:00Z
  },
  reposted: {
    points: 15,
    distinctIdsMin: 2,
    continuousDays: 183,
  },
  layoffs: {
    points: 10,
    windowDays: 180,
  },
  alive: {
    freshPoints: -10,
    vacancyPoints: -10,
    payPoints: -5,
    freshUnderDays: 14,
  },
  affirmativeVacancyPhrases: [
    "existing vacancy",
    "existing position",
    "existing role",
    "is a backfill",
  ],
  negativeVacancyPhrases: [
    "not an existing vacancy",
    "not for an existing vacancy",
    "not an existing position",
    "not an existing role",
    "newly created position",
    "newly created role",
    "net new position",
    "net new role",
  ],
  canonicalVacancySentence: "This posting is for an existing vacancy.",
  companySuffixes: [
    "inc",
    "incorporated",
    "llc",
    "llp",
    "lp",
    "ltd",
    "limited",
    "corp",
    "corporation",
    "co",
    "company",
    "plc",
    "gmbh",
    "ag",
    "sa",
  ],
  coverageStatement:
    "Apparition covers most startups and tech companies that use Greenhouse, Lever or Ashby, and can't read other job boards yet.",
  nextStepSentence:
    "Next step: ask the recruiter whether this role is an existing vacancy and when they expect to make a hire.",
});

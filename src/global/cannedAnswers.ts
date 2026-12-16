/**
 * Filly has no question-answering backend yet, so the global chat answers
 * from this fixed list. Each value is an i18n key in public/locale/en.json.
 */
const TOPICS: ReadonlyArray<{ words: readonly string[]; answer: string }> = [
  {
    words: ["santa", "christmas", "xmas", "gift", "present", "snow"],
    answer: "santa_says_you_ve_been_a_great_health_worker_this_year",
  },
  {
    words: ["who are you", "what are you", "your name", "filly"],
    answer: "i_m_filly_care_s_helper_i_fill_forms_from_your_voice",
  },
  {
    words: ["patient"],
    answer: "find_patients_from_the_patients_page_in_the_sidebar",
  },
  {
    words: ["encounter", "admission", "visit"],
    answer: "open_a_patient_and_pick_an_encounter_to_see_its_notes_and_forms",
  },
  {
    words: ["appointment", "schedule", "book", "slot"],
    answer: "book_and_manage_appointments_from_the_appointments_page",
  },
  {
    words: ["file", "upload", "document", "photo", "audio"],
    answer: "patient_files_live_in_the_files_tab_of_each_patient",
  },
  {
    words: ["form", "questionnaire", "fill", "scribe", "voice", "record"],
    answer: "open_a_questionnaire_and_i_ll_help_you_fill_it_by_voice",
  },
  {
    words: ["hello", "hi", "hey", "good morning", "good evening"],
    answer: "ho_ho_ho_hi_there_i_m_filly",
  },
];

const CHRISTMAS_LINES = [
  "i_don_t_know_that_one_yet_but_merry_christmas",
  "jingle_bells_charts_are_filled_all_the_forms_are_done",
  "stay_warm_drink_water_and_wash_your_hands",
  "i_m_still_learning_ask_me_again_after_the_holidays",
  "even_santa_double_checks_his_list_and_so_should_you",
] as const;

/** Whole-word match, allowing a plural or -ing ending ("patients", "booking"). */
function mentions(text: string, word: string): boolean {
  return new RegExp(`\\b${word}(s|es|ing)?\\b`).test(text);
}

const GIFT_NOTES = [
  "you_found_a_gift_merry_christmas",
  "a_gift_for_the_best_team_in_the_hospital",
  "ho_ho_ho_thank_you_for_caring",
  "this_one_s_full_of_warm_wishes",
] as const;

/** The i18n key of the note inside the `n`th opened gift. */
export function giftNoteKey(n: number): string {
  return GIFT_NOTES[n % GIFT_NOTES.length];
}

/**
 * The i18n key of Filly's answer to `question`. Unmatched questions rotate
 * through the Christmas lines by `turn`, so repeats don't sound stuck.
 */
export function answerKeyFor(question: string, turn: number): string {
  const text = question.toLowerCase();
  const topic = TOPICS.find(({ words }) =>
    words.some((word) => mentions(text, word)),
  );
  return topic?.answer ?? CHRISTMAS_LINES[turn % CHRISTMAS_LINES.length];
}

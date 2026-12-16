/**
 * What the global Filly says: a gift line when it tosses gifts, and now and
 * then on its own a fact about CARE or a Christmas wish, in turn. Each value
 * is an i18n key in public/locale/en.json.
 */
const CARE_FACTS = [
  "care_is_an_open_source_emr_and_hospital_management_system",
  "care_has_been_a_verified_digital_public_good_since_2021",
  "care_is_free_and_open_source_under_the_mit_license",
  "care_can_track_beds_icus_ventilators_and_oxygen_in_real_time",
  "care_supports_telemedicine_and_triage",
  "care_can_show_live_video_and_vitals_of_patients",
  "care_can_be_extended_with_plugins_just_like_me",
  "care_is_translated_into_many_languages_through_crowdin",
  "care_s_web_app_is_built_with_react_and_typescript",
  "care_s_web_app_is_tested_end_to_end_with_playwright",
  "care_s_goal_better_easier_to_reach_public_healthcare_with_digital_tools",
] as const;

const CHRISTMAS_LINES = [
  "merry_christmas_from_all_of_us_at_care",
  "wishing_you_a_calm_shift_and_a_cosy_christmas",
  "santa_says_your_charts_are_on_the_nice_list",
  "may_your_coffee_be_hot_and_your_queue_be_short",
  "happy_holidays_you_make_healthcare_brighter",
  "take_a_break_and_grab_some_christmas_cake",
] as const;

const GIFT_LINES = [
  "here_a_little_gift_for_you",
  "catch_merry_christmas",
  "special_delivery_from_filly",
  "ho_ho_ho_presents_for_everyone",
  "gifts_for_the_best_team_in_the_hospital",
  "give_the_gifts_a_nudge_they_re_all_yours",
] as const;

export interface FillyLine {
  kind: "fact" | "wish" | "gift";
  key: string;
}

/** What Filly says as the `n`th batch of gifts flies out. */
export function giftLine(n: number): FillyLine {
  return { kind: "gift", key: GIFT_LINES[n % GIFT_LINES.length] };
}

/** Filly's `n`th line on its own: a CARE fact, then a wish, and so on. */
export function chatterLine(n: number): FillyLine {
  const turn = Math.floor(n / 2);
  return n % 2 === 0
    ? { kind: "fact", key: CARE_FACTS[turn % CARE_FACTS.length] }
    : { kind: "wish", key: CHRISTMAS_LINES[turn % CHRISTMAS_LINES.length] };
}

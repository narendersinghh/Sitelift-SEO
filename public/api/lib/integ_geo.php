<?php
declare(strict_types=1);

/*
 * ISO 3166-1 country and ISO 639-1 language codes to Google Ads constants.
 *
 * Countries: Google's country criterion ids (geoTargetConstants/<id>, from the geotargets CSV Google publishes
 * at developers.google.com/google-ads/api/data/geotargets) are 2000 + the ISO 3166-1 numeric code, for example
 * United States 840 -> 2840, India 356 -> 2356. The table below stores the ISO numeric codes; the 20 ids already
 * used by the Market module (market.php, MARKET_LOCATIONS, checked against DataForSEO, which uses the same
 * Google ids) all match this rule. For a country missing here, call POST /vNN/geoTargetConstants:suggest.
 *
 * Languages: Google Ads language criterion ids (languageConstants/<id>) from Google's "Language codes" table
 * (developers.google.com/google-ads/api/data/codes-formats#languages; the full list is also available through
 * GoogleAdsService: SELECT language_constant.id, language_constant.code FROM language_constant).
 * Both tables are bundled so no lookup call is needed; neither could be re-fetched from this sandbox, so a
 * one-off check with GoogleAdsService is listed under "Not verified" in docs/INTEGRATIONS.md.
 */

/** ISO alpha-2 (lower case) => [name, ISO 3166-1 numeric]. 100 countries. */
const INTEG_COUNTRIES = [
    'us' => ['United States', 840], 'in' => ['India', 356], 'gb' => ['United Kingdom', 826], 'ae' => ['United Arab Emirates', 784],
    'ca' => ['Canada', 124], 'au' => ['Australia', 36], 'de' => ['Germany', 276], 'fr' => ['France', 250], 'es' => ['Spain', 724],
    'br' => ['Brazil', 76], 'it' => ['Italy', 380], 'nl' => ['Netherlands', 528], 'sg' => ['Singapore', 702], 'sa' => ['Saudi Arabia', 682],
    'jp' => ['Japan', 392], 'se' => ['Sweden', 752], 'ch' => ['Switzerland', 756], 'pl' => ['Poland', 616], 'tr' => ['Turkey', 792],
    'id' => ['Indonesia', 360], 'my' => ['Malaysia', 458], 'th' => ['Thailand', 764], 'vn' => ['Vietnam', 704], 'ph' => ['Philippines', 608],
    'pk' => ['Pakistan', 586], 'bd' => ['Bangladesh', 50], 'nz' => ['New Zealand', 554], 'za' => ['South Africa', 710], 'eg' => ['Egypt', 818],
    'ng' => ['Nigeria', 566], 'ke' => ['Kenya', 404], 'ar' => ['Argentina', 32], 'mx' => ['Mexico', 484], 'co' => ['Colombia', 170],
    'cl' => ['Chile', 152], 'pe' => ['Peru', 604], 'kr' => ['South Korea', 410], 'tw' => ['Taiwan', 158], 'hk' => ['Hong Kong', 344],
    'il' => ['Israel', 376], 'ie' => ['Ireland', 372], 'no' => ['Norway', 578], 'dk' => ['Denmark', 208], 'fi' => ['Finland', 246],
    'be' => ['Belgium', 56], 'at' => ['Austria', 40], 'pt' => ['Portugal', 620], 'gr' => ['Greece', 300], 'cz' => ['Czechia', 203],
    'ro' => ['Romania', 642], 'hu' => ['Hungary', 348], 'ua' => ['Ukraine', 804], 'qa' => ['Qatar', 634], 'kw' => ['Kuwait', 414],
    'om' => ['Oman', 512], 'bh' => ['Bahrain', 48], 'lk' => ['Sri Lanka', 144], 'np' => ['Nepal', 524], 'ma' => ['Morocco', 504],
    'dz' => ['Algeria', 12], 'tn' => ['Tunisia', 788], 'gh' => ['Ghana', 288], 'et' => ['Ethiopia', 231], 'tz' => ['Tanzania', 834],
    'ug' => ['Uganda', 800], 'ec' => ['Ecuador', 218], 've' => ['Venezuela', 862], 'cr' => ['Costa Rica', 188], 'pa' => ['Panama', 591],
    'uy' => ['Uruguay', 858], 'is' => ['Iceland', 352], 'lu' => ['Luxembourg', 442], 'hr' => ['Croatia', 191], 'bg' => ['Bulgaria', 100],
    'sk' => ['Slovakia', 703], 'si' => ['Slovenia', 705], 'rs' => ['Serbia', 688], 'ee' => ['Estonia', 233], 'lv' => ['Latvia', 428],
    'lt' => ['Lithuania', 440], 'cy' => ['Cyprus', 196], 'mt' => ['Malta', 470], 'ru' => ['Russia', 643], 'cn' => ['China', 156],
    'jo' => ['Jordan', 400], 'lb' => ['Lebanon', 422], 'iq' => ['Iraq', 368], 'kz' => ['Kazakhstan', 398], 'do' => ['Dominican Republic', 214],
    'gt' => ['Guatemala', 320], 'bo' => ['Bolivia', 68], 'py' => ['Paraguay', 600], 'mm' => ['Myanmar', 104], 'kh' => ['Cambodia', 116],
    'zw' => ['Zimbabwe', 716], 'zm' => ['Zambia', 894], 'cm' => ['Cameroon', 120], 'ci' => ["Cote d'Ivoire", 384], 'sn' => ['Senegal', 686],
];

/** ISO 639-1 (lower case) => [name, Google Ads language criterion id]. 51 languages. */
const INTEG_LANGUAGES = [
    'en' => ['English', 1000], 'de' => ['German', 1001], 'fr' => ['French', 1002], 'es' => ['Spanish', 1003], 'it' => ['Italian', 1004],
    'ja' => ['Japanese', 1005], 'da' => ['Danish', 1009], 'nl' => ['Dutch', 1010], 'fi' => ['Finnish', 1011], 'ko' => ['Korean', 1012],
    'no' => ['Norwegian', 1013], 'pt' => ['Portuguese', 1014], 'sv' => ['Swedish', 1015], 'zh-cn' => ['Chinese (simplified)', 1017],
    'zh-tw' => ['Chinese (traditional)', 1018], 'ar' => ['Arabic', 1019], 'bg' => ['Bulgarian', 1020], 'cs' => ['Czech', 1021],
    'el' => ['Greek', 1022], 'hi' => ['Hindi', 1023], 'hu' => ['Hungarian', 1024], 'id' => ['Indonesian', 1025], 'is' => ['Icelandic', 1026],
    'iw' => ['Hebrew', 1027], 'lv' => ['Latvian', 1028], 'lt' => ['Lithuanian', 1029], 'pl' => ['Polish', 1030], 'ru' => ['Russian', 1031],
    'ro' => ['Romanian', 1032], 'sk' => ['Slovak', 1033], 'sl' => ['Slovenian', 1034], 'sr' => ['Serbian', 1035], 'uk' => ['Ukrainian', 1036],
    'tr' => ['Turkish', 1037], 'ca' => ['Catalan', 1038], 'hr' => ['Croatian', 1039], 'vi' => ['Vietnamese', 1040], 'ur' => ['Urdu', 1041],
    'tl' => ['Filipino', 1042], 'et' => ['Estonian', 1043], 'th' => ['Thai', 1044], 'bn' => ['Bengali', 1056], 'fa' => ['Persian', 1064],
    'gu' => ['Gujarati', 1072], 'kn' => ['Kannada', 1086], 'ml' => ['Malayalam', 1098], 'mr' => ['Marathi', 1101], 'ms' => ['Malay', 1102],
    'pa' => ['Punjabi', 1110], 'ta' => ['Tamil', 1130], 'te' => ['Telugu', 1131],
];

/** Codes that mean the same language as a table entry. */
const INTEG_LANGUAGE_ALIASES = ['he' => 'iw', 'nb' => 'no', 'nn' => 'no', 'fil' => 'tl', 'zh' => 'zh-cn', 'zh-hans' => 'zh-cn', 'zh-hant' => 'zh-tw', 'zh-hk' => 'zh-tw', 'in' => 'id'];

/** "geoTargetConstants/2840" for "us" (also accepts "uk"); null when the country is not in the table. */
function ads_geo_constant(string $country): ?string
{
    $c = strtolower(trim($country));
    if ($c === 'uk') {
        $c = 'gb';
    }
    $row = INTEG_COUNTRIES[$c] ?? null;
    return $row ? 'geoTargetConstants/' . (2000 + (int) $row[1]) : null;
}

/** "languageConstants/1000" for "en" or "en-US"; null when unknown. */
function ads_language_constant(string $language): ?string
{
    $l = strtolower(str_replace('_', '-', trim($language)));
    $l = INTEG_LANGUAGE_ALIASES[$l] ?? $l;
    if (!isset(INTEG_LANGUAGES[$l])) {
        $base = explode('-', $l)[0];
        $l = INTEG_LANGUAGE_ALIASES[$base] ?? $base;
    }
    $row = INTEG_LANGUAGES[$l] ?? null;
    return $row ? 'languageConstants/' . $row[1] : null;
}

function integ_country_name(string $country): string
{
    return INTEG_COUNTRIES[strtolower($country)][0] ?? strtoupper($country);
}

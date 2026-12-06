import { ALL_COUNTRIES } from './geoConstants';

/** ISO alpha-2 (as stored on keywords) to the lower-case alpha-3 code Search Console reports in its country dimension. */
const ISO3: Record<string, string> = {IN:'ind',US:'usa',GB:'gbr',CA:'can',AU:'aus',DE:'deu',FR:'fra',SG:'sgp',AE:'are',SA:'sau',JP:'jpn',BR:'bra',ES:'esp',IT:'ita',NL:'nld',SE:'swe',CH:'che',PL:'pol',TR:'tur',ID:'idn',MY:'mys',TH:'tha',VN:'vnm',PH:'phl',PK:'pak',BD:'bgd',NZ:'nzl',ZA:'zaf',EG:'egy',NG:'nga',KE:'ken',AR:'arg',MX:'mex',CO:'col',CL:'chl',PE:'per',KR:'kor',TW:'twn',HK:'hkg',IL:'isr',IE:'irl',NO:'nor',DK:'dnk',FI:'fin',BE:'bel',AT:'aut',PT:'prt',GR:'grc',CZ:'cze',RO:'rou',HU:'hun',UA:'ukr',QA:'qat',KW:'kwt',OM:'omn',BH:'bhr',LK:'lka',NP:'npl',MA:'mar',DZ:'dza',TN:'tun',GH:'gha',ET:'eth',TZ:'tza',UG:'uga',EC:'ecu',VE:'ven',CR:'cri',PA:'pan',UY:'ury',IS:'isl',LU:'lux',HR:'hrv',BG:'bgr',SK:'svk',SI:'svn',RS:'srb',EE:'est',LV:'lva',LT:'ltu',CY:'cyp',MT:'mlt'};

export const countryIso3 = (code?: string) => ISO3[(code || '').toUpperCase()] || '';
export const countryName = (code?: string) => ALL_COUNTRIES.find(c => c.code === (code || '').toUpperCase())?.name || (code || '').toUpperCase() || 'Unknown country';
export const deviceLabel = (d?: string) => (d === 'desktop' ? 'Desktop' : 'Mobile');
/** e.g. "India, Mobile": the market a rank describes. */
export const marketLabel = (country?: string, device?: string) => `${countryName(country)}, ${deviceLabel(device)}`;
export const ALL_MARKETS = 'All countries and devices';

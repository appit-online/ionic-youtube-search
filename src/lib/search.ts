import { HTTP } from '@awesome-cordova-plugins/http/ngx';
import { ParserService } from './parser.service';

const YOUTUBE_URL = 'https://www.youtube.com';
const USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
// SOCS=CAI skips the EU consent page. Sent as a constant header on every
// request, so nothing has to be stored (neither localStorage nor cookie jar).
const HEADERS: { [key: string]: string } = {
  'accept-language': 'en-US,en;q=0.9',
  cookie: 'SOCS=CAI; CONSENT=YES+',
  'user-agent': USER_AGENT,
};
const DEFAULT_CLIENT_VERSION = '2.20250101.00.00';

const durationMap: { [key: string]: string } = {
  under: 'EgQQARgB',   // < 4 min
  // tslint:disable-next-line:object-literal-sort-keys
  between: 'EgQQARgD', // 4-20 min
  over: 'EgQQARgC',    // > 20 min
};

const rfc3986EncodeURIComponent = (str: string) =>
  encodeURIComponent(str).replace(/[!'()*]/g, escape);

let cachedClientVersion: string | undefined;

const unescapeHex = (s: string) =>
  s.replace(/\\x([0-9A-F]{2})/gi, (_: string, hex: string) => String.fromCharCode(parseInt(hex, 16)));

/** Extracts and parses ytInitialData from the result page (both known notations). */
function extractInitialData(html: string): any | null {
  const attempts: Array<() => string> = [
    // var ytInitialData = {...};</script>
    () => html.split('var ytInitialData = ')[1].split(';</script>')[0],
    // ytInitialData = '\x7b...';</script> (escaped string literal)
    () => unescapeHex(html.split("ytInitialData = '")[1].split("';</script>")[0]).replace(/\\\\"/g, '\\"').replace(/\\"/g, '"'),
    () => unescapeHex(html.split('ytInitialData = ')[1].split(';</script>')[0]),
  ];
  for (const attempt of attempts) {
    try {
      return JSON.parse(attempt());
    } catch (e) { /* try next notation */ }
  }
  return null;
}

/** Primary path: scrape ytInitialData from the search result page. */
async function searchViaHtml(http: HTTP, query: string, sp: string): Promise<any | null> {
  const response: any = await http.get(
    `${YOUTUBE_URL}/results?q=${rfc3986EncodeURIComponent(query)}&hl=en${sp ? '&sp=' + sp : ''}`,
    {},
    HEADERS
  );
  const html: string = response.data;

  const version = html.match(/"INNERTUBE_CONTEXT_CLIENT_VERSION":"([^"]+)"/);
  if (version) { cachedClientVersion = version[1]; }

  return extractInitialData(html);
}

/** Fallback: InnerTube search endpoint (plain JSON, no API key needed). */
async function searchViaInnerTube(http: HTTP, query: string, sp: string): Promise<any | null> {
  http.setDataSerializer('json');
  const response: any = await http.post(
    `${YOUTUBE_URL}/youtubei/v1/search?prettyPrint=false`,
    {
      context: {
        client: {
          clientName: 'WEB',
          clientVersion: cachedClientVersion || DEFAULT_CLIENT_VERSION,
          gl: 'US',
          hl: 'en',
        },
      },
      query,
      ...(sp ? { params: sp } : {}),
    },
    { ...HEADERS, 'content-type': 'application/json' }
  );
  return typeof response.data === 'string' ? JSON.parse(response.data) : response.data;
}

export async function searchVideo(
  searchString: string,
  opts?: { duration?: 'under' | 'between' | 'over' | string }
) {
  const query = searchString.trim();
  if (!query) { return []; }

  const sp = opts?.duration ? durationMap[opts.duration] || opts.duration : '';

  const http = new HTTP();
  const parserService = new ParserService();
  const parse = (data: any) =>
    data
      ? parserService.collectVideos(data).map(item => parserService.parseVideo(item)).filter(Boolean)
      : [];

  let results: any[] = [];
  let htmlError: unknown;
  try {
    results = parse(await searchViaHtml(http, query, sp));
  } catch (e) {
    htmlError = e;
  }
  if (results.length) { return results; }

  // HTML delivered nothing (layout change, consent, blocking) -> InnerTube
  try {
    return parse(await searchViaInnerTube(http, query, sp));
  } catch (e) {
    // tslint:disable-next-line:no-console
    console.error('YouTube search failed:', htmlError ?? e);
    return [];
  }
}

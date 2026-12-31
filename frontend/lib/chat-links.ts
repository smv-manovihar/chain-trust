// Prepares an assistant reply for the chat: every way it points at an app page
// becomes a Markdown link, and the pages and questions it offers become buttons.

const PAGE_NAMES: Record<string, string> = {
  "/customer": "Dashboard",
  "/customer/cabinet": "My Medicines",
  "/customer/cabinet/add": "Add Medicine",
  "/customer/prescriptions": "Prescriptions",
  "/customer/agent": "AI Agent",
  "/customer/notifications": "Notifications",
  "/customer/settings": "Settings",
  "/manufacturer": "Dashboard",
  "/manufacturer/products": "Products",
  "/manufacturer/products/new": "Add Product",
  "/manufacturer/batches": "Batches",
  "/manufacturer/batches/new": "New Batch",
  "/manufacturer/analytics": "Analytics",
  "/manufacturer/analytics/scans": "Scan Details",
  "/manufacturer/agent": "AI Agent",
  "/manufacturer/notifications": "Notifications",
  "/manufacturer/settings": "Settings",
  "/verify": "Verify Product",
};

// Pages about one medicine, batch or product
const DETAIL_PAGE =
  /^\/(?:customer\/cabinet|manufacturer\/(?:batches|products))\/[^/<>[\]{}]+$/;

const pagePath = (href: string) => href.split(/[?#]/)[0].replace(/\/$/, "");
const pageName = (href: string) => PAGE_NAMES[pagePath(href)];

/** True only for pages that exist, so a made-up route never becomes a link. */
export const isAppRoute = (href?: string): href is string => {
  if (!href) return false;
  const path = pagePath(href);
  return (
    path in PAGE_NAMES ||
    path === "/login" ||
    path === "/register" ||
    DETAIL_PAGE.test(path)
  );
};

const toLink = (label: string, href: string) =>
  `[${label.replace(/[[\]`]/g, "").trim()}](${encodeURI(decodeURI(href)).replace(/[()]/g, (c) => (c === "(" ? "%28" : "%29"))})`;

function convertAction(code: string, body: string): string {
  const meta: Record<string, string> = {};
  // Inside a table the separators arrive as "\\|"
  for (const part of body.split(/\\?\|/)) {
    const colon = part.indexOf(":");
    if (colon > 0) {
      meta[part.slice(0, colon).trim().toLowerCase()] = part
        .slice(colon + 1)
        .trim()
        .replace(/^["'`]+|["'`]+$/g, "");
    }
  }
  if (!isAppRoute(meta.href)) return meta.label ?? code;
  try {
    return toLink(meta.label || pageName(meta.href) || "Open page", meta.href);
  } catch {
    return meta.label ?? code;
  }
}

const ACTION_CODE = /`*\[action:\s*navigate\b([^\]\n]*)\]`*/gi;

/** Runs a change on everything except fenced code blocks. */
const outsideCode = (content: string, change: (text: string) => string) =>
  content
    .split(/(```[\s\S]*?(?:```|$))/)
    .map((part) => (part.startsWith("```") ? part : change(part)))
    .join("");

/**
 * Shows a route that is only mentioned, in bold or as code, by its page name.
 * It is a text link: only pages the assistant offers become buttons.
 */
const nameRoutes = (content: string) =>
  outsideCode(content, (text) =>
    text.replace(
      /(?<!\]\(|[[\w])(?:\*\*`?|`)(\/[\w\-/]+)(?:`?\*\*|`)(?![\]\w])/g,
      (match, route: string) => {
        const name = pageName(route);
        return name ? toLink(name, route) : match;
      },
    ),
  );

function convertText(text: string, siteOrigin: string): string {
  return (
    text
      // The full address of this site is still an app page
      .replace(/\]\((https?:\/\/[^/)\s]+)(\/[^)\s]*)\)/g, (match, origin, path) =>
        origin === siteOrigin ? `](${path})` : match,
      )
      // [action:navigate|href:/page|label:Text], also when wrapped in backticks
      .replace(ACTION_CODE, convertAction)
      // [Text](href:/page), a mix of the two forms
      .replace(/\]\(\s*href:\s*(?=\/)/gi, "](")
      // Keep only the text of a link to a page that does not exist
      .replace(
        /\[([^\]\n]+)\]\((\/(?:customer|manufacturer|verify)[^)\s]*)\)/g,
        (match, label: string, href: string) =>
          isAppRoute(href) ? match : label,
      )
  );
}

export function linkAppPages(
  content: string,
  isStreaming = false,
  siteOrigin = typeof window === "undefined" ? "" : window.location.origin,
): string {
  const text = isStreaming
    ? // Hide a button code until it has fully arrived
      content.replace(/`*\[a(?:c(?:t(?:i(?:o(?:n(?::[^\]\n]*)?)?)?)?)?)?$/i, "")
    : content;
  // Leave fenced code blocks alone
  return outsideCode(text, (part) => convertText(part, siteOrigin));
}

export interface AppLink {
  label: string;
  href: string;
}

export interface AssistantReply {
  body: string;
  /** Pages the reply offers to open. */
  links: AppLink[];
  /** Questions the user can send with one tap. */
  followUps: string[];
}

const APP_LINK = /\[([^\]\n]+)\]\((\/[^)\s]+)\)/g;
const MAX_LINKS = 3;
const MAX_FOLLOW_UPS = 3;
const MAX_FOLLOW_UP_LENGTH = 100;

function findLinks(text: string): AppLink[] {
  return [...text.matchAll(APP_LINK)]
    .map(([, label, href]) => ({
      label: label.replace(/[*_`]/g, "").trim(),
      href,
    }))
    .filter((link) => isAppRoute(link.href));
}

/** Takes the links that only follow the text, since they are shown as buttons. */
function takeTrailingLinks(text: string): [text: string, links: AppLink[]] {
  const links: AppLink[] = [];
  let result = text.trimEnd();
  for (;;) {
    const match = result.match(
      /(?:^|[\s>*•·|,-]+)\[[^\]\n]+\]\((\/[^)\s]+)\)[\s*.•·|,-]*$/,
    );
    if (!match || !isAppRoute(match[1])) break;
    const before = result.slice(0, match.index).trimEnd();
    const isOwnLine = /^[^[]*\n/.test(match[0]);
    // "Go to [Settings](...)" needs its link to make sense
    if (before && !isOwnLine && !/[.!?:)\]*]$/.test(before)) break;
    links.unshift(...findLinks(match[0]));
    result = before.replace(/\s*[:–—-]$/, ".");
  }
  return [result, links];
}

const FOLLOW_UP_HEADING =
  /^([^\w\n]*)(?:suggested )?follow[- ]?ups?(?: questions?)?\b([^\w\n]*)(.*)$/i;
const BULLET = /^\s*(?:[-*•]|\d+[.)])\s+(.+)$/;

const plainQuestion = (text: string) =>
  text
    .replace(/\[([^\]\n]+)\]\([^)\s]*\)/g, "$1")
    .replace(/[*`]/g, "")
    .trim()
    .replace(/^["“']+|["”']+$/g, "");

/** Takes the follow-up questions out of the text. */
export function splitFollowUps(
  text: string,
): [text: string, followUps: string[]] {
  const lines = text.split("\n");
  const start = lines.findLastIndex((line) => {
    const match = line.match(FOLLOW_UP_HEADING);
    // "Follow up with your doctor" is part of the answer
    return !!match && (/[#*_]/.test(match[1]) || !match[3]) && /[:*?]|^$/.test(match[2]);
  });
  if (start === -1) return [text, []];

  const inline = lines[start].match(FOLLOW_UP_HEADING)![3];
  const found = inline ? inline.split(/(?<=\?)\s+/) : [];
  let end = start + 1;
  for (; end < lines.length; end++) {
    if (!lines[end].trim()) continue;
    const bullet = lines[end].match(BULLET);
    if (!bullet) break;
    found.push(bullet[1]);
  }
  const followUps = [...new Set(found.map(plainQuestion))].filter(
    (question) => question && question.length <= MAX_FOLLOW_UP_LENGTH,
  );
  const rest = [...lines.slice(0, start), ...lines.slice(end)].join("\n");
  return [rest.trimEnd(), followUps.slice(0, MAX_FOLLOW_UPS)];
}

/** The text after the last "Next step" heading, or "" without one. */
function nextStepText(text: string): string {
  const lines = text.split("\n");
  const start = lines.findLastIndex((line) => {
    const match = line.match(/^([^\w\n]*)next steps?\b([^\w\n[]*)/i);
    return !!match && (/[#*_]/.test(match[1]) || /[:*]/.test(match[2]));
  });
  return start === -1 ? "" : lines.slice(start).join("\n");
}

/** Splits a reply into its text and the buttons that follow it. */
export function splitReply(
  content: string,
  isStreaming = false,
  siteOrigin?: string,
): AssistantReply {
  const text = linkAppPages(content, isStreaming, siteOrigin);
  const [answer, followUps] = splitFollowUps(text);
  // Buttons wait for the full reply, so they do not jump around while it arrives
  if (isStreaming) {
    return { body: nameRoutes(answer), links: [], followUps: [] };
  }

  const [body, trailing] = takeTrailingLinks(answer);
  // Older replies place their button codes anywhere in the text
  const prose = content.replace(/```[\s\S]*?(?:```|$)/g, "");
  const codes = prose.match(ACTION_CODE)?.join(" ") ?? "";
  const offered = [
    ...findLinks(nextStepText(answer)),
    ...trailing,
    ...findLinks(linkAppPages(codes)),
  ];
  const links = offered.filter(
    (link, index) =>
      offered.findIndex((l) => pagePath(l.href) === pagePath(link.href)) ===
      index,
  );
  return {
    // A heading whose only content was a button has nothing left to say
    body: nameRoutes(body.replace(/\s*(?:^|\n)[^\w\n]*next steps?[^\w\n]*$/i, "")),
    links: links.slice(0, MAX_LINKS),
    followUps,
  };
}

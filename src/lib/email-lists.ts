export type Kind = "paid" | "free" | "icloud" | "disposable";

export type MailRow = {
  email: string;
  domain: string;
  kind: Kind;
  role: boolean;
  hits: number;
};

export type DomainRow = {
  domain: string;
  kind: Kind;
  unique: number;
  hits: number;
};

export type ListReport = {
  fileCount: number;
  rawHits: number;
  invalid: number;
  uniqueValid: number;
  duplicatesRemoved: number;
  paid: number;
  free: number;
  icloud: number;
  disposable: number;
  role: number;
  rows: MailRow[];
  domains: DomainRow[];
  dupes: { email: string; hits: number }[];
};

const ICLOUD = new Set(["icloud.com", "me.com", "mac.com"]);

const FREE = new Set([
  "gmail.com", "googlemail.com",
  "outlook.com", "hotmail.com", "live.com", "msn.com",
  "hotmail.co.uk", "hotmail.fr", "hotmail.de", "hotmail.it", "hotmail.es",
  "outlook.co.uk", "outlook.fr", "outlook.de", "live.co.uk", "live.fr", "live.de",
  "yahoo.com", "yahoo.co.uk", "yahoo.fr", "yahoo.de", "yahoo.co.in", "yahoo.ca",
  "yahoo.com.br", "yahoo.com.au", "ymail.com", "rocketmail.com",
  "aol.com", "aim.com",
  "proton.me", "protonmail.com", "protonmail.ch", "pm.me",
  "tutanota.com", "tuta.io", "tuta.com",
  "gmx.com", "gmx.net", "gmx.de", "web.de", "mail.com",
  "yandex.com", "yandex.ru", "ya.ru",
  "mail.ru", "bk.ru", "inbox.ru", "list.ru",
  "zoho.com", "zohomail.com", "fastmail.com", "hey.com",
  "qq.com", "foxmail.com", "163.com", "126.com", "sina.com",
  "naver.com", "daum.net", "hanmail.net",
  "rediffmail.com", "libero.it", "virgilio.it",
  "free.fr", "laposte.net", "wanadoo.fr", "orange.fr",
  "t-online.de", "freenet.de", "wp.pl", "onet.pl", "seznam.cz",
  "uol.com.br", "bol.com.br", "terra.com.br",
  "comcast.net", "att.net", "verizon.net", "sbcglobal.net",
  "btinternet.com", "sky.com",
]);

const DISPOSABLE = new Set([
  "mailinator.com", "guerrillamail.com", "guerrillamailblock.com", "sharklasers.com",
  "grr.la", "10minutemail.com", "temp-mail.org", "tempmail.com", "yopmail.com",
  "trashmail.com", "dispostable.com", "maildrop.cc", "getnada.com",
  "throwawaymail.com", "fakeinbox.com", "pokemail.net", "spam4.me",
  "tempail.com", "emailondeck.com", "mohmal.com", "mailnesia.com",
]);

const ROLES = new Set([
  "admin", "administrator", "info", "support", "sales", "contact", "hello",
  "help", "office", "team", "mail", "noreply", "no-reply", "webmaster",
  "postmaster", "abuse", "billing", "accounts", "hr", "jobs", "careers",
  "marketing", "newsletter", "news", "press", "media", "service", "services",
]);

const EMAIL_RE = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi;

export function extractEmails(text: string): string[] {
  const found = text.match(EMAIL_RE);
  return found ? found.map((e) => e.toLowerCase()) : [];
}

export function isValidEmail(email: string): boolean {
  if (email.length > 254) return false;
  const at = email.lastIndexOf("@");
  if (at < 1 || at === email.length - 1) return false;
  const local = email.slice(0, at);
  const domain = email.slice(at + 1);
  if (local.length > 64 || local.startsWith(".") || local.endsWith(".") || local.includes("..")) return false;
  if (!domain.includes(".") || domain.startsWith(".") || domain.endsWith(".") || domain.includes("..")) return false;
  if (!/^[a-z0-9.-]+$/.test(domain)) return false;
  return true;
}

export type MxState = "yes" | "no" | "error";

export async function lookupMx(domain: string): Promise<MxState> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8000);
  try {
    const res = await fetch(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(domain)}&type=MX`, {
      headers: { accept: "application/dns-json" },
      signal: ctrl.signal,
    });
    if (!res.ok) return "error";
    const data = (await res.json()) as { Status?: number; Answer?: { type: number }[] };
    if (data.Status === 3) return "no";
    return (data.Answer ?? []).some((row) => row.type === 15) ? "yes" : "no";
  } catch {
    return "error";
  } finally {
    clearTimeout(timer);
  }
}

export function classifyDomain(domain: string): Kind {
  if (ICLOUD.has(domain)) return "icloud";
  if (DISPOSABLE.has(domain)) return "disposable";
  if (FREE.has(domain)) return "free";
  return "paid";
}

function isRole(local: string): boolean {
  const base = local.split("+")[0] ?? local;
  if (ROLES.has(base)) return true;
  for (const role of ROLES) {
    if (base.startsWith(`${role}.`) || base.startsWith(`${role}_`)) return true;
  }
  return false;
}

export type Tally = {
  hits: Map<string, number>;
  rawHits: number;
  invalid: number;
};

export function createTally(): Tally {
  return { hits: new Map(), rawHits: 0, invalid: 0 };
}

export function absorbText(tally: Tally, text: string) {
  const re = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text))) {
    const email = match[0].toLowerCase();
    tally.rawHits += 1;
    if (!isValidEmail(email)) {
      tally.invalid += 1;
      continue;
    }
    tally.hits.set(email, (tally.hits.get(email) ?? 0) + 1);
  }
}

function pause() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function compile(tally: Tally, fileCount: number): ListReport {
  const rows: MailRow[] = [];
  const dupes: { email: string; hits: number }[] = [];
  const domainMap = new Map<string, DomainRow>();
  let duplicatesRemoved = 0;
  let paid = 0;
  let free = 0;
  let icloud = 0;
  let disposable = 0;
  let role = 0;

  for (const [email, count] of tally.hits) {
    if (count > 1) {
      duplicatesRemoved += count - 1;
      dupes.push({ email, hits: count });
    }
    const at = email.lastIndexOf("@");
    const local = email.slice(0, at);
    const domain = email.slice(at + 1);
    const kind = classifyDomain(domain);
    const roleInbox = isRole(local);
    if (kind === "paid") paid += 1;
    else if (kind === "free") free += 1;
    else if (kind === "icloud") icloud += 1;
    else disposable += 1;
    if (roleInbox) role += 1;
    rows.push({ email, domain, kind, role: roleInbox, hits: count });
    const existing = domainMap.get(domain);
    if (existing) {
      existing.unique += 1;
      existing.hits += count;
    } else {
      domainMap.set(domain, { domain, kind, unique: 1, hits: count });
    }
  }

  rows.sort((a, b) => (a.email < b.email ? -1 : a.email > b.email ? 1 : 0));
  dupes.sort((a, b) => b.hits - a.hits || (a.email < b.email ? -1 : 1));
  const domains = [...domainMap.values()].sort((a, b) => b.unique - a.unique || (a.domain < b.domain ? -1 : 1));

  return {
    fileCount,
    rawHits: tally.rawHits,
    invalid: tally.invalid,
    uniqueValid: rows.length,
    duplicatesRemoved,
    paid,
    free,
    icloud,
    disposable,
    role,
    rows,
    domains,
    dupes,
  };
}

export function buildReport(texts: string[], fileCount: number): ListReport {
  const tally = createTally();
  for (const text of texts) absorbText(tally, text);
  return compile(tally, fileCount);
}

export async function finishReport(
  tally: Tally,
  fileCount: number,
  tick?: (done: number, total: number) => void,
): Promise<ListReport> {
  const rows: MailRow[] = [];
  const dupes: { email: string; hits: number }[] = [];
  const domainMap = new Map<string, DomainRow>();
  let duplicatesRemoved = 0;
  let paid = 0;
  let free = 0;
  let icloud = 0;
  let disposable = 0;
  let role = 0;
  const total = tally.hits.size;
  let seen = 0;

  for (const [email, count] of tally.hits) {
    if (count > 1) {
      duplicatesRemoved += count - 1;
      dupes.push({ email, hits: count });
    }
    const at = email.lastIndexOf("@");
    const local = email.slice(0, at);
    const domain = email.slice(at + 1);
    const kind = classifyDomain(domain);
    const roleInbox = isRole(local);
    if (kind === "paid") paid += 1;
    else if (kind === "free") free += 1;
    else if (kind === "icloud") icloud += 1;
    else disposable += 1;
    if (roleInbox) role += 1;
    rows.push({ email, domain, kind, role: roleInbox, hits: count });
    const existing = domainMap.get(domain);
    if (existing) {
      existing.unique += 1;
      existing.hits += count;
    } else {
      domainMap.set(domain, { domain, kind, unique: 1, hits: count });
    }
    seen += 1;
    if (seen % 25000 === 0) {
      tick?.(seen, total);
      await pause();
    }
  }

  tick?.(total, total);
  await pause();
  rows.sort((a, b) => (a.email < b.email ? -1 : a.email > b.email ? 1 : 0));
  await pause();
  dupes.sort((a, b) => b.hits - a.hits || (a.email < b.email ? -1 : 1));
  const domains = [...domainMap.values()].sort((a, b) => b.unique - a.unique || (a.domain < b.domain ? -1 : 1));

  return {
    fileCount,
    rawHits: tally.rawHits,
    invalid: tally.invalid,
    uniqueValid: rows.length,
    duplicatesRemoved,
    paid,
    free,
    icloud,
    disposable,
    role,
    rows,
    domains,
    dupes,
  };
}

export function mixByDomain(emails: string[]): string[] {
  const groups = new Map<string, string[]>();
  for (const email of emails) {
    const domain = email.slice(email.lastIndexOf("@") + 1);
    const bucket = groups.get(domain);
    if (bucket) bucket.push(email);
    else groups.set(domain, [email]);
  }
  const queues = [...groups.values()];
  const index = queues.map(() => 0);
  const mixed: string[] = [];
  let moved = true;
  while (moved) {
    moved = false;
    for (let i = 0; i < queues.length; i += 1) {
      const queue = queues[i]!;
      const at = index[i]!;
      if (at < queue.length) {
        mixed.push(queue[at]!);
        index[i] = at + 1;
        moved = true;
      }
    }
  }
  return mixed;
}

function cell(value: string | number | boolean): string {
  const text = String(value);
  if (/[",\n]/.test(text)) return `"${text.replaceAll('"', '""')}"`;
  return text;
}

export function toCsv(headers: string[], records: (string | number | boolean)[][]): string {
  const lines = [headers.map(cell).join(",")];
  for (const record of records) lines.push(record.map(cell).join(","));
  return lines.join("\n");
}

export const SAMPLE_TEXT = [
  "alice@acme.io",
  "alice@acme.io",
  "bob@gmail.com",
  "carol@icloud.com",
  "dave@me.com",
  "erin@mac.com",
  "info@northwind.com:hunter2",
  "not-an-email",
  "frank@yahoo.com, grace@stripe.com",
  "trash@mailinator.com",
  "sales@contoso.com",
  "helen@outlook.com",
].join("\n");

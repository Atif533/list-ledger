import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState, type DragEvent, type ReactNode } from "react";
import { Download, FileStack, Shuffle, Upload } from "lucide-react";
import * as XLSX from "xlsx";
import {
  SAMPLE_TEXT,
  absorbText,
  buildReport,
  createTally,
  finishReport,
  lookupMx,
  mixByDomain,
  toCsv,
  type Kind,
  type ListReport,
  type MailRow,
} from "@/lib/email-lists";

export const Route = createFileRoute("/")({ component: Home });

type Filters = {
  paid: boolean;
  free: boolean;
  icloud: boolean;
  disposable: boolean;
  dropRole: boolean;
  mxOnly: boolean;
};

const DEFAULT_FILTERS: Filters = {
  paid: true,
  free: true,
  icloud: true,
  disposable: false,
  dropRole: false,
  mxOnly: false,
};

function Home() {
  const [report, setReport] = useState<ListReport | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [note, setNote] = useState("Drop a folder or pick one. Nothing leaves this browser.");
  const [filters, setFilters] = useState<Filters>(DEFAULT_FILTERS);
  const [query, setQuery] = useState("");
  const [mx, setMx] = useState<Record<string, "yes" | "no" | "error">>({});

  const visible = useMemo(() => {
    if (!report) return [] as MailRow[];
    const q = query.trim().toLowerCase();
    return report.rows.filter((row) => {
      if (!filters[row.kind]) return false;
      if (filters.dropRole && row.role) return false;
      if (filters.mxOnly && mx[row.domain] !== "yes") return false;
      if (q && !row.email.includes(q) && !row.domain.includes(q)) return false;
      return true;
    });
  }, [report, filters, query, mx]);

  async function ingest(files: File[]) {
    const usable = files.filter((file) => isListFile(file.name));
    const skipped = files.length - usable.length;
    if (usable.length === 0) {
      setNote(files.length === 0 ? "That folder was empty." : "No CSV, Excel, or text files in that folder.");
      return;
    }
    setBusy(true);
    setProgress(0);
    const tally = createTally();
    let read = 0;
    let failed = 0;
    try {
      for (const file of usable) {
        try {
          if (isExcel(file.name)) {
            absorbText(tally, await readExcel(file));
          } else {
            await streamText(file, (chunk) => absorbText(tally, chunk));
          }
          read += 1;
        } catch {
          failed += 1;
        }
        const done = read + failed;
        setProgress(Math.round((done / usable.length) * 100));
        setNote(`Batch ${done} of ${usable.length} \u00b7 ${tally.hits.size.toLocaleString()} unique so far`);
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
      setNote("Classifying the merged list\u2026");
      const report = await finishReport(tally, read, (done, total) => {
        if (total > 0) setProgress(Math.round((done / total) * 100));
        setNote(`Classifying ${done.toLocaleString()} of ${total.toLocaleString()}`);
      });
      setReport(report);
      setMx({});
      const extra = [
        skipped ? `${skipped} other file${skipped === 1 ? "" : "s"} skipped` : "",
        failed ? `${failed} could not be read` : "",
      ].filter(Boolean);
      setNote(extra.length ? `Lists merged. ${extra.join(". ")}.` : "Lists merged. Downloads are the unique, cleaned set.");
      setProgress(100);
    } catch (error) {
      setNote(error instanceof Error ? error.message : "Could not read those files.");
    } finally {
      setBusy(false);
    }
  }

  async function onDrop(event: DragEvent) {
    event.preventDefault();
    if (busy) return;
    await ingest(await filesFromDrop(event.dataTransfer));
  }

  function loadSample() {
    setMx({});
    setReport(buildReport([SAMPLE_TEXT], 1));
    setNote("Sample list loaded. Mail-server check is free when you run it.");
  }

  async function checkMailServers() {
    if (!report || busy) return;
    const domains = [...new Set(report.rows.filter((row) => row.kind !== "disposable").map((row) => row.domain))];
    if (domains.length === 0) return;
    setBusy(true);
    setProgress(0);
    const found: Record<string, "yes" | "no" | "error"> = {};
    let cursor = 0;
    let done = 0;
    const worker = async () => {
      while (cursor < domains.length) {
        const domain = domains[cursor];
        cursor += 1;
        found[domain] = await lookupMx(domain);
        done += 1;
        if (done % 8 === 0 || done === domains.length) {
          setProgress(Math.round((done / domains.length) * 100));
          setNote(`Mail servers ${done.toLocaleString()} of ${domains.length.toLocaleString()} \u00b7 $0`);
          setMx({ ...found });
          await new Promise((resolve) => setTimeout(resolve, 0));
        }
      }
    };
    try {
      await Promise.all(Array.from({ length: Math.min(6, domains.length) }, () => worker()));
      setMx({ ...found });
      setFilters((current) => ({ ...current, mxOnly: true }));
      const yes = Object.values(found).filter((value) => value === "yes").length;
      setNote(`Done. ${yes.toLocaleString()} domains have a mail server. Cost $0.`);
      setProgress(100);
    } catch (error) {
      setNote(error instanceof Error ? error.message : "Mail-server check stopped.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-10">
      <header className="mb-8">
        <p className="text-sm font-medium tracking-wide text-accent">List Ledger</p>
        <h1 className="font-display text-4xl leading-tight text-ink sm:text-5xl">Clean the list before you send.</h1>
        <p className="mt-2 max-w-xl text-muted">
          Pull valid addresses out of messy CSV, Excel, and text files. Duplicates collapse. Paid, free, and iCloud stay in their own files.
        </p>
      </header>

      <section className="grid gap-4 lg:grid-cols-[1.1fr_0.9fr]">
        <div
          className="flex min-h-44 flex-col items-center justify-center rounded-card border border-dashed border-line bg-surface px-6 py-8 text-center"
          onDragOver={(event) => event.preventDefault()}
          onDrop={(event) => void onDrop(event)}
        >
          <Upload className="mb-3 size-6 text-accent" aria-hidden />
          <span className="font-medium">Drop a folder, or a pile of files</span>
          <span className="mt-1 max-w-sm text-sm text-muted">Every CSV, Excel, and text file inside is merged, including nested folders. Other files are skipped.</span>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            <label className="cursor-pointer rounded-full bg-accent px-4 py-2 text-sm font-medium text-accent-ink">
              Choose files
              <input
                className="sr-only"
                type="file"
                multiple
                accept=".csv,.txt,.tsv,.xlsx,.xls,text/plain,text/csv"
                disabled={busy}
                onChange={(event) => {
                  void ingest(Array.from(event.target.files ?? []));
                  event.target.value = "";
                }}
              />
            </label>
            <label className="cursor-pointer rounded-full border border-line bg-surface px-4 py-2 text-sm font-medium">
              Choose folder
              <input
                className="sr-only"
                type="file"
                multiple
                disabled={busy}
                {...({ webkitdirectory: "", directory: "" } as Record<string, string>)}
                onChange={(event) => {
                  void ingest(Array.from(event.target.files ?? []));
                  event.target.value = "";
                }}
              />
            </label>
          </div>
        </div>
        <div className="rounded-card border border-line bg-surface p-5">
          <p className="text-sm text-muted">{note}</p>
          {busy ? (
            <div className="mt-3 h-2 overflow-hidden rounded-full bg-line" aria-hidden>
              <div className="h-full bg-accent" style={{ width: `${progress}%` }} />
            </div>
          ) : null}
          <div className="mt-4 flex flex-wrap gap-2">
            <button type="button" className="rounded-full bg-accent px-4 py-2 text-sm font-medium text-accent-ink" onClick={loadSample} disabled={busy}>
              Try a sample
            </button>
            <button
              type="button"
              className="rounded-full border border-line px-4 py-2 text-sm font-medium"
              disabled={!report || busy}
              onClick={() => void checkMailServers()}
            >
              Check mail servers \u00b7 free
            </button>
            <button
              type="button"
              className="inline-flex items-center gap-2 rounded-full border border-line px-4 py-2 text-sm font-medium"
              disabled={!report || visible.length === 0}
              onClick={() => download("mixed-by-domain.csv", mailCsv(mixByDomain(visible.map((row) => row.email))))}
            >
              <Shuffle className="size-4" aria-hidden />
              Mix domains
            </button>
          </div>
        </div>
      </section>

      {report ? (
        <>
          <section className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Stat label="Unique valid" value={report.uniqueValid} />
            <Stat label="Duplicates removed" value={report.duplicatesRemoved} />
            <Stat label="Paid domains" value={report.paid} />
            <Stat label="iCloud / me / mac" value={report.icloud} />
            <Stat label="Free mail" value={report.free} />
            <Stat label="Disposable" value={report.disposable} />
            <Stat label="Role inboxes" value={report.role} />
            <Stat label="Invalid dropped" value={report.invalid} />
          </section>

          <section className="mt-6 flex flex-wrap gap-2">
            <Toggle label="Paid" checked={filters.paid} onChange={(paid) => setFilters({ ...filters, paid })} />
            <Toggle label="Free" checked={filters.free} onChange={(free) => setFilters({ ...filters, free })} />
            <Toggle label="iCloud" checked={filters.icloud} onChange={(icloud) => setFilters({ ...filters, icloud })} />
            <Toggle label="Disposable" checked={filters.disposable} onChange={(disposable) => setFilters({ ...filters, disposable })} />
            <Toggle label="Mail server only" checked={filters.mxOnly} onChange={(mxOnly) => setFilters({ ...filters, mxOnly })} />
            <Toggle label="Drop role inboxes" checked={filters.dropRole} onChange={(dropRole) => setFilters({ ...filters, dropRole })} />
          </section>

          <section className="mt-4 flex flex-wrap gap-2">
            <DownloadButton name="valid.csv" body={mailCsv(visible.map((row) => row.email))} />
            <DownloadButton name="paid.csv" body={mailCsv(pick(visible, "paid"))} />
            <DownloadButton name="icloud.csv" body={mailCsv(pick(visible, "icloud"))} />
            <DownloadButton name="free.csv" body={mailCsv(pick(visible, "free"))} />
            <DownloadButton name="duplicates.csv" body={toCsv(["email", "times_seen"], report.dupes.map((d) => [d.email, d.hits]))} />
            <DownloadButton
              name="all-domains.csv"
              body={toCsv(
                ["domain", "kind", "unique_emails", "raw_hits"],
                report.domains.map((d) => [d.domain, d.kind, d.unique, d.hits]),
              )}
            />
          </section>

          <section className="mt-6 grid gap-4 lg:grid-cols-2">
            <Panel title="Addresses" hint={`${visible.length.toLocaleString()} showing`}>
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search email or domain"
                className="mb-3 w-full rounded-lg border border-line bg-bg px-3 py-2 text-sm outline-none"
              />
              <ul className="max-h-80 overflow-auto text-sm">
                {visible.slice(0, 200).map((row) => (
                  <li key={row.email} className="flex items-center justify-between gap-3 border-b border-line py-2">
                    <span className="truncate">{row.email}</span>
                    <span className="shrink-0 text-muted">
                      {row.kind}
                      {row.role ? " \u00b7 role" : ""}
                      {mx[row.domain] === "yes" ? " \u00b7 mx" : ""}
                      {mx[row.domain] === "no" ? " \u00b7 no mx" : ""}
                      {row.hits > 1 ? ` \u00b7 \u00d7${row.hits}` : ""}
                    </span>
                  </li>
                ))}
                {visible.length === 0 ? <li className="py-6 text-muted">Nothing matches these filters.</li> : null}
                {visible.length > 200 ? <li className="py-2 text-muted">First 200 shown. Download the CSV for the full set.</li> : null}
              </ul>
            </Panel>
            <Panel title="Every domain" hint={`${report.domains.length.toLocaleString()} domains`}>
              <ul className="max-h-96 overflow-auto text-sm">
                {report.domains.slice(0, 200).map((domain) => (
                  <li key={domain.domain} className="flex items-center justify-between gap-3 border-b border-line py-2">
                    <span className="truncate">{domain.domain}</span>
                    <span className="shrink-0 text-muted">{domain.kind} \u00b7 {domain.unique.toLocaleString()}</span>
                  </li>
                ))}
              </ul>
            </Panel>
          </section>
        </>
      ) : (
        <section className="mt-8 grid gap-3 sm:grid-cols-3">
          <Feature icon={<FileStack className="size-5" />} title="A whole folder" body="Dozens of files at once. Nested folders are walked. Images and other junk are ignored." />
          <Feature icon={<Shuffle className="size-5" />} title="Mix by domain" body="Round-robin so one company domain is not stacked in a single block." />
          <Feature icon={<Download className="size-5" />} title="Separate CSVs" body="Valid, paid, iCloud (icloud, me, mac), free, duplicates, and a full domain report." />
        </section>
      )}
    </main>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-card border border-line bg-surface px-4 py-3">
      <p className="text-sm text-muted">{label}</p>
      <p className="font-display text-3xl leading-none">{value.toLocaleString()}</p>
    </div>
  );
}

function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (next: boolean) => void }) {
  return (
    <button
      type="button"
      aria-pressed={checked}
      onClick={() => onChange(!checked)}
      className={`rounded-full px-4 py-2 text-sm font-medium ${checked ? "bg-accent text-accent-ink" : "border border-line bg-surface text-ink"}`}
    >
      {label}
    </button>
  );
}

function DownloadButton({ name, body }: { name: string; body: string }) {
  return (
    <button
      type="button"
      className="inline-flex items-center gap-2 rounded-full border border-line bg-surface px-4 py-2 text-sm font-medium"
      onClick={() => download(name, body)}
    >
      <Download className="size-4" aria-hidden />
      {name}
    </button>
  );
}

function Panel({ title, hint, children }: { title: string; hint: string; children: ReactNode }) {
  return (
    <div className="rounded-card border border-line bg-surface p-4">
      <div className="mb-2 flex items-baseline justify-between gap-3">
        <h2 className="font-display text-2xl">{title}</h2>
        <span className="text-sm text-muted">{hint}</span>
      </div>
      {children}
    </div>
  );
}

function Feature({ icon, title, body }: { icon: ReactNode; title: string; body: string }) {
  return (
    <article className="rounded-card border border-line bg-surface p-4">
      <div className="mb-2 text-accent">{icon}</div>
      <h2 className="font-medium">{title}</h2>
      <p className="mt-1 text-sm text-muted">{body}</p>
    </article>
  );
}

function pick(rows: MailRow[], kind: Kind): string[] {
  return rows.filter((row) => row.kind === kind).map((row) => row.email);
}

function mailCsv(emails: string[]): string {
  return toCsv(["email"], emails.map((email) => [email]));
}

function download(name: string, body: string) {
  const blob = new Blob([body], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}

async function readExcel(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  const book = XLSX.read(buffer, { type: "array" });
  return book.SheetNames.map((sheet) => XLSX.utils.sheet_to_csv(book.Sheets[sheet]!)).join("\n");
}

async function streamText(file: File, onChunk: (text: string) => void) {
  const reader = file.stream().getReader();
  const decoder = new TextDecoder();
  let carry = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) {
      const tail = carry + decoder.decode();
      if (tail) onChunk(tail);
      return;
    }
    const text = carry + decoder.decode(value, { stream: true });
    const splitAt = Math.max(text.lastIndexOf("\n"), text.lastIndexOf(" "), text.lastIndexOf(","), text.lastIndexOf(";"));
    if (splitAt <= 0) {
      carry = text;
      continue;
    }
    onChunk(text.slice(0, splitAt));
    carry = text.slice(splitAt);
  }
}

function isExcel(name: string): boolean {
  const lower = name.toLowerCase();
  return lower.endsWith(".xlsx") || lower.endsWith(".xls");
}

const LIST_EXT = new Set(["csv", "txt", "tsv", "xlsx", "xls"]);

function isListFile(name: string): boolean {
  const ext = name.split(".").pop()?.toLowerCase() ?? "";
  return LIST_EXT.has(ext);
}

type FsEntry = {
  isFile: boolean;
  isDirectory: boolean;
  file?: (ok: (file: File) => void, err?: (error: DOMException) => void) => void;
  createReader?: () => { readEntries: (ok: (entries: FsEntry[]) => void, err?: (error: DOMException) => void) => void };
};

async function filesFromDrop(data: DataTransfer): Promise<File[]> {
  const out: File[] = [];
  const jobs: Promise<void>[] = [];
  for (const item of Array.from(data.items)) {
    const entry = (item as DataTransferItem & { webkitGetAsEntry?: () => FsEntry | null }).webkitGetAsEntry?.();
    if (entry) jobs.push(walkEntry(entry, out));
    else {
      const file = item.getAsFile();
      if (file) out.push(file);
    }
  }
  await Promise.all(jobs);
  if (out.length === 0) return Array.from(data.files);
  return out;
}

function walkEntry(entry: FsEntry, out: File[]): Promise<void> {
  if (entry.isFile && entry.file) {
    return new Promise((resolve) => {
      entry.file!(
        (file) => {
          out.push(file);
          resolve();
        },
        () => resolve(),
      );
    });
  }
  if (!entry.isDirectory || !entry.createReader) return Promise.resolve();
  const reader = entry.createReader();
  return new Promise((resolve) => {
    const nested: FsEntry[] = [];
    const read = () => {
      reader.readEntries(
        (batch) => {
          if (batch.length === 0) {
            void Promise.all(nested.map((child) => walkEntry(child, out))).then(() => resolve());
            return;
          }
          nested.push(...batch);
          read();
        },
        () => resolve(),
      );
    };
    read();
  });
}

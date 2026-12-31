import { useState } from "react";
import { useAuth } from "../../auth/auth-context";
import { AuthNav } from "../../auth/components/auth-nav";
import { CATEGORY_LABELS } from "../labels";
import { sampleReport } from "../sample-report";
import { BrandMark } from "./brand-mark";
import { ReportView } from "./report-view";
import { ScoreRing } from "./score-ring";
import { UrlForm } from "./url-form";

function FlightPath() {
  return (
    <svg className="flight" viewBox="0 0 1400 500" fill="none" aria-hidden="true">
      <path stroke="#998aff" strokeWidth="1.5" strokeDasharray="6 8" strokeLinecap="round"
        d="M-30 174C185 150 87 438 264 349C365 297 250 235 222 317S219 506 466 514M947 511C1193 467 1288 291 1176 274S1145 426 1244 302Q1288 240 1271 154" />
      <g transform="translate(1220 54) rotate(-12 55 55)">
        <path fill="#c6bfff" d="M1 38 109 1 74 105 48 63Z"/>
        <path fill="#7661f6" d="m35 56 53-36-40 43-13 27Z"/>
        <path fill="#a292ff" d="m35 90 13-27 11 16Z"/>
        <path fill="#9482ff" d="m48 63 61-62-35 104Z"/>
      </g>
      <g fill="#b8afff">
        <path id="spark" d="M253 111q2 14 13 14-11 1-13 14-1-13-13-14 12 0 13-14Z"/>
        <use href="#spark" x="860" y="83"/>
        <use href="#spark" transform="translate(160 128) scale(.58)"/>
        <use href="#spark" transform="translate(959 22) scale(.55)"/>
      </g>
    </svg>
  );
}

function ExampleReport() {
  const [expanded, setExpanded] = useState(false);
  return (
    <section id="example" aria-labelledby="example-report-heading" className="example-panel">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 px-5 py-5 sm:px-8">
        <div className="flex items-center gap-3">
          <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" className="text-indigo-300" aria-hidden="true">
            <rect x="3" y="3" width="18" height="18" rx="4"/><path strokeLinecap="round" d="M8 16v-3m4 3V8m4 8v-6"/>
          </svg>
          <h2 id="example-report-heading" className="font-semibold tracking-tight sm:text-lg">Example report</h2>
          <span className="rounded-md bg-indigo-400/10 px-2 py-1 text-xs text-indigo-200">Sample data</span>
        </div>
        <button type="button" aria-expanded={expanded} aria-controls="report-details" onClick={() => setExpanded(!expanded)}
          className="flex items-center gap-2 py-1 text-sm font-medium text-indigo-300 hover:text-indigo-100">
          {expanded ? "Show overview" : "View full report"}
          <span aria-hidden="true">{expanded ? "↑" : "↓"}</span>
        </button>
      </div>
      <div id="report-details" className="p-5 sm:p-8">
        {expanded ? <ReportView report={sampleReport} /> : (
          <div className="grid items-center gap-8 md:grid-cols-[1fr_1.35fr]">
            <div className="flex flex-col items-center gap-5 text-center sm:flex-row sm:text-left md:flex-col md:text-center lg:flex-row lg:text-left">
              <ScoreRing score={sampleReport.overallScore} />
              <div>
                <h3 className="text-lg font-semibold">Overall UX score</h3>
                <p className="mt-1 text-sm text-neutral-400">orbit.example</p>
                <p className="mt-3 text-sm text-amber-300">Mixed results</p>
              </div>
            </div>
            <ul className="space-y-3 md:border-l md:border-white/10 md:pl-8">
              {sampleReport.categories.map(({ category, score }) => (
                <li key={category} className="flex items-center gap-3 text-sm tabular-nums">
                  <span className="w-32 text-neutral-300">{CATEGORY_LABELS[category]}</span>
                  <div className="h-1.5 flex-1 rounded-full bg-white/10">
                    <div style={{ width: score + "%" }} className={`h-full rounded-full ${score >= 80 ? "bg-teal-300" : score >= 60 ? "bg-indigo-400" : "bg-amber-300"}`} />
                  </div>
                  {score}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </section>
  );
}

export function Landing({ initialUrl, onAnalyze }: {
  initialUrl: string;
  onAnalyze: (url: string) => void;
}) {
  const { isConfigured } = useAuth();
  return (
    <div className="min-h-screen">
      <header className="border-b border-white/10">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2 px-4 py-5 sm:px-8">
          <a href="/" aria-label="PagePilot home" className="flex items-center gap-2 max-[360px]:[&>span]:hidden"><BrandMark /></a>
          <div className="flex items-center gap-8">
            <a className={`text-sm text-neutral-300 hover:text-white ${isConfigured ? "hidden md:block" : ""}`} href="#example">Sample report</a>
            <AuthNav />
          </div>
        </div>
      </header>
      <main>
        <section className="audit-hero">
          <FlightPath />
          <div className="relative mx-auto max-w-4xl px-5">
            <p className="inline-flex items-center gap-2 rounded-full border border-indigo-300/20 bg-indigo-400/10 px-3 py-1.5 text-xs font-medium text-indigo-200">
              <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M6 2Q7 8 12 9 7 10 6 16 5 10 0 9 5 8 6 2M13 0Q13 3 16 3 13 4 13 7 12 4 10 3 12 3 13 0"/></svg>
              AI-powered UX audit
            </p>
            <h1 className="mt-5 font-semibold text-white">Find what's hurting <span className="block text-indigo-300">your landing page.</span></h1>
            <p className="mx-auto mt-5 max-w-lg text-pretty leading-relaxed text-neutral-300 sm:text-lg">
              Get a score across seven UX categories, see where visitors may get stuck, and learn what to fix first.
            </p>
            <div className="mx-auto mt-8 max-w-2xl">
              <UrlForm initialValue={initialUrl} onSubmit={onAnalyze} />
              <p className="mt-4 text-sm text-neutral-400">Public pages only <span className="mx-2" aria-hidden="true">·</span> No sign-up required</p>
            </div>
          </div>
        </section>
        <ExampleReport />
      </main>
      <footer className="mx-auto flex max-w-5xl justify-between px-6 py-10 text-sm text-neutral-400">
        © 2026 PagePilot
        <a href="#website-url" className="hover:text-white">Back to audit ↑</a>
      </footer>
    </div>
  );
}

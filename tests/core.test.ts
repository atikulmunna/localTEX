import { readdirSync, readFileSync } from "node:fs";
import { allowedLinks } from "./links.ts";
import { newer, newerVersion } from "../src/updates.ts";
import { diffText, type DiffRow } from "../src/diff.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  countWords,
  detectEngine,
  diagnostics,
  draftFigures,
  foldEnd,
  mainDocument,
  missingFiles,
  nonProse,
  needsBiber,
  requiredFiles,
  outline,
  projectSymbols,
  relativeSource,
  resolveBuild,
  searchProject,
  syncFields,
} from "../src/core.ts";
import type { DocumentFile, Project } from "../src/types.ts";
import { timeAgo } from "../src/time.ts";
import { findInPdf, lineAt, lineNear, pdfWords, syncBoxes, wordsAt, type TextRun } from "../src/jump.ts";
import { changedFiles, OwnFiles } from "../src/outside.ts";
import { SerialQueue } from '../src/serial.ts';
import {
  applySetupEvent,
  beginSetup,
  idleSetup,
  setupProgress,
  stepAmount,
} from "../src/setupState.ts";
import type { SetupEvent } from "../src/types.ts";

const docs: DocumentFile[] = [
  {
    path: "main.tex",
    revision: "a",
    text: String.raw`\documentclass{article}
% \section{Not a section}
\section{Introduction}
\label{sec:intro}
\subsection*{A question}
Research in বাংলা.
`,
  },
  {
    path: "references.bib",
    revision: "b",
    text: "@book{knuth1984,\n title={The TeXbook}\n}\n@article {smith2025,\n title={A paper}\n}\n",
  },
];
const project: Project = {
  id: "p",
  name: "Test",
  directory: "D:/Research",
  files: [
    { path: "main.tex", size: 100, editable: true },
    { path: "chapters/intro.tex", size: 100, editable: true },
  ],
  roots: ["main.tex"],
  folders: [],
  config: {
    version: 1,
    root: null,
    engine: null,
    shellEscape: false,
    latexmkrc: false,
  },
};

test("outline ignores commented commands and preserves line/file locations", () => {
  assert.deepEqual(outline(docs), [
    { title: "Introduction", line: 3, level: 1, path: "main.tex" },
    { title: "A question", line: 5, level: 2, path: "main.tex" },
  ]);
});
test("indexes bibliography keys and labels across files", () => {
  assert.deepEqual(projectSymbols(docs), {
    labels: ["sec:intro"],
    citations: ["knuth1984", "smith2025"],
  });
});
test("search is literal, case insensitive, Unicode-aware and bounded", () => {
  assert.equal(searchProject(docs, "RESEARCH")[0].line, 6);
  assert.equal(searchProject(docs, "বাংলা")[0].path, "main.tex");
  assert.equal(searchProject(docs, "[").length, 0);
  assert.equal(
    searchProject(
      [{ path: "large.tex", revision: "a", text: "match\n".repeat(1000) }],
      "match",
    ).length,
    200,
  );
  assert.deepEqual(searchProject(docs, " "), []);
});
test("parses Windows diagnostic paths and nearby TeX error line numbers", () => {
  const result = diagnostics(
    "D:\\My paper\\main.tex:23: Undefined control sequence.\n! Missing $ inserted.\n<inserted text>\n$\nl.32 equation\nLaTeX Warning: Reference `eq:x' undefined on input line 47.",
  );
  assert.equal(result[0].path, "D:/My paper/main.tex");
  assert.equal(result[0].line, 23);
  assert.equal(result[1].line, 32);
  assert.equal(result[2].severity, "warning");
  assert.equal(result[2].line, 47);
});
test("diagnostics are deduplicated without collapsing different locations", () => {
  const result = diagnostics(
    "./main.tex:4: Error\n./main.tex:4: Error\n./main.tex:5: Error",
  );
  assert.equal(result.length, 2);
});
test("project config overrides magic comments and engine defaults", () => {
  const active = {
    path: "chapters/intro.tex",
    revision: "a",
    text: "% !TeX root = ../main.tex\n% !TeX program = XeLaTeX",
  };
  assert.deepEqual(resolveBuild(project, active), {
    root: "main.tex",
    engine: "xelatex",
  });
  assert.deepEqual(
    resolveBuild(
      {
        ...project,
        config: {
          ...project.config,
          root: "chapters/intro.tex",
          engine: "lualatex",
        },
      },
      active,
    ),
    { root: "chapters/intro.tex", engine: "lualatex" },
  );
  assert.deepEqual(resolveBuild(project), {
    root: "main.tex",
    engine: "pdflatex",
  });
});
test("ambiguous or missing root requires an explicit choice", () => {
  assert.equal(
    resolveBuild({ ...project, roots: ["paper.tex", "response.tex"] }).root,
    null,
  );
  assert.equal(resolveBuild({ ...project, roots: [] }).root, null);
});
test("errors come first, including ones in the generated bibliography", () => {
  // TeX's 79-column wrapping splits a long build path mid-message, as in a real log.
  const wrap = (text: string) => text.match(/.{1,79}/gu)!.join("\n");
  const bbl = String.raw`C:\Users\me\AppData\Local\Temp\paper drafts\IEEE sensors journal\draft one\.localtex/build\jsen.bbl`;
  const log = [
    String.raw`Underfull \hbox (badness 10000) in paragraph at lines 187--188`,
    "LaTeX Warning: Citation `joy2024novel' on page 3 undefined on input line 196.",
    wrap(`${bbl}:75: LaTeX Error: Unicode character ₂ (U+2082)`),
    "               not set up for use with LaTeX.",
    "",
    "See the LaTeX manual or LaTeX Companion for explanation.",
    "l.75 ...cf-spr biosensor with dual-layer au/tio₂",
    "./sections/methods.tex:12: Undefined control sequence.",
    String.raw`l.12 \foo`,
    "Latexmk: Summary of warnings from last run of *latex:",
  ].join("\n");
  assert.ok(log.split("\n").filter((l) => l.length === 79).length >= 1);
  const found = diagnostics(log);
  assert.deepEqual(
    found.map((d) => d.severity),
    ["error", "error", "warning", "warning"],
  );
  assert.equal(found[0].bibliography, true);
  assert.equal(
    found[0].message,
    "In the bibliography: LaTeX Error: Unicode character ₂ (U+2082) not set up for use with LaTeX. Near “cf-spr biosensor with dual-layer au/tio₂”.",
  );
  assert.deepEqual([found[1].path, found[1].line], ["sections/methods.tex", 12]);
  assert.match(found[2].message, /^LaTeX Warning: Citation/);
  // Box warnings rarely matter, so they come last.
  assert.match(found[3].message, /^Underfull/);
  // A complete 79-column line followed by latexmk's own output is not joined to it.
  const exact = "x".repeat(79);
  assert.deepEqual(diagnostics(`${exact}\nLatexmk: done\n./a.tex:1: Oops`), [
    { severity: "error", path: "a.tex", line: 1, message: "Oops" },
  ]);
});
test("finds the draft option that turns figures into empty boxes", () => {
  const doc = (path: string, text: string) => ({ path, text, revision: "1" });
  const body = "\n\\begin{document}\\end{document}";
  const ieee = String.raw`\documentclass[journal, draft, twoside,web]{ieeecolor}` + body;
  const found = draftFigures("jsen.tex", [doc("jsen.tex", ieee)]);
  assert.deepEqual(found, {
    path: "jsen.tex",
    line: 1,
    from: ieee.indexOf("draft"),
    to: ieee.indexOf("draft") + 5,
    option: "draft",
  });
  const check = (text: string, others: { path: string; text: string }[] = []) =>
    draftFigures("main.tex", [doc("main.tex", text), ...others.map((o) => doc(o.path, o.text))]);
  // IEEEtran's draftcls drafts the class only; figures still show.
  assert.equal(check(String.raw`\documentclass[draftcls]{IEEEtran}` + body), null);
  assert.equal(check(String.raw`\documentclass[final]{article}` + body), null);
  // graphicx can override the class either way.
  assert.equal(
    check(String.raw`\documentclass[draft]{article}` + "\n" + String.raw`\usepackage[final]{graphicx}` + body),
    null,
  );
  const own = String.raw`\documentclass{article}` + "\n" + String.raw`\usepackage[draft]{graphicx}` + body;
  assert.deepEqual(
    [check(own)?.line, own.slice(check(own)!.from, check(own)!.to)],
    [2, "draft"],
  );
  // Commented-out options don't count, and comments don't shift positions.
  const commented = String.raw`% \documentclass[draft]{article}` + "\n" + String.raw`\documentclass{article} % draft` + body;
  assert.equal(check(commented), null);
  const after = String.raw`\documentclass[draft]{article} % for review` + body;
  assert.equal(after.slice(check(after)!.from, check(after)!.to), "draft");
  // A preamble the root loads, and graphicx keys set directly.
  const preamble = "\\usepackage{amsmath}\n\\setkeys{Gin}{draft=true}";
  const split = check(String.raw`\documentclass{article}` + "\n\\input{preamble}" + body, [
    { path: "preamble.tex", text: preamble },
  ]);
  assert.deepEqual([split?.path, split?.line, split?.option], ["preamble.tex", 2, "draft=true"]);
  assert.equal(preamble.slice(split!.from, split!.to), "draft=true");
  assert.equal(check(String.raw`\documentclass{article}` + body), null);
});
test("only the last LaTeX pass reports problems", () => {
  const log = [
    "Run number 1 of rule 'pdflatex'",
    "LaTeX Warning: Citation `smith2020' on page 1 undefined on input line 4.",
    "LaTeX Warning: There were undefined references.",
    "Run number 1 of rule 'bibtex main'",
    "Run number 2 of rule 'pdflatex'",
    String.raw`Overfull \hbox (6.0pt too wide) in paragraph at lines 9--10`,
  ].join("\n");
  assert.deepEqual(
    diagnostics(log).map((d) => d.message),
    [String.raw`Overfull \hbox (6.0pt too wide) in paragraph at lines 9--10`],
  );
  // Without latexmk's markers (an up-to-date build, or plain output) everything counts.
  assert.equal(diagnostics(log.replace(/^Run number.*$/gm, "")).length, 3);
});
test("templates with extra document classes still compile main.tex", () => {
  // An Elsevier template: the paper plus a separate highlights page.
  assert.equal(mainDocument(["highlights.tex", "main.tex"]), "main.tex");
  assert.equal(
    resolveBuild({ ...project, roots: ["highlights.tex", "main.tex"] }).root,
    "main.tex",
  );
  // A top-level main.tex wins over others; a nested one when it is the only main.tex.
  assert.equal(mainDocument(["Main.tex", "old/main.tex"]), "Main.tex");
  assert.equal(mainDocument(["paper/main.tex", "cover.tex"]), "paper/main.tex");
  // Standalone figures in folders don't compete with the one top-level document.
  assert.equal(mainDocument(["figures/plot.tex", "thesis.tex"]), "thesis.tex");
  assert.equal(mainDocument(["a/main.tex", "b/main.tex"]), null);
  assert.equal(mainDocument(["paper.tex", "response.tex"]), null);
  assert.equal(mainDocument([]), null);
});
test("invalid engine magic comments never become process arguments", () => {
  assert.equal(
    resolveBuild(project, {
      path: "main.tex",
      revision: "a",
      text: "% !TeX program = powershell",
    }).engine,
    "pdflatex",
  );
});
test("SyncTeX fields preserve Windows path colons and first result", () => {
  const result = syncFields(
    "SyncTeX result begin\nInput:D:\\Paper\\main.tex\nLine:12\nPage:2\nPage:3\n",
  );
  assert.equal(result.Input, "D:\\Paper\\main.tex");
  assert.equal(result.Page, "2");
});
test("source navigation rejects paths outside the project", () => {
  assert.equal(
    relativeSource("D:\\Research", "D:\\Research\\main.tex"),
    "main.tex",
  );
  assert.equal(
    relativeSource("\\\\?\\D:\\Research", "D:\\Research\\main.tex"),
    "main.tex",
  );
  assert.equal(
    relativeSource("D:/Research", "D:/Research-other/main.tex"),
    null,
  );
  assert.equal(relativeSource("D:/Research", "../private.tex"), null);
  assert.equal(relativeSource("D:/Research", "D:/Research/../private.tex"), null);
  assert.equal(
    relativeSource("D:/Research", "./chapters/intro.tex"),
    "chapters/intro.tex",
  );
});
test('an escaping magic root never resolves to a similarly named local file',()=>{
  const ambiguous={...project,roots:[]};
  assert.equal(resolveBuild(ambiguous,{path:'main.tex',revision:'a',text:'% !TeX root = ../main.tex'}).root,null);
});
test('serial disk mutations remain ordered after a failed save',async()=>{
  const queue=new SerialQueue();const calls:number[]=[];
  const first=queue.run(async()=>{await new Promise(resolve=>setTimeout(resolve,5));calls.push(1);throw new Error('conflict');});
  const second=queue.run(async()=>{calls.push(2);return 'saved';});
  await assert.rejects(first,/conflict/);assert.equal(await second,'saved');assert.deepEqual(calls,[1,2]);
});

test("missing package files are found, but missing project files are not offered for install", () => {
  const log = [
    "! LaTeX Error: File `kvsetkeys.sty' not found.",
    "! LaTeX Error: File `IEEEtran.cls' not found.",
    "! LaTeX Error: File `kvsetkeys.sty' not found.",
    "! LaTeX Error: File `chapter.tex' not found.",
    "! I can't find file `fancyhdr.sty'.",
    "! Font T1/cmr/m/n/10=ecrm1000 at 10.0pt not loadable: Metric (TFM) file not found.",
  ].join("\n");
  assert.deepEqual(missingFiles(log), [
    "kvsetkeys.sty",
    "IEEEtran.cls",
    "fancyhdr.sty",
    "ecrm1000.tfm",
  ]);
  assert.deepEqual(missingFiles("Output written on main.pdf (1 page)."), []);
});
test("setup progress follows its own run and ignores stale runs", () => {
  const run = (event: Record<string, unknown>) =>
    ({ runId: "current", ...event }) as SetupEvent;
  let view = beginSetup(idleSetup(), "current");
  assert.equal(setupProgress(view), 0);
  view = applySetupEvent(view, run({ kind: "step", step: "tools", state: "done", text: "Found MiKTeX 26.5 and latexmk" }));
  view = applySetupEvent(view, run({ kind: "progress", step: "packages", done: 1, total: 2, text: "Installing pgfplots" }));
  assert.equal(view.steps.packages.text, "Installing pgfplots");
  assert.ok(Math.abs(setupProgress(view) - 0.4) < 1e-9);
  const stale = applySetupEvent(view, { ...run({ kind: "line", text: "old" }), runId: "previous" });
  assert.equal(stale, view);
  view = applySetupEvent(view, run({ kind: "finished", success: false, failure: { step: "packages", problem: "download", text: "Couldn't install pgfplots.\ncurl error 6" } }));
  assert.equal(view.status, "failed");
  assert.equal(view.steps.packages.state, "failed");
  assert.equal(view.steps.packages.text, "Couldn't install pgfplots.");
  view = beginSetup(view, "next");
  assert.equal(view.failure, undefined);
  assert.equal(view.steps.tools.state, "pending");
});
test("setup shows downloads in megabytes and its bar never moves back", () => {
  const event = (e: Record<string, unknown>) => ({ runId: "r", ...e }) as SetupEvent;
  let view = beginSetup(idleSetup(), "r");
  let last = 0;
  const show = (e: Record<string, unknown>) => {
    view = applySetupEvent(view, event(e));
    assert.ok(setupProgress(view) >= last, `${setupProgress(view)} after ${last}`);
    last = setupProgress(view);
    return stepAmount(view.steps.packages);
  };
  const packages = { kind: "progress", step: "packages", bytes: true, total: 131_000_000, text: "" };
  show({ kind: "step", step: "tools", state: "done", text: "" });
  show({ kind: "step", step: "packages", state: "running", text: "Contacting the server" });
  assert.equal(show({ ...packages, done: 0 }), "0 of 131 MB");
  assert.equal(show({ ...packages, done: 42_400_000 }), "42 of 131 MB");
  assert.equal(show({ ...packages, done: 131_000_000 }), "131 of 131 MB");
  show({ kind: "step", step: "packages", state: "done", text: "" });
  assert.equal(stepAmount({ state: "running", text: "", bytes: true, done: 300_000, total: 1_200_000 }), "0.3 of 1.2 MB");
  assert.equal(stepAmount({ state: "running", text: "", done: 3, total: 12 }), "3 of 12");
});
test("the engine is detected from what the document loads", () => {
  assert.equal(detectEngine(String.raw`\usepackage{amsmath,fontspec}`), "xelatex");
  assert.equal(detectEngine(String.raw`\setmainfont{Times New Roman}`), "xelatex");
  assert.equal(detectEngine(String.raw`\usepackage[bangla]{polyglossia}`), "xelatex");
  assert.equal(detectEngine(String.raw`\usepackage{luacode}`), "lualatex");
  assert.equal(detectEngine(String.raw`\usepackage{luatexja-fontspec}`), "lualatex");
  assert.equal(detectEngine(String.raw`% \usepackage{fontspec}`), null);
  assert.equal(detectEngine(String.raw`\usepackage{myfontspecial}`), null);
  // A preamble that branches on the engine works with any engine.
  assert.equal(
    detectEngine(String.raw`\ifxetex\usepackage{fontspec}\else\usepackage[utf8]{inputenc}\fi`),
    null,
  );
});
test("settings and magic comments win over detection, which follows a separate preamble", () => {
  const overleaf: Project = {
    ...project,
    roots: ["main.tex"],
    files: [
      { path: "main.tex", size: 1, editable: true },
      { path: "preamble.tex", size: 1, editable: true },
      { path: "chapter.tex", size: 1, editable: true },
    ],
  };
  const files = (main: string): DocumentFile[] => [
    { path: "main.tex", revision: "a", text: main },
    { path: "preamble.tex", revision: "b", text: String.raw`\usepackage{fontspec}` },
    { path: "chapter.tex", revision: "c", text: "Text" },
  ];
  const main = String.raw`\documentclass{article}\input{preamble}`;
  const chapter = files(main)[2];
  assert.equal(resolveBuild(overleaf, chapter, files(main)).engine, "xelatex");
  assert.equal(
    resolveBuild(overleaf, chapter, files("% !TeX program = lualatex\n" + main)).engine,
    "lualatex",
  );
  assert.equal(
    resolveBuild(
      { ...overleaf, config: { ...overleaf.config, engine: "pdflatex" } },
      chapter,
      files(main),
    ).engine,
    "pdflatex",
  );
  assert.equal(
    resolveBuild(overleaf, chapter, files(String.raw`\documentclass{article}`)).engine,
    "pdflatex",
  );
});
test("spell checking and word counts skip commands, math, names and comments", () => {
  const text = String.raw`See \textbf{teh} result in \cref{fig:plot} and \citep[p.~2]{knuth1984}, where $x^2$ grows. % notte
\begin{equation}
  E = mc^2
\end{equation}`;
  const skipped = nonProse(text).map(([from, to]) => text.slice(from, to));
  assert.ok(skipped.includes("\\textbf"));
  assert.ok(skipped.includes("\\cref{fig:plot}"));
  assert.ok(skipped.includes("\\citep[p.~2]{knuth1984}"));
  assert.ok(skipped.includes("$x^2$"));
  assert.ok(skipped.includes("% notte"));
  assert.ok(skipped.some((part) => part.startsWith("\\begin{equation}") && part.endsWith("\\end{equation}")));
  // Prose inside formatting stays checkable.
  assert.ok(!skipped.some((part) => part.includes("teh")));
});
test("word count follows included files and keeps Bangla words whole", () => {
  const docs: DocumentFile[] = [
    {
      path: "main.tex",
      revision: "a",
      text: String.raw`\documentclass{article}
\usepackage{graphicx} preamble words are not counted
\begin{document}
Hello \emph{bright} world, see \ref{sec:a} and $a+b$.
\input{chapters/intro}
% \input{chapters/skipped}
\end{document}`,
    },
    { path: "chapters/intro.tex", revision: "b", text: "আমার সোনার বাংলা, a well-known song." },
    { path: "chapters/skipped.tex", revision: "c", text: "Not part of the document." },
  ];
  // Hello, bright, world, see, and; then আমার, সোনার, বাংলা, a, well-known, song.
  assert.equal(countWords("main.tex", docs), 11);
  assert.equal(countWords(null, docs), 0);
});
test("folds reach the matching end or the next heading at the same level", () => {
  const lines = String.raw`\section{One}
Intro text.
\subsection{Detail}
\begin{figure}
  \begin{figure}
  \end{figure}
\end{figure}

\section{Two}
Last.
\end{document}`.split("\n");
  const line = (n: number) => lines[n - 1];
  assert.deepEqual(foldEnd(line, lines.length, 1), { line: 7, column: 12 });
  assert.deepEqual(foldEnd(line, lines.length, 3), { line: 7, column: 12 });
  assert.deepEqual(foldEnd(line, lines.length, 4), { line: 7, column: 0 });
  assert.deepEqual(foldEnd(line, lines.length, 9), { line: 10, column: 5 });
  assert.equal(foldEnd(line, lines.length, 2), null);
});
test("command names that start like a shorter one still skip their argument", () => {
  const text = String.raw`Text \includegraphics[width=3cm]{figures/plot.png} and \inputminted{python}{code.py}.`;
  const skipped = nonProse(text).map(([from, to]) => text.slice(from, to));
  assert.ok(skipped.includes(String.raw`\includegraphics[width=3cm]{figures/plot.png}`));
  assert.ok(skipped.includes(String.raw`\inputminted{python}`));
  // Text, and, plus the second argument of \inputminted: code, py.
  assert.equal(
    countWords("main.tex", [{ path: "main.tex", revision: "a", text }]),
    4,
  );
});
test("the packages and classes a project loads are found, except its own files", () => {
  const docs: DocumentFile[] = [
    {
      path: "main.tex",
      revision: "a",
      text: String.raw`\documentclass[conference]{IEEEtran}
\usepackage[ruled,vlined]{algorithm2e}
\usepackage{amsmath, graphicx}
% \usepackage{commentedout}
\usepackage{mystyle}
\usepackage{\foo}`,
    },
    { path: "styles/mystyle.sty", revision: "b", text: String.raw`\RequirePackage{tikz}` },
    { path: "notes.txt", revision: "c", text: String.raw`\usepackage{ignored}` },
  ];
  assert.deepEqual(requiredFiles(docs, ["main.tex", "styles/mystyle.sty", "notes.txt"]), [
    "IEEEtran.cls",
    "algorithm2e.sty",
    "amsmath.sty",
    "graphicx.sty",
    "tikz.sty",
  ]);
});
test("the project list shows recent times in words and older ones as dates", () => {
  const now = Date.UTC(2026, 11, 22, 12);
  const ago = (seconds: number) => timeAgo(now - seconds * 1000, now);
  assert.equal(ago(20), "just now");
  assert.equal(ago(61), "1 minute ago");
  assert.equal(ago(3 * 3600), "3 hours ago");
  assert.equal(ago(30 * 3600), "yesterday");
  assert.equal(ago(5 * 86400), "5 days ago");
  assert.equal(ago(100 * 86400), "Sep 13, 2026");
  // A clock that is slightly behind the file system's never shows the future.
  assert.equal(ago(-5), "just now");
});
test("only biblatex documents that use biber wait for it", () => {
  const doc = (text: string, path = "main.tex") => ({ path, text, revision: "1", encoding: "UTF-8" });
  assert.ok(needsBiber([doc("\\usepackage[style=apa]{csquotes, biblatex}")]));
  assert.ok(needsBiber([doc("Hi"), doc("\\addbibresource{refs.bib}", "setup.tex")]));
  assert.ok(!needsBiber([doc("\\usepackage[backend=bibtex]{biblatex}")]));
  assert.ok(!needsBiber([doc("% \\usepackage{biblatex}\n\\bibliography{refs}")]));
  assert.ok(!needsBiber([doc("\\usepackage{biblatex}", "notes.md")]));
});
test("a comparison rebuilds both texts and marks only the words that changed", () => {
  const before = "a\nb\nc\nd\ne\nThe yield was good in most seasons.\nf";
  const after = "a\nb\nc\nd\ne\nThe yield was good in every single season.\nf\ng";
  const text = (rows: DiffRow[], kind: string) =>
    rows
      .flatMap((r) =>
        r.kind !== "gap" && (r.kind === "same" || r.kind === kind) ? [r.parts.map((p) => p.text).join("")] : [],
      )
      .join("\n");
  const all = diffText(before, after, 100);
  assert.equal(text(all, "removed"), before);
  assert.equal(text(all, "added"), after);
  const rows = diffText(before, after);
  assert.deepEqual(rows[0], { kind: "gap", lines: 2 });
  const marked = rows.flatMap((r) =>
    r.kind === "gap" ? [] : r.parts.filter((p) => p.changed).map((p) => [r.kind, p.text]),
  );
  assert.deepEqual(marked, [
    ["removed", "most seasons"],
    ["added", "every single season"],
  ]);
  assert.deepEqual(diffText(before, before), []);
  // Texts with nothing in common are replaced as a whole, quickly.
  const lines = (word: string) => Array.from({ length: 5000 }, (_, i) => `${word} ${i}`).join("\n");
  assert.equal(diffText(lines("x"), lines("y")).length, 10000);
});
test("only a later version for this system counts as an update", () => {
  const offered = { mac: "0.10.0", windows: "0.4.0" };
  assert.deepEqual(newerVersion(offered, "0.2.1", "mac"), {
    version: "0.10.0",
    url: "https://github.com/atikulmunna/localTEX/releases/tag/v0.10.0",
  });
  assert.equal(newerVersion(offered, "0.2.1", "windows")?.version, "0.4.0");
  assert.equal(newerVersion(offered, "0.10.0", "mac"), null);
  for (const wrong of [null, [], "0.9.0", {}, { mac: 9 }, { mac: "1.0.0/../../evil" }])
    assert.equal(newerVersion(wrong, "0.2.1", "mac"), null);
  assert.ok(newer("1.0.0", "0.99.99") && !newer("0.2.1", "0.2.1") && !newer("0.2.0", "0.2.1"));
});
test("the versions the app looks up are the ones the README offers", () => {
  const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
  const offered = JSON.parse(read("docs/versions.json"));
  const links = (pattern: RegExp) => [...new Set([...read("README.md").matchAll(pattern)].map((m) => m[1]))];
  assert.deepEqual(links(/localTEX_([\d.]+)_aarch64\.dmg/g), [offered.mac]);
  assert.deepEqual(links(/localTEX_([\d.]+)_x64-setup\.exe/g), [offered.windows]);
  for (const system of ["windows", "mac"])
    for (const picture of [`docs/download-${system}.svg`, `docs/download-${system}-dark.svg`])
      assert.match(read(picture), new RegExp(`>v${offered[system]}<`), picture);
});
test("the app may open every web page it links to, and no others", () => {
  const source = readdirSync("src")
    .filter((name) => /\.tsx?$/.test(name))
    .map((name) => readFileSync(`src/${name}`, "utf8"))
    .join("\n");
  const linked = [...source.matchAll(/"(https?:\/\/[^"]+)"/g)]
    .map((match) => match[1])
    // Read by the app itself, and the start of the releases' addresses.
    .filter((url) => !/githubusercontent|localTEX$/.test(url));
  const release = newerVersion({ mac: "9.9.9" }, "0.1.0", "mac")!.url;
  assert.deepEqual(
    [...new Set(linked), release.replace("v9.9.9", "*")].sort(),
    allowedLinks().sort(),
  );
});

// Lines as pdfLaTeX prints them, with the numbers of the lineno package after each one.
const printed = (lines: [number, number, string][]) =>
  pdfWords(
    lines.flatMap(([y, n, str]): TextRun[] => [
      { str, transform: [11, 0, 0, 11, 126, 842 - y], width: str.length * 5, fontName: "f" },
      { str: String(n), transform: [6, 0, 0, 6, 110, 842 - y], width: 6, fontName: "f" },
    ]),
    1,
    [1, 0, 0, -1, 0, 842],
  );
const paper = printed([
  [350, 12, "Victims are drawn from the same map. The prior is"],
  [363.5, 13, "correct, and prior mismatch is outside our claim. The renor-"],
  [377, 14, "malised map is correct, and the prior is used by every drone."],
]);
const box = (y: number) => ({ page: 1, x: 126, y: y - 9, width: 359, height: 11 });
const source =
  "Victims are drawn from the same map.\nThe prior is correct, and prior mismatch is \\emph{outside} our claim~\\cite{key}.\n" +
  "The renormalised map is $x_1$ correct, and\nthe prior is used by every drone.";
const jump = (cursor: string, boxes = [box(350), box(363.5)]) =>
  findInPdf(paper, { boxes, ...wordsAt(source, source.indexOf(cursor)) });
test("SyncTeX boxes run from their top, once each", () => {
  const record = (v: number) => `Output:/p/main.pdf\nPage:2\nx:152.5\ny:${v - 2}\nh:125.8\nv:${v}\nW:358.7\nH:9.7\nbefore:\noffset:0\n`;
  const boxes = syncBoxes(`SyncTeX result begin\n${record(365.7)}${record(352.1)}${record(365.7)}SyncTeX result end\n`);
  assert.deepEqual(boxes.map((b) => [b.page, b.x, Math.round(b.y), b.width]), [[2, 125.8, 356, 358.7], [2, 125.8, 342, 358.7]]);
  assert.deepEqual(syncBoxes("SyncTeX result begin\nSyncTeX result end\n"), []);
});
test("a jump lands on the cursor's own word, not the same word elsewhere", () => {
  // The source line became two printed lines, and "prior" and "correct" come more than once.
  const correct = jump("correct, and prior")!;
  assert.deepEqual([Math.round(correct.line.y), correct.word.length], [355, 1]);
  assert.equal(correct.word[0].x, 126);
  assert.equal(Math.round(jump("prior is correct")!.line.y), 341);
  assert.equal(Math.round(jump("prior mismatch")!.line.y), 355);
  const later = [box(363.5), box(377)];
  assert.equal(Math.round(jump("correct, and\nthe", later)!.line.y), 368);
  // The line lights up without the number beside it.
  assert.equal(correct.line.x, 126);
});
test("a jump finds hyphenated words, and the line when the cursor's word isn't printed", () => {
  const hyphenated = jump("normalised", [box(363.5), box(377)])!;
  assert.deepEqual(hyphenated.word.map((part) => Math.round(part.y)), [355, 368]);
  const citation = jump("key}")!;
  assert.deepEqual([Math.round(citation.line.y), citation.word.length], [355, 0]);
  // Nothing in an equation's box is written that way in the source: SyncTeX's box is used.
  assert.equal(findInPdf(paper, { boxes: [box(500)], words: ["map"], at: 0, exact: false }), null);
});
test("a click lights up the line under it, and reading starts below the header", () => {
  assert.equal(Math.round(lineAt(paper, 1, 300, 362)!.y), 355);
  assert.equal(lineAt(paper, 1, 300, 600), null);
  assert.equal(lineAt(paper, 2, 300, 362), null);
  const page = [...printed([[40, 1, "A running header"]]), ...paper];
  assert.equal(Math.round(lineNear(page, 45, 842)!.y), 341);
  assert.equal(lineNear([], 45, 842), null);
});

test("changes made by other programs are told from files that only look new", () => {
  const file = (path: string, modified: number, size = 9) => ({ path, size, modified, editable: false });
  const doc = (path: string, revision: string) => ({ path, text: "", revision });
  const before = [file("main.tex", 1), file("a.tex", 1), file("plot.png", 1), file("old.png", 1)];
  const after = [file("main.tex", 5), file("a.tex", 5), file("plot.png", 5), file("new.csv", 5)];
  const known = new Map([["main.tex", "r1"], ["a.tex", "r1"]]);
  // main.tex was saved again with the same text.
  const documents = [doc("main.tex", "r1"), doc("a.tex", "r2")];
  assert.deepEqual(
    changedFiles(before, after, known, documents).map((f) => f.path),
    ["a.tex", "plot.png", "new.csv", "old.png"],
  );
  assert.deepEqual(changedFiles(after, after, known, [doc("a.tex", "r1")]), []);
});
test("a file that LaTeX writes in every compile stops starting new ones", () => {
  const own = new OwnFiles();
  const plot = (modified: number) => ({ path: "plot.pdf", size: 1, modified, editable: false });
  const build = (n: number) => ({ started: n * 100, ended: n * 100 + 50 });
  const during = (n: number) => own.matters(plot(n * 100 + 20), build(n));
  assert.deepEqual([1, 2, 3, 4, 5].map(during), [true, true, true, false, false]);
  // Seen twice in one compile, it still counts once.
  assert.equal(during(5), false);
  // Changed while nothing compiles, it is the user's again.
  assert.equal(own.matters(plot(590), build(5)), true);
  assert.deepEqual([6, 6, 6, 7].map(during), [true, true, true, true]);
  // One that is still running has no end yet.
  assert.equal(own.matters(plot(900), { started: 800, ended: Infinity }), true);
});
